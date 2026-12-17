import { base, check, LIMIT } from './safety';

// All offsets and lengths are bytes. The last position is exclusive.
export interface LocalBytes {
  readonly size: number;
  readonly transport: string;
  read(start: number, end: number, signal: AbortSignal): Promise<Uint8Array>;
  close(): void;
}
export type Environment = {
  isAndroidApp: boolean;
  isDesktopApp: boolean;
  origin: string;
  protocol: string;
};
export class TransportError extends Error {
  constructor(message = '当前宿主没有提供可用的本地分段读取通道。') {
    super(message);
  }
}
function bounds(size: number, start: number, end: number) {
  check(
    Number.isSafeInteger(size) &&
      Number.isSafeInteger(start) &&
      Number.isSafeInteger(end) &&
      start >= 0 &&
      end > start &&
      end <= size &&
      end - start <= LIMIT.pageBytes + 8,
    '分段读取范围无效。',
  );
}
const cancelled = '分段读取已取消。';
// A slow scan has no overall deadline. Fail only when one local operation
// stalls, so a broken resource handler cannot hide the file picker forever.
async function withProgress<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: (() => void) | undefined;
  try {
    const stalled = new Promise<never>((_, reject) => {
      stop = () => reject(new TransportError(cancelled));
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      timer = setTimeout(
        () => reject(new TransportError('本地读取长时间没有响应，请重新打开或选择本地原文件。')),
        15000,
      );
    });
    return await Promise.race([operation, stalled]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
  }
}
export function pickedFile(file: File, path: string, size: number): LocalBytes {
  check(
    file.name === base(path) && file.size === size,
    '名称或大小与库内文件不一致，请重新选择同一个文件。',
  );
  return {
    size,
    transport: '系统选取',
    close() {},
    async read(start, end, signal) {
      bounds(size, start, end);
      check(!signal.aborted, cancelled);
      const buffer = await withProgress(file.slice(start, end).arrayBuffer(), signal);
      check(!signal.aborted, cancelled);
      check(buffer.byteLength === end - start, '所选文件读取不完整，请重新选择。');
      return new Uint8Array(buffer);
    },
  };
}

// Accept only Obsidian's local resource for this file. Never accept an URL
// from document content. Redirects and credentials are disabled on every call.
function resourceUrl(resource: string, path: string, env: Environment) {
  try {
    const u = new URL(resource);
    if (u.username || u.password || u.port || u.hash) throw new TransportError();
    if (u.protocol === 'blob:' && u.origin === env.origin) return u;
    const disk = decodeURIComponent(u.pathname).replace(/\\/g, '/');
    if (!disk.endsWith('/' + path) || /(?:^|\/)\.{1,2}(?:\/|$)|[\0\r\n]/.test(disk))
      throw new TransportError();
    if (
      env.isAndroidApp &&
      u.origin === env.origin &&
      u.hostname === 'localhost' &&
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      u.pathname.startsWith('/_capacitor_file_/')
    )
      return u;
    if (
      env.isDesktopApp &&
      env.protocol === 'app:' &&
      u.protocol === 'app:' &&
      /^[a-z0-9-]{6,128}$/i.test(u.hostname) &&
      u.hostname !== 'localhost'
    )
      return u;
  } catch {
    /* No uncontrolled schemes, nested URLs or path fallback. */
  }
  throw new TransportError();
}

type Flow = {
  read: (desiredBytes: number) => Promise<ReadableStreamReadResult<Uint8Array>>;
  cancel: () => Promise<void>;
  cursor: number;
  pending?: Uint8Array;
  prior?: { start: number; data: Uint8Array };
};

// Prefer bounded BYOB pulls on newer WebViews. Older hosts may expose only
// default readers, whose chunk sizes are selected by the host.
function openBody(body: ReadableStream<Uint8Array>): Flow {
  try {
    const reader = body.getReader({ mode: 'byob' });
    return {
      cursor: 0,
      read: (wanted) => reader.read(new Uint8Array(Math.min(wanted, LIMIT.pageBytes + 8))),
      cancel: () => reader.cancel(),
    };
  } catch {
    const reader = body.getReader();
    return { cursor: 0, read: () => reader.read(), cancel: () => reader.cancel() };
  }
}
export function localResource(resource: string, path: string, size: number, env: Environment): LocalBytes {
  const u = resourceUrl(resource, path, env);
  let controller: AbortController | undefined;
  let stream: Flow | undefined;
  let useRanges = true,
    reading = false;
  const close = () => {
    const prior = stream;
    stream = undefined;
    // Once the stream is locked, cancel via its reader. Do not attempt to
    // both abort and cancel the same response in different implementations.
    if (prior) void prior.cancel().catch(() => {});
    else controller?.abort();
    controller = undefined;
  };
  const startFlow = async (start: number, end: number, signal: AbortSignal): Promise<Flow> => {
    const ranged = useRanges;
    const ctrl = (controller = new AbortController());
    const response = await withProgress(
      fetch(u.href, {
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'error',
        mode: u.protocol === 'http:' || u.protocol === 'https:' ? 'same-origin' : 'cors',
        headers: ranged ? { Range: 'bytes=' + start + '-' + (end - 1) } : {},
        signal: ctrl.signal,
      }),
      signal,
    );
    if (
      signal.aborted ||
      ctrl.signal.aborted ||
      !response.body ||
      response.redirected ||
      (response.url && response.url !== u.href)
    ) {
      void response.body?.cancel().catch(() => {});
      if (controller === ctrl) controller = undefined;
      throw new TransportError();
    }
    const result: Flow = (stream = openBody(response.body));
    if (response.status === 206) {
      const range = response.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
      if (
        !ranged ||
        !range ||
        Number(range[1]) !== start ||
        Number(range[2]) < end - 1 ||
        Number(range[2]) >= size ||
        Number(range[3]) !== size
      )
        throw new TransportError('本地分段响应的位置或文件大小不一致。');
      result.cursor = start;
      return result;
    }
    if (response.status !== 200 || response.headers.has('Content-Range')) throw new TransportError();
    // A 200 response is ambiguous, even if the length equals the requested slice.
    // Never assume it starts at the requested offset. Restart without Range
    // and keep a forward-only stream, reopening it for backward seeks.
    if (ranged) {
      useRanges = false;
      close();
      return startFlow(0, end, signal);
    }
    const whole = response.headers.get('Content-Length');
    if (whole !== null && Number(whole) !== size)
      throw new TransportError('本地流的长度与库内文件不一致。');
    return result;
  };
  return {
    size,
    get transport() {
      return useRanges ? '本地分段' : '本地顺序流';
    },
    close,
    async read(start, end, signal) {
      bounds(size, start, end);
      check(!signal.aborted, cancelled);
      check(!reading, '正在读取，请稍候。');
      reading = true;
      signal.addEventListener('abort', close, { once: true });
      try {
        if (
          stream &&
          start < stream.cursor &&
          (!stream.prior || start < stream.prior.start || end < stream.cursor)
        )
          close();
        const flow = stream ?? (await startFlow(start, end, signal));
        const out = new Uint8Array(end - start);
        if (flow.cursor > start) {
          const prior = flow.prior;
          if (!prior || start < prior.start || prior.start + prior.data.length !== flow.cursor)
            throw new TransportError();
          out.set(prior.data.subarray(start - prior.start));
        }
        let tick = Date.now();
        while (flow.cursor < end) {
          if (signal.aborted || stream !== flow) throw new TransportError();
          if (!flow.pending?.length) {
            const { value, done } = await withProgress(flow.read(end - flow.cursor), signal);
            if (done || !value?.length || stream !== flow)
              throw new TransportError('本地读取提前中断，请重新打开。');
            flow.pending = value;
          }
          const bytes = flow.pending;
          const count = Math.min(end - flow.cursor, bytes.length);
          const skip = Math.min(count, Math.max(0, start - flow.cursor));
          if (count > skip) out.set(bytes.subarray(skip, count), flow.cursor + skip - start);
          flow.cursor += count;
          flow.pending = count === bytes.length ? undefined : bytes.subarray(count);
          if (Date.now() - tick >= 16 && flow.cursor < end) {
            await new Promise<void>((r) => setTimeout(r, 0));
            tick = Date.now();
          }
        }
        // Some Android hosts send the rest of the file despite a small
        // Content-Range. Stop at our own bound, including the boundary overlap.
        if (useRanges || end === size) close();
        else {
          // Never pin a large host allocation between page turns.
          if (flow.pending && flow.pending.buffer.byteLength > LIMIT.pageBytes * 4) {
            if (flow.pending.length > LIMIT.pageBytes * 4)
              throw new TransportError('当前宿主一次返回过多数据。请用“选择本地原文件”按页读取。');
            flow.pending = flow.pending.slice();
          }
          flow.prior = { data: out, start };
        }
        return out;
      } catch (e) {
        close();
        check(!signal.aborted, cancelled);
        if (e instanceof TransportError) throw e;
        throw new TransportError();
      } finally {
        signal.removeEventListener('abort', close);
        reading = false;
      }
    },
  };
}
