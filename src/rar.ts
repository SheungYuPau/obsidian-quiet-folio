import { check, LIMIT } from './safety';
import { crc32, view } from './zip';

// libarchive's stored RAR handlers can reach EOF without surfacing a data CRC error.
// Inspect every block boundary independently and always check the uncompressed bytes.
export type RarRecord = { size: number; checksum: number; directory: boolean };
const broken = 'RAR 标头、长度或尾部异常。';
const unsupported = '不支持该 RAR 的加密、分卷、链接或附加记录。';
const checksumRequired = '该 RAR 未提供可核验的文件 CRC32。';

export function rarRecords(data: Uint8Array): RarRecord[] {
  const dv = view(data),
    list: RarRecord[] = [];
  const u32 = (i: number) => dv.getUint32(i, true),
    u16 = (i: number) => dv.getUint16(i, true);
  let count = 0,
    complete = false;
  if (data[6] === 0) {
    let p = 7;
    while (p < data.length) {
      check(p + 7 <= data.length && ++count <= LIMIT.count * 2 + 2, broken);
      const stop = p + u16(p + 5),
        type = data[p + 2],
        flags = u16(p + 3);
      check(
        stop >= p + 7 && stop <= data.length && u16(p) === (crc32(data.subarray(p + 2, stop)) & 65535),
        broken,
      );
      check((count === 1) === (type === 0x73), broken);
      let packed = 0;
      if (type === 0x73) check(!(flags & 0x81), unsupported);
      else if (type === 0x74) {
        check(stop >= p + 32 && !(flags & 0x107), unsupported);
        packed = u32(p + 7);
        const size = u32(p + 11),
          checksum = u32(p + 16),
          directory = (flags & 0xe0) === 0xe0;
        const nameLength = u16(p + 26);
        check(nameLength > 0 && p + 32 + nameLength <= stop && (!directory || !packed), broken);
        check((flags & 0x200) !== 0 || !data.subarray(p + 32, p + 32 + nameLength).includes(0), broken);
        list.push({ size, checksum, directory });
      } else if (type === 0x7b) {
        check(!(flags & 1) && stop === data.length, unsupported);
        complete = true;
      } else throw new Error(unsupported);
      p = stop + packed;
      check(p <= data.length, broken);
    }
  } else {
    check(data[6] === 1 && data[7] === 0, broken);
    let p = 8,
      end = data.length;
    const vint = () => {
      let x = 0;
      for (let s = 0; s <= 42; s += 7) {
        check(p < end, broken);
        const v = data[p++];
        x += (v & 127) * 2 ** s;
        if (!(v & 128)) return x;
      }
      throw new Error(broken);
    };
    while (p < data.length) {
      check(p + 5 <= data.length && ++count <= LIMIT.count * 2 + 2, broken);
      const headerCrc = u32(p);
      p += 4;
      const from = p;
      end = data.length;
      const length = vint();
      end = p + length;
      check(length >= 2 && end <= data.length && crc32(data.subarray(from, end)) === headerCrc, broken);
      const type = vint(),
        flags = vint();
      check((count === 1) === (type === 1) && !(flags & 24), unsupported);
      const extra = flags & 1 ? vint() : 0,
        packed = flags & 2 ? vint() : 0;
      check(p + extra <= end && end + packed <= data.length, broken);
      if (type === 1) check(!(vint() & 3) && !packed, unsupported);
      else if (type === 2) {
        const fileFlags = vint(),
          size = vint(),
          directory = !!(fileFlags & 1);
        check(!(fileFlags & 8) && (!directory || !packed), unsupported);
        vint(); // attributes
        if (fileFlags & 2) p += 4;
        check(directory || fileFlags & 4, checksumRequired);
        let checksum = 0;
        if (fileFlags & 4) {
          check(p + 4 <= end, broken);
          checksum = u32(p);
          p += 4;
        }
        vint();
        vint(); // compression parameters and host
        const len = vint();
        check(len > 0 && p + len === end - extra && !data.subarray(p, p + len).includes(0), broken);
        p += len;
        while (p < end) {
          const size = vint(),
            until = p + size,
            id = vint();
          check(p <= until && until <= end, broken);
          check(id !== 1 && id !== 5, unsupported);
          p = until;
        }
        list.push({ size, checksum, directory });
      } else if (type === 5) {
        check(!(vint() & 1) && !packed && end === data.length, unsupported);
        complete = true;
      } else if (type !== 3) throw new Error(unsupported);
      p = end + packed;
    }
  }
  check(complete && list.length <= LIMIT.count, broken);
  return list;
}
