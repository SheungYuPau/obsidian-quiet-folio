import { check, guardLength, inspectEntries, LIMIT, safePath, strict, type Entry } from './safety';
import { crc32, readCheckedStream, view } from './zip';

export async function gunzip(b: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
  const dv = view(b),
    end = b.length - 8;
  check(end >= 10 && b[0] === 31 && b[1] === 139 && b[2] === 8 && !(b[3] & 0xe0), '不是标准 gzip 文件');
  const size = dv.getUint32(end + 4, true);
  guardLength(size, LIMIT.total + 2 * 1024 * 1024);
  check(size <= Math.max(256 * 1024, b.length * LIMIT.ratio), 'gzip 压缩比超限');
  let p = 10;
  if (b[3] & 4) p += 2 + dv.getUint16(p, true);
  for (const f of [8, 16])
    if (b[3] & f) {
      const stop = b.indexOf(0, p);
      check(stop >= p && stop < end, 'gzip 标头截断');
      p = stop + 1; // Never trust embedded gzip names for output.
    }
  if (b[3] & 2) {
    check(p + 2 <= end && dv.getUint16(p, true) === (crc32(b.subarray(0, p)) & 65535), 'gzip 标头校验失败');
    p += 2;
  }
  check(p < end, 'gzip 被截断');
  return readCheckedStream(
    b.subarray(p, end),
    size,
    LIMIT.total + 2 * 1024 * 1024,
    dv.getUint32(end, true),
    false,
    signal,
  );
}
const fail = 'TAR 标头无效、校验失败或格式不支持';
function str(b: Uint8Array): string {
  const i = b.indexOf(0);
  check(i === -1 || b.subarray(i).every((x) => !x), fail);
  return strict(i === -1 ? b : b.subarray(0, i));
}
function oct(b: Uint8Array) {
  const s = strict(b)
    .replace(/[\x00 ]+$/g, '')
    .trimStart();
  check(/^[0-7]+$/.test(s), fail);
  return parseInt(s, 8);
}
function pax(data: Uint8Array): string | undefined {
  let path: string | undefined;
  for (let p = 0; p < data.length; ) {
    const sp = data.indexOf(32, p);
    check(sp > p && sp - p <= 7, fail);
    const digits = strict(data.subarray(p, sp)),
      end = p + Number(digits);
    check(/^[1-9][0-9]*$/.test(digits) && end <= data.length && end > sp + 2 && data[end - 1] === 10, fail);
    const kv = strict(data.subarray(sp + 1, end - 1)),
      eq = kv.indexOf('=');
    const k = kv.slice(0, eq);
    if (k === 'path') {
      check(path === undefined, fail);
      path = kv.slice(eq + 1);
    } else
      check(
        [
          'mtime',
          'ctime',
          'atime',
          'uid',
          'gid',
          'uname',
          'gname',
          'birthtime',
          'LIBARCHIVE.creationtime',
        ].includes(k),
        '不支持该 TAR 扩展',
      );
    p = end;
  }
  return path;
}
interface Item extends Entry {
  offset: number;
}
export function readTar(bytes: Uint8Array, packed: number): Item[] {
  const list: Item[] = [];
  let pos = 0,
    blocks = 0,
    nextName: string | undefined,
    pending = false;
  check(bytes.length % 512 === 0, fail);
  while (pos + 512 <= bytes.length) {
    const header = bytes.subarray(pos, pos + 512);
    if (header.every((x) => !x)) {
      check(!pending && bytes.length - pos >= 1024 && bytes.subarray(pos).every((x) => !x), fail);
      inspectEntries(list, packed);
      return list;
    }
    check(++blocks <= LIMIT.count * 2 && list.length < LIMIT.count, 'TAR 条目过多');
    let sum = 0;
    for (let i = 0; i < 512; ++i) sum += i >= 148 && i < 156 ? 32 : header[i];
    check(oct(header.subarray(148, 156)) === sum, fail);
    const size = oct(header.subarray(124, 136)),
      type = header[156];
    const offset = pos + 512,
      stop = offset + size;
    pos = offset + Math.ceil(size / 512) * 512;
    check(pos <= bytes.length && bytes.subarray(stop, pos).every((x) => !x), fail);
    if (type === 120 || type === 76) {
      check(!pending && size <= 16384, fail);
      pending = true;
      nextName = type === 120 ? pax(bytes.subarray(offset, stop)) : str(bytes.subarray(offset, stop));
      continue;
    }
    check(
      (type === 0 || type === 48 || type === 53) && !str(header.subarray(157, 257)),
      'TAR 包含链接、设备、稀疏文件或不支持的条目',
    );
    const directory = type === 53;
    const magic = strict(header.subarray(257, 263));
    check(magic === 'ustar\x00' || magic === 'ustar ' || !header.subarray(257, 263).some(Boolean), fail);
    const prefix = magic === 'ustar\x00' ? str(header.subarray(345, 500)) : '';
    let name = nextName ?? (prefix ? prefix + '/' : '') + str(header.subarray(0, 100));
    nextName = undefined;
    pending = false;
    if (name.startsWith('./')) name = name.slice(2);
    if (directory && (!name || name === '.') && !size) continue;
    if (directory && name.endsWith('/')) name = name.slice(0, -1);
    list.push({ path: safePath(name), directory, offset, size });
  }
  throw new Error('TAR 缺少结束标记');
}
