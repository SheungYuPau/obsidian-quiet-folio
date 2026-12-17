import { check, guardLength, inspectEntries, LIMIT, strict, type Entry, type Material } from './safety';
import { crc32, view } from './zip';
import { rarRecords } from './rar';

export type Decoded = { list: Entry[]; files: Material[] };
interface Decoder {
  memory: WebAssembly.Memory;
  _initialize(): void;
  reserve(n: number): number;
  begin(n: number, seven: number): number;
  advance(): number;
  name_ptr(): number;
  name_len(): number;
  bytes(): number;
  expected_crc(): number;
  skip(): number;
  read_ptr(): number;
  chunk(): number;
  finish(): number;
}
const damaged = '归档损坏、加密、分卷或使用了不支持的压缩方式';
function preflight(data: Uint8Array, seven: boolean) {
  guardLength(data.length, LIMIT.extra);
  const dv = view(data),
    match = (...v: number[]) => v.every((x, i) => data[i] === x);
  if (seven) {
    check(
      data.length >= 32 &&
        match(55, 122, 188, 175, 39, 28, 0) &&
        crc32(data.subarray(12, 32)) === dv.getUint32(8, true),
      damaged,
    );
    const p = 32 + dv.getUint32(12, true),
      n = dv.getUint32(20, true);
    check(
      !dv.getUint32(16, true) &&
        !dv.getUint32(24, true) &&
        p + n === data.length &&
        crc32(data.subarray(p)) === dv.getUint32(28, true),
      damaged,
    );
  } else {
    check(data.length >= 20 && match(82, 97, 114, 33, 26, 7), damaged);
    return rarRecords(data);
  }
}
// Every invocation receives a fresh 96 MiB-capped WebAssembly instance, without host I/O.
export async function decodeExtra(
  wasm: Uint8Array,
  data: Uint8Array,
  seven: boolean,
  selection?: string[],
): Promise<Decoded> {
  const rar = preflight(data, seven);
  const mod = await WebAssembly.compile(wasm as Uint8Array<ArrayBuffer>);
  let api: Decoder;
  const imports = {
    wasi_snapshot_preview1: {
      environ_sizes_get: (a: number, b: number) => {
        const v = new DataView(api.memory.buffer);
        v.setUint32(a, 0, true);
        v.setUint32(b, 0, true);
        return 0;
      },
      environ_get: () => 0,
      fd_write: () => 8,
      poll_oneoff: () => 52,
      proc_exit: () => {
        throw new Error(damaged);
      },
    },
  };
  const instance = await WebAssembly.instantiate(mod, imports);
  api = instance.exports as unknown as Decoder;
  api._initialize();
  const ptr = api.reserve(data.length);
  check(ptr > 0, '解压内存不足');
  new Uint8Array(api.memory.buffer, ptr, data.length).set(data);
  check(api.begin(data.length, seven ? 1 : 0) === 0, damaged);
  const list: Entry[] = [],
    files: Material[] = [],
    wanted = new Set(selection);
  let total = 0;
  for (;;) {
    const type = api.advance();
    if (type === 0) break;
    check(type !== -2, '不支持加密归档');
    check(type !== -3, '归档含有链接、稀疏文件或设备');
    check(type !== -4, '文件大小未知或超过限制');
    check(type !== -5, '文件名编码未知或过长');
    check(type !== -6, '缺少可核验的 7z 文件 CRC32');
    check(type === 1 || type === 2, damaged);
    const raw = strict(new Uint8Array(api.memory.buffer, api.name_ptr(), api.name_len()));
    const directory = type === 2,
      size = api.bytes(),
      path = directory && raw.endsWith('/') ? raw.slice(0, -1) : raw;
    total += size;
    check(
      size >= 0 && size <= LIMIT.extraEntry && total <= LIMIT.extraTotal && list.length < LIMIT.count,
      '展开大小或条目数量超过限制',
    );
    const e = { path, directory, size };
    const record = seven ? { size, directory, checksum: api.expected_crc() >>> 0 } : rar?.[list.length];
    if (rar) check(record && record.size === size && record.directory === directory, damaged);
    list.push(e);
    if (selection && !directory) {
      const out = wanted.has(path) ? new Uint8Array(size) : null;
      let pos = 0,
        crc = 0;
      for (;;) {
        const n = api.chunk();
        check(n >= 0 && n <= 65536 && pos + n <= size, damaged);
        if (n === 0) break;
        const block = new Uint8Array(api.memory.buffer, api.read_ptr(), n);
        if (record) crc = crc32(block, crc);
        if (out) out.set(block, pos);
        pos += n;
      }
      check(pos === size, damaged);
      check(record && crc === record.checksum, '归档条目 CRC 校验失败');
      if (out) files.push({ ...e, data: out });
    } else check(api.skip() === 0, damaged);
  }
  check(api.finish() === 0 && (!rar || rar.length === list.length), damaged);
  inspectEntries(list, data.length, false, true);
  return { list, files };
}
