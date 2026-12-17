import {
  deflateRaw,
  ZStream,
  zlibInflateInit2,
  zlibInflate,
  zlibInflateEnd,
  Z_NO_FLUSH,
  Z_OK,
  Z_STREAM_END,
} from 'pako';
import { check, equal, guardLength, inspectEntries, LIMIT, safePath, strict, type Entry } from './safety';

const crcTable = Uint32Array.from({ length: 256 }, (_, x) => {
  for (let i = 0; i < 8; ++i) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
  return x >>> 0;
});
export function crc32(b: Uint8Array, previous = 0): number {
  let c = ~previous;
  for (let i = 0; i < b.length; ++i) c = (c >>> 8) ^ crcTable[(c ^ b[i]) & 255];
  return ~c >>> 0;
}
export function view(b: Uint8Array) {
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
}
export function concat(chunks: Uint8Array[]) {
  const out = new Uint8Array(chunks.reduce((s, b) => s + b.length, 0));
  let pos = 0;
  for (const b of chunks) {
    out.set(b, pos);
    pos += b.length;
  }
  return out;
}
// Bound both input and output per step. An incompressible or mostly empty
// stream should yield to touch events just as often as a highly compressed one.
const sliceSize = 128 * 1024;
function* streamData(
  src: Uint8Array,
  expected: number,
  limit: number,
  checksum?: number,
  stored = false,
): Generator<void, Uint8Array> {
  guardLength(expected, limit);
  let crc = 0;
  if (stored) {
    check(src.length === expected, '存储条目长度异常');
    for (let i = 0; i < src.length; i += sliceSize) {
      crc = crc32(src.subarray(i, i + sliceSize), crc);
      yield;
    }
    check(crc === checksum, 'CRC 校验失败，已停止。');
    return src;
  }
  // One sentinel byte lets the decoder consume the end marker, including for empty files.
  // The low-level stream cannot grow this output allocation.
  const stream = new ZStream();
  check(zlibInflateInit2(stream, -15) === Z_OK, '无法初始化 Deflate 解码器');
  try {
    stream.input = src;
    stream.output = new Uint8Array(expected + 1);
    for (;;) {
      const start = stream.next_out,
        consumed = stream.next_in;
      stream.avail_in = Math.min(sliceSize, src.length - consumed);
      stream.avail_out = Math.min(sliceSize, expected + 1 - start);
      const status = zlibInflate(stream, Z_NO_FLUSH);
      check(stream.total_out <= expected, '展开大小超过声明，已停止。');
      if (checksum !== undefined) crc = crc32(stream.output.subarray(start, stream.next_out), crc);
      if (status === Z_STREAM_END) break;
      check(
        status === Z_OK && (stream.next_out > start || stream.next_in > consumed),
        '压缩数据损坏或截断',
      );
      yield;
    }
    check(stream.next_in === src.length && stream.total_out === expected, '压缩数据长度错误或有尾随内容');
    check(checksum === undefined || crc === checksum, 'CRC 校验失败，已停止。');
    return stream.output.subarray(0, expected);
  } finally {
    zlibInflateEnd(stream);
  }
}
export function inflateBounded(src: Uint8Array, expected: number, limit: number): Uint8Array {
  const steps = streamData(src, expected, limit);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
export async function readCheckedStream(
  src: Uint8Array,
  expected: number,
  limit: number,
  checksum: number,
  stored: boolean,
  signal?: AbortSignal,
) {
  const steps = streamData(src, expected, limit, checksum, stored);
  let last = Date.now(),
    count = 0;
  try {
    for (;;) {
      check(!signal?.aborted, '操作已取消');
      const step = steps.next();
      if (step.done) return step.value;
      if (++count >= 8 || Date.now() - last >= 12) {
        await new Promise<void>((r) => setTimeout(r, 0));
        last = Date.now();
        count = 0;
      }
    }
  } finally {
    steps.return(src);
  }
}
interface Member extends Entry {
  method: number;
  flags: number;
  packed: number;
  crc: number;
  local: number;
  start: number;
  end: number;
  central: number;
  centralEnd: number;
}
const invalid = 'ZIP 目录、标头或长度异常';
function zipName(b: Uint8Array, utfFlag: boolean, docx: boolean, hints: Set<string>): string {
  let s: string;
  try {
    s = strict(b);
  } catch {
    check(!utfFlag && !docx, 'ZIP 文件名不是有效的 UTF-8');
    try {
      s = strict(b, 'gb18030');
    } catch {
      throw new Error('无法确定 ZIP 文件名编码');
    }
    check(/[\u3400-\u9fff]/.test(s), '无法确定 ZIP 文件名编码');
    hints.add('部分名称按 GB18030 试读，请确认中文文件名再解压。');
  }
  safePath(s.endsWith('/') ? s.slice(0, -1) : s, { internal: docx });
  return s;
}
function extras(b: Uint8Array, name: Uint8Array, path: string) {
  const dv = view(b);
  for (let j = 0; j < b.length; ) {
    check(j + 4 <= b.length, invalid);
    const id = dv.getUint16(j, true),
      len = dv.getUint16(j + 2, true);
    j += 4;
    check(j + len <= b.length, invalid);
    check(id !== 1 && id !== 0x9901 && id !== 0x17 && id !== 0x18, '不支持 ZIP64、加密或特殊 ZIP 扩展');
    if (id === 0x7075) {
      check(
        len >= 5 &&
          b[j] === 1 &&
          dv.getUint32(j + 1, true) === crc32(name) &&
          strict(b.subarray(j + 5, j + len)) === path,
        'ZIP 文件名存在多种解释',
      );
    }
    if (id === 0x756e)
      check(
        len >= 6 && [0, 0x4000, 0x8000].includes(dv.getUint16(j + 4, true) & 0xf000),
        '不支持链接或设备',
      );
    j += len;
  }
}

export class Zip {
  readonly entries: Member[] = [];
  readonly hints = new Set<string>();
  private eocd: number;
  constructor(
    private bytes: Uint8Array,
    docx = false,
  ) {
    guardLength(bytes.length, docx ? LIMIT.docx : LIMIT.archive);
    const dv = view(bytes),
      n = bytes.length;
    const u16 = (i: number) => dv.getUint16(i, true),
      u32 = (i: number) => dv.getUint32(i, true);
    let end = n - 22;
    while (end >= Math.max(0, n - 65557) && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== n))
      --end;
    check(end >= Math.max(0, n - 65557), '无法找到完整 ZIP 目录，可能已损坏、加密或分卷。');
    this.eocd = end;
    const count = u16(end + 10),
      cd = u32(end + 16);
    check(
      !u16(end + 4) && !u16(end + 6) && count === u16(end + 8) && count !== 65535 && cd !== 0xffffffff,
      '不支持分卷或 ZIP64',
    );
    check(count <= LIMIT.count, 'ZIP 条目超过 ' + LIMIT.count + ' 项');
    check(cd + u32(end + 12) === end, invalid);
    let i = cd;
    for (let j = 0; j < count; j++) {
      check(i + 46 <= end && u32(i) === 0x02014b50, invalid);
      const flags = u16(i + 8),
        method = u16(i + 10),
        crc = u32(i + 16),
        packed = u32(i + 20),
        size = u32(i + 24);
      const len = u16(i + 28),
        extra = u16(i + 30),
        comment = u16(i + 32),
        local = u32(i + 42);
      const centralEnd = i + 46 + len + extra + comment;
      check(
        !u16(i + 34) &&
          centralEnd <= end &&
          local + 30 <= cd &&
          u32(local) === 0x04034b50 &&
          len > 0 &&
          len <= 1024,
        invalid,
      );
      check((flags & ~0x080e) === 0, '不支持加密、分卷或特殊 ZIP 标志');
      check(method === 0 || method === 8, '仅支持 ZIP 存储和 Deflate 压缩');
      check(
        size <= LIMIT.entry && size <= Math.max(256 * 1024, packed * LIMIT.ratio),
        'ZIP 单项大小或压缩比超限',
      );
      check(method !== 0 || size === packed, invalid);
      const name = bytes.subarray(i + 46, i + 46 + len);
      const raw = zipName(name, !!(flags & 0x0800), docx, this.hints);
      const directory = raw.endsWith('/'),
        path = directory ? raw.slice(0, -1) : raw;
      const attr = u32(i + 38),
        type = (attr >>> 16) & 0xf000;
      check(
        (!type || type === (directory ? 0x4000 : 0x8000)) &&
          !(attr & 0x0408) &&
          (!(attr & 16) || directory),
        'ZIP 包含链接、设备或异常目录',
      );
      check(!directory || (!size && !crc && packed <= 64), '目录包含异常数据');
      const ll = u16(local + 26),
        le = u16(local + 28),
        start = local + 30 + ll + le;
      check(
        ll === len &&
          start + packed <= cd &&
          flags === u16(local + 6) &&
          method === u16(local + 8) &&
          equal(name, bytes.subarray(local + 30, local + 30 + ll)),
        'ZIP 本地标头与目录不符',
      );
      extras(bytes.subarray(i + 46 + len, i + 46 + len + extra), name, raw);
      extras(bytes.subarray(local + 30 + ll, start), name, raw);
      let memberEnd = start + packed;
      if (flags & 8) {
        check(memberEnd + 12 <= cd, invalid);
        if (u32(memberEnd) === 0x08074b50 && crc !== 0x08074b50) memberEnd += 4;
        check(
          memberEnd + 12 <= cd &&
            u32(memberEnd) === crc &&
            u32(memberEnd + 4) === packed &&
            u32(memberEnd + 8) === size,
          'ZIP 数据描述不一致',
        );
        memberEnd += 12;
      }
      for (const [offset, expected] of [
        [14, crc],
        [18, packed],
        [22, size],
      ]) {
        const have = u32(local + offset);
        check(have === expected || (!have && !!(flags & 8)), 'ZIP 本地长度或 CRC 与目录不符');
      }
      this.entries.push({
        path,
        directory,
        size,
        method,
        flags,
        crc,
        packed,
        local,
        start,
        end: memberEnd,
        central: i,
        centralEnd,
      });
      i = centralEnd;
    }
    check(i === end, invalid);
    let next = 0;
    for (const e of [...this.entries].sort((a, b) => a.local - b.local)) {
      check(e.local === next, 'ZIP 数据重叠、前缀或间隔不受支持');
      next = e.end;
    }
    check(next === cd, invalid);
    inspectEntries(this.entries, n, docx);
  }
  get(path: string): Member {
    const m = this.entries.find((e) => e.path === path);
    check(m, '包内缺少必需内容 ' + path);
    return m;
  }
  read(m: Member, limit: number = LIMIT.entry): Uint8Array {
    guardLength(m.size, limit);
    const b = this.bytes.subarray(m.start, m.start + m.packed);
    const out = m.method === 0 ? b : inflateBounded(b, m.size, limit);
    check(out.length === m.size && crc32(out) === m.crc, 'CRC 校验失败，已停止。');
    return out;
  }
  async readForExtraction(m: Member, signal?: AbortSignal) {
    return readCheckedStream(
      this.bytes.subarray(m.start, m.start + m.packed),
      m.size,
      LIMIT.entry,
      m.crc,
      m.method === 0,
      signal,
    );
  }
  // DOCX only. Preserve unchanged local records byte-for-byte, including compressed streams.
  replaceXml(data: Uint8Array): Uint8Array {
    guardLength(data.length, LIMIT.xml);
    const target = this.get('word/document.xml');
    const stream = target.method === 8 ? deflateRaw(data) : data,
      checksum = crc32(data);
    const offsets = new Map<Member, number>();
    const body: Uint8Array[] = [];
    let offset = 0;
    function patch(b: Uint8Array, shift: number) {
      const d = view(b);
      d.setUint16(6 + shift, target.flags & ~8, true);
      d.setUint32(14 + shift, checksum, true);
      d.setUint32(18 + shift, stream.length, true);
      d.setUint32(22 + shift, data.length, true);
    }
    for (const e of [...this.entries].sort((a, b) => a.local - b.local)) {
      this.read(e); // Validate unedited records too, before ever creating the copy.
      offsets.set(e, offset);
      if (e === target) {
        const header = this.bytes.slice(e.local, e.start);
        patch(header, 0);
        body.push(header, stream);
        offset += header.length + stream.length;
      } else {
        body.push(this.bytes.subarray(e.local, e.end));
        offset += e.end - e.local;
      }
    }
    for (const e of this.entries) {
      const central = this.bytes.slice(e.central, e.centralEnd);
      if (e === target) patch(central, 2);
      view(central).setUint32(42, offsets.get(e)!, true);
      body.push(central);
    }
    const tail = this.bytes.slice(this.eocd);
    view(tail).setUint32(16, offset, true);
    body.push(tail);
    const result = concat(body),
      verify = new Zip(result, true);
    check(equal(verify.read(verify.get(target.path)), data), 'DOCX 重新校验失败');
    return result;
  }
}
