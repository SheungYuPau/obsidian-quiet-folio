import { check, equal, guardLength, strict, utf8, LIMIT, size } from './safety';

export type Encoding = 'UTF-8' | 'UTF-8 BOM' | 'UTF-16LE' | 'UTF-16BE' | 'GB18030?';
export interface Plain {
  raw: string;
  editor: string;
  eol: string;
  encoding: Encoding;
  readOnly?: string;
  copyOnly: boolean;
}
const unsafe = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff\ud800-\udfff]/u;
export function validText(s: string) {
  check(!unsafe.test(s), '检测到二进制、控制字符或损坏文本，已停止。');
}
function bytesOf(raw: string, encoding: Encoding): Uint8Array {
  validText(raw);
  check(encoding !== 'GB18030?', '编码不确定，不能写入');
  if (encoding === 'UTF-8' || encoding === 'UTF-8 BOM')
    return utf8.encode((encoding === 'UTF-8 BOM' ? '\ufeff' : '') + raw);
  const b = new Uint8Array((1 + raw.length) * 2);
  const dv = new DataView(b.buffer),
    le = encoding === 'UTF-16LE';
  dv.setUint16(0, 0xfeff, le);
  for (let i = 0; i < raw.length; ++i) dv.setUint16(2 + i * 2, raw.charCodeAt(i), le);
  return b;
}
function declaration(s: string) {
  const part = s.slice(0, 2048);
  return (
    part.match(/<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([a-z0-9_.-]+)/i)?.[1] ??
    part.match(/^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']\s*([a-z0-9_.-]+)/i)?.[1]
  )
    ?.toLowerCase()
    .replace(/[-_]/g, '');
}
// Never allocate a match array for every newline in a dense log. A textarea
// normalizes CR and CRLF, so put each original separator back when committing.
function lineEnding(raw: string) {
  let mask = 0;
  for (let i = 0; i < raw.length; ++i) {
    if (raw[i] === '\r') {
      if (raw[i + 1] === '\n') {
        mask |= 1;
        ++i;
      } else mask |= 2;
    } else if (raw[i] === '\n') mask |= 4;
    if (mask & (mask - 1)) return '混合换行';
  }
  return mask === 1 ? 'CRLF' : mask === 2 ? 'CR' : mask === 4 ? 'LF' : '单行';
}
function lineMap(value: string, source?: Plain) {
  if (source ? source.eol === '单行' || source.eol === 'LF' : !value.includes('\r')) return value;
  const mixed = source?.eol === '混合换行';
  const original = source?.raw ?? '';
  const mismatch = '混合换行文件请保持行数不变，以保留逐行换行符。';
  let position = 0,
    used = 0;
  const chunk = new Uint16Array(4096),
    result: string[] = [];
  const put = (unit: number) => {
    chunk[used++] = unit;
    if (used === chunk.length) {
      result.push(String.fromCharCode(...chunk));
      used = 0;
    }
  };
  for (let i = 0; i < value.length; ++i) {
    const unit = value.charCodeAt(i);
    if (!source && unit === 13) {
      if (value[i + 1] === '\n') ++i;
      put(10);
    } else if (source && unit === 10) {
      if (mixed) {
        while (position < original.length && original[position] !== '\r' && original[position] !== '\n')
          ++position;
        check(position < original.length, mismatch);
        const code = original.charCodeAt(position++);
        put(code);
        if (code === 13 && original[position] === '\n') {
          put(10);
          ++position;
        }
      } else {
        put(13);
        if (source.eol === 'CRLF') put(10);
      }
    } else put(unit);
  }
  if (mixed) check(!original.includes('\r', position) && !original.includes('\n', position), mismatch);
  if (used) result.push(String.fromCharCode(...chunk.subarray(0, used)));
  return result.join('');
}
export function encodingPrefix(b: Uint8Array): Encoding {
  const begins = (...p: number[]) => p.every((n, i) => b[i] === n);
  check(
    !begins(0, 0, 254, 255) &&
      !begins(255, 254, 0, 0) &&
      !begins(80, 75, 3, 4) &&
      !begins(77, 90, 144, 0) &&
      !begins(37, 80, 68, 70, 45) &&
      !begins(82, 97, 114, 33, 26, 7) &&
      !begins(55, 122, 188, 175, 39, 28) &&
      !begins(71, 73, 70, 56) &&
      !begins(127, 69, 76, 70),
    '疑似二进制或不支持的编码，已停止。',
  );
  if (begins(255, 254)) return 'UTF-16LE';
  if (begins(254, 255)) return 'UTF-16BE';
  if (begins(239, 187, 191)) return 'UTF-8 BOM';
  return 'UTF-8';
}
export function readText(b: Uint8Array): Plain {
  guardLength(b.length, LIMIT.textEdit);
  let encoding: Encoding = encodingPrefix(b),
    raw: string,
    readOnly: string | undefined;
  if (encoding.startsWith('UTF-16')) {
    try {
      raw = strict(b.subarray(2), encoding);
    } catch {
      throw new Error('UTF-16 数据不完整，不能编辑');
    }
  } else if (encoding === 'UTF-8 BOM') {
    try {
      raw = strict(b.subarray(3));
    } catch {
      throw new Error('UTF-8 数据不完整，不能编辑');
    }
  } else {
    try {
      raw = strict(b);
    } catch {
      try {
        raw = strict(b, 'gb18030');
      } catch {
        throw new Error('无法确定文本编码或文件为二进制，不能编辑');
      }
      check(/[\u3400-\u9fff]/.test(raw), '无法确认编码，不能编辑');
      encoding = 'GB18030?';
      readOnly = '按 GB18030 试读，编码未经确认，仅供预览。';
    }
  }
  validText(raw);
  if (!readOnly) check(equal(bytesOf(raw, encoding), b), '无法无损往返该编码，不能编辑');
  const declared = declaration(raw);
  if (
    declared &&
    !(
      encoding.toLowerCase().replace(/-/g, '').startsWith(declared) &&
      /^(utf8|utf16|utf16le|utf16be)$/.test(declared)
    )
  ) {
    readOnly = '文件声明的编码与解码结果不一致，仅供预览。';
  }
  if (raw.includes('\ufffd')) readOnly = '文本中存在替换字符，仅供预览。';
  return {
    raw,
    get editor() {
      return lineMap(raw);
    },
    eol: lineEnding(raw),
    encoding,
    readOnly,
    copyOnly: encoding.startsWith('UTF-16'),
  };
}

export function editedText(t: Plain, value: string, max: number = LIMIT.textEdit) {
  check(!t.readOnly, t.readOnly ?? '只读');
  max = Math.min(max, LIMIT.textEdit);
  const tooLarge =
    '修改后超过编辑上限 ' + size(max) + '。原件未改，草稿仍在当前编辑器，请缩短内容或复制到本地编辑器。';
  check(value.length <= max, tooLarge);
  validText(value);
  check(!value.includes('\r'), '编辑器换行异常，不能保存');
  const raw = lineMap(value, t);
  const data = bytesOf(raw, t.encoding);
  check(data.length <= max, tooLarge);
  const reread = readText(data);
  check(
    reread.raw === raw && !reread.readOnly && reread.encoding === t.encoding,
    '修改后无法按原编码无损重读，未保存。',
  );
  return data;
}
