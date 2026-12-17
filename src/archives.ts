import {
  check,
  ext,
  guardLength,
  bufferLimit,
  inspectEntries,
  LIMIT,
  safePath,
  splitFile,
  type Entry,
  type Material,
} from './safety';
import { Zip } from './zip';
import { gunzip, readTar } from './tar';
import type { Decoded } from './decoder';

export interface Archive {
  list: Entry[];
  label: string;
  hint: string;
  expand(paths: Set<string>, signal?: AbortSignal): Promise<Material[]>;
}
export function stemFor(path: string) {
  return splitFile(path).stem.replace(/\.tar$/i, '');
}
export function abortIf(signal?: AbortSignal) {
  check(!signal?.aborted, '操作已取消');
}
export function workerDecode(
  data: Uint8Array,
  seven: boolean,
  selection?: string[],
  signal?: AbortSignal,
): Promise<Decoded> {
  abortIf(signal);
  return new Promise((resolve, reject) => {
    const unsupported = '当前环境无法运行本地 RAR / 7z 解码器，ZIP 仍可用。';
    check(typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined', unsupported);
    const url = URL.createObjectURL(new Blob([QF_WORKER], { type: 'text/javascript' }));
    let worker: Worker;
    try {
      worker = new Worker(url);
    } catch {
      URL.revokeObjectURL(url);
      throw new Error(unsupported);
    }
    const stop = (error?: string, result?: Decoded) => {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      if (!error && result) resolve(result);
      else reject(new Error(error || unsupported));
    };
    const cancel = () => stop('操作已取消');
    const timer = setTimeout(() => stop('解码超时，已停止。'), 20000);
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onerror = () => stop(unsupported);
    worker.onmessageerror = () => stop(unsupported);
    worker.onmessage = (ev) => stop(ev.data?.error, ev.data?.result);
    try {
      worker.postMessage({ data, seven, selection });
    } catch {
      stop(unsupported);
    }
  });
}
function pause() {
  return new Promise<void>((r) => setTimeout(r, 0));
}
export async function openArchive(
  path: string,
  data: Uint8Array,
  signal?: AbortSignal,
  decoder = workerDecode,
): Promise<Archive> {
  guardLength(data.length, bufferLimit(path));
  const format = ext(path);
  if (format === 'zip') {
    const zip = new Zip(data);
    return {
      label: 'ZIP',
      list: zip.entries,
      hint: [...zip.hints].join(' '),
      async expand(paths, sig) {
        const result: Material[] = [];
        let last = Date.now();
        for (const m of zip.entries) {
          abortIf(sig);
          if (paths.has(m.path)) result.push({ ...m, data: await zip.readForExtraction(m, sig) });
          if (Date.now() - last >= 18) {
            await pause();
            last = Date.now();
          }
        }
        return result;
      },
    };
  }
  if (format === 'rar' || format === '7z') {
    check(!/\.part\d+\.rar$/i.test(path), '不支持分卷 RAR');
    const seven = format === '7z',
      { list } = await decoder(data, seven, undefined, signal);
    inspectEntries(list, data.length, false, true);
    return {
      list,
      label: seven ? '7z' : 'RAR',
      hint: '离线解码 · 不支持加密、分卷和部分压缩方法。',
      async expand(paths, sig) {
        const again = await decoder(data, seven, [...paths], sig);
        check(JSON.stringify(again.list) === JSON.stringify(list), '两次读取的目录不一致，已停止。');
        return again.files.concat(
          list
            .filter((e) => e.directory && paths.has(e.path))
            .map((e) => ({ ...e, data: new Uint8Array() })),
        );
      },
    };
  }
  check(['tgz', 'gz', 'tar'].includes(format), '不支持该归档格式');
  const single = format === 'gz' && !/\.tar\.gz$/i.test(path);
  const payload = format === 'tar' ? data : await gunzip(data, signal);
  const list = single
    ? [{ path: safePath(splitFile(path).stem), size: payload.length, offset: 0, directory: false }]
    : readTar(payload, data.length);
  inspectEntries(list, data.length);
  return {
    list,
    label: single ? 'GZIP' : format === 'tar' ? 'TAR' : 'TAR.GZ',
    hint: '仅保留文件内容与目录结构。',
    async expand(paths, sig) {
      abortIf(sig);
      return list
        .filter((e) => paths.has(e.path))
        .map((e) => ({ ...e, data: payload.subarray(e.offset, e.offset + e.size) }));
    },
  };
}
export function verifyMaterial(list: Entry[], paths: Set<string>, files: Material[]) {
  check(
    paths.size && paths.size === files.length && files.length <= LIMIT.count,
    '没有选择条目或解压条目数量异常',
  );
  const valid = new Map(list.filter((e) => paths.has(e.path)).map((e) => [e.path, e]));
  for (const f of files) {
    const e = valid.get(f.path);
    check(
      e &&
        e.directory === f.directory &&
        e.size === f.size &&
        f.data instanceof Uint8Array &&
        f.data.length === e.size,
      '解压结果与目录不符',
    );
    valid.delete(f.path);
  }
  check(valid.size === 0, '解压结果不完整');
}
