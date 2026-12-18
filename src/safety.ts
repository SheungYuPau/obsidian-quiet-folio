export const MiB = 1024 * 1024;
export const LIMIT = {
  pageAfter: MiB,
  pageBytes: 64000,
  textEdit: 2 * MiB,
  html: MiB,
  archive: 20 * MiB,
  docx: 12 * MiB,
  xml: 4 * MiB,
  entry: 16 * MiB,
  total: 48 * MiB,
  count: 512,
  ratio: 300,
  image: 3 * MiB,
  images: 10 * MiB,
  pixels: 12_000_000,
  path: 215,
  layers: 18,
  dirs: 512,
  extra: 12 * MiB,
  extraTotal: 28 * MiB,
  extraEntry: 12 * MiB,
} as const;

export function check(test: unknown, msg: string): asserts test {
  if (!test) throw new Error(msg);
}
export function reason(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function size(n: number): string {
  if (n < 1024) return n + ' B';
  if (n >= MiB * 1024) return (n / (MiB * 1024)).toFixed(2) + ' GiB';
  return n < MiB ? (n / 1024).toFixed(1) + ' KiB' : (n / MiB).toFixed(1) + ' MiB';
}
export const utf8 = new TextEncoder();
export function strict(data: Uint8Array, encoding = 'utf-8'): string {
  return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(data);
}
export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) return false;
  return true;
}
export function asBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}
export function join(...a: string[]) {
  return a.filter(Boolean).join('/');
}
export function parent(s: string) {
  return s.slice(0, Math.max(0, s.lastIndexOf('/')));
}
export function base(s: string) {
  return s.slice(s.lastIndexOf('/') + 1);
}
export function ext(s: string) {
  return base(s).includes('.') ? base(s).split('.').pop()!.toLowerCase() : '';
}
export function splitFile(path: string) {
  const name = base(path),
    n = name.lastIndexOf('.');
  return { stem: n > 0 ? name.slice(0, n) : name, suffix: n > 0 ? name.slice(n) : '' };
}
export const textExtensions =
  'txt text sha256 sha256sum json jsonl ndjson jsonc json5 yaml yml csv tsv xml xsd xsl toml ini cfg conf config log properties env sql rst tex css scss sass less js cjs mjs jsx ts tsx py pyw rb php lua go rs java kt kts swift scala c cpp cc cxx h hpp cs sh zsh bash bat cmd ps1 r dart vue svelte graphql gradle diff patch mdx ndtxt adoc srt vtt'.split(
    ' ',
  );
export const htmlExtensions = ['html', 'htm'];
export const archiveExtensions = ['zip', 'tar', 'tgz', 'gz', 'rar', '7z'];
export const registered = [...textExtensions, ...htmlExtensions, 'docx', ...archiveExtensions];
const native = new Set(
  'md markdown canvas base pdf avif bmp gif jpeg jpg png webp svg mp3 webm wav m4a ogg flac 3gp mkv mov mp4 ogv mpga mpeg opus aac'.split(
    ' ',
  ),
);
const unsupported = new Set(
  'doc xls xlsx ppt pptx docm dotm xlsm odt ods odp apk exe dll so bin dat class wasm dex jar db sqlite sqlite3 epub woff woff2 ttf otf bz2 xz zst iso cab tarxz heic tiff tif ico psd rtf 001 bak'.split(
    ' ',
  ),
);
export function canChoose(path: string) {
  return !native.has(ext(path));
}
export function kind(path: string) {
  const x = ext(path);
  if (x === 'docx') return 'docx';
  if (htmlExtensions.includes(x)) return 'html';
  if (archiveExtensions.includes(x)) return 'archive';
  if (native.has(x) || unsupported.has(x) || /\.part\d+\.rar$|\.(?:r\d\d|z\d\d|\d\d\d)$/i.test(path))
    return 'unsupported';
  return 'text';
}
// Applies to a whole-buffer operation. Paged text has no total byte ceiling.
export function bufferLimit(path: string) {
  const k = kind(path);
  return k === 'docx'
    ? LIMIT.docx
    : k === 'archive'
      ? /(\.7z|\.rar)$/i.test(path)
        ? LIMIT.extra
        : LIMIT.archive
      : k === 'html'
        ? LIMIT.html
        : LIMIT.textEdit;
}
export function loadGuard(path: string, n: number) {
  check(Number.isSafeInteger(n) && n >= 0, '无法确认文件大小，请检查本地文件权限并重新打开。');
  const limit = bufferLimit(path);
  if (n <= limit) return;
  const label =
    kind(path) === 'docx'
      ? 'DOCX'
      : kind(path) === 'archive'
        ? ext(path).toUpperCase()
        : kind(path) === 'html'
          ? 'HTML 排版和编辑'
          : '文本编辑';
  const help =
    kind(path) === 'docx'
      ? '为控制文档解析内存，请用本地 Office 精简图片后另存副本。'
      : kind(path) === 'archive'
        ? '为防止解压耗尽内存，请用可信的本地工具重新打成较小的独立归档。'
        : '仍可分段阅读。如需修改，请先另做较小的文本副本。';
  throw new Error(label + '上限为 ' + size(limit) + '，文件有 ' + n.toLocaleString() + ' 字节。' + help);
}
export function guardLength(n: number, limit: number) {
  check(
    Number.isSafeInteger(n) && n >= 0 && n <= limit,
    '文件过大或大小未知。当前上限为 ' + size(limit) + '，已停止。',
  );
}

// Validate BEFORE any normalization. Different OSes can map different strings to one path.
export function key(s: string) {
  return s.normalize('NFKC').toUpperCase().toLowerCase();
}
const forbidden = /[\\:*?"<>|\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const devices = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$|clock\$)(?:\s*\.|$)/i;
export function safePath(path: string, options: { internal?: boolean; cfg?: string } = {}): string {
  check(
    typeof path === 'string' && path.length > 0 && path.length <= (options.internal ? 512 : LIMIT.path),
    '路径为空或过长',
  );
  const parts = path.split('/');
  check(parts.length <= LIMIT.layers, '目录层级过多');
  for (const part of parts) {
    const normalized = part.normalize('NFKC');
    for (const s of [part, normalized]) {
      check(
        s &&
          !s.includes('/') &&
          !forbidden.test(s) &&
          s === s.trim() &&
          !s.endsWith('.') &&
          !devices.test(s) &&
          !/^(?:\.{1,2}|__proto__|prototype|constructor)$/i.test(s),
        '路径含非法或保留名称',
      );
      if (!options.internal) check(!s.startsWith('.'), '不处理隐藏文件或设置目录');
    }
    check(utf8.encode(part).length <= 240 && !/[\ud800-\udfff]/u.test(part), '文件名过长或字符无效');
  }
  if (options.cfg) {
    const k = key(path),
      root = key(options.cfg);
    check(k !== root && !k.startsWith(root + '/'), '禁止操作设置目录');
  }
  return path;
}

export type Entry = { path: string; directory: boolean; size: number };
export type Material = Entry & { data: Uint8Array };
export function inspectEntries(list: Entry[], packed: number, internal = false, extra = false) {
  check(list.length <= LIMIT.count, '归档条目超过 ' + LIMIT.count + ' 项');
  const all = new Map<string, { name: string; dir: boolean; explicit: boolean }>();
  let total = 0,
    dirs = 0;
  for (const e of list) {
    safePath(e.path, { internal });
    check(
      Number.isSafeInteger(e.size) && e.size >= 0 && e.size <= (extra ? LIMIT.extraEntry : LIMIT.entry),
      '归档条目大小异常或超限',
    );
    check(!e.directory || !e.size, '目录条目含有数据');
    total += e.size;
    check(
      total <= (extra ? LIMIT.extraTotal : LIMIT.total) &&
        total <= Math.max(256 * 1024, packed * LIMIT.ratio),
      '归档展开总量或压缩比超限',
    );
    const parts = e.path.split('/');
    for (let i = 1; i <= parts.length; ++i) {
      const path = parts.slice(0, i).join('/'),
        k = key(path);
      const explicit = i === parts.length,
        dir = !explicit || e.directory;
      const old = all.get(k);
      if (old) {
        check(
          old.name === path && old.dir && dir && !(explicit && old.explicit),
          '归档存在重名、大小写冲突或文件与目录冲突',
        );
        old.explicit ||= explicit;
      } else {
        all.set(k, { name: path, dir, explicit });
        if (dir) check(++dirs <= LIMIT.dirs, '目录数量超限');
      }
    }
  }
  return total;
}
