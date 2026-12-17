import type { LocalBytes } from './local';
import { check, LIMIT, strict } from './safety';
import { encodingPrefix, validText, type Encoding } from './text';

const width = LIMIT.pageBytes;
const invalid = '该页含无效编码或二进制内容，已停止。可先在本地将文本副本转成 UTF-8。';
export type TextPage = { index: number; start: number; end: number; text: string };

// Assign a code point which straddles the cut to the following page. Both
// neighbouring reads see four bytes on either side and reach the same cut.
function aligned(b: Uint8Array, cut: number, encoding: Encoding) {
  if (encoding === 'UTF-16LE' || encoding === 'UTF-16BE') {
    check(cut >= 2 && cut + 1 < b.length, invalid);
    const view = new DataView(b.buffer, b.byteOffset, b.length);
    const unit = view.getUint16(cut, encoding === 'UTF-16LE');
    if (
      (unit >= 0xdc00 && unit <= 0xdfff) ||
      (unit === 10 && view.getUint16(cut - 2, encoding === 'UTF-16LE') === 13)
    )
      return cut - 2;
    return cut;
  }
  if (b[cut] === 10 && b[cut - 1] === 13) return cut - 1;
  let back = 0;
  while ((b[cut - back] & 0xc0) === 0x80) {
    check(++back <= 3, invalid);
  }
  return cut - back;
}

export class TextPages {
  readonly total: number;
  private codec?: Encoding;
  private offsets = new Map<number, number>();
  get encoding() {
    return this.codec;
  }
  constructor(
    readonly source: LocalBytes,
    private forceGB = false,
  ) {
    check(Number.isSafeInteger(source.size) && source.size > 0, '无法确认文件长度。');
    this.total = Math.ceil(source.size / width);
  }
  async get(index: number, signal: AbortSignal): Promise<TextPage> {
    check(!signal.aborted, '操作已取消。');
    check(Number.isSafeInteger(index) && index >= 0 && index < this.total, '页码超出范围。');
    check(index === 0 || this.codec, '请从第一页开始读取。');
    if (this.codec === 'GB18030?') return this.legacy(index, signal);
    const pos = index * width,
      next = Math.min(pos + width, this.source.size);
    const from = Math.max(0, pos - 4),
      to = Math.min(this.source.size, next + 4);
    const b = await this.source.read(from, to, signal);
    check(b.length === to - from && !signal.aborted, '文件分段已中断。');
    const enc = this.codec ?? encodingPrefix(b);
    if (enc.startsWith('UTF-16')) check(this.source.size % 2 === 0, 'UTF-16 字节不完整，请检查原文件。');
    const prefix = enc === 'UTF-8 BOM' ? 3 : enc.startsWith('UTF-16') ? 2 : 0;
    if (!index && this.forceGB) {
      check(enc === 'UTF-8', '已带有明确的字节序标记。');
      return this.firstLegacy(b, true);
    }
    let start: number, end: number, text: string;
    try {
      start = index === 0 ? prefix : aligned(b, pos - from, enc);
      end = next === this.source.size ? b.length : aligned(b, next - from, enc);
      text = strict(b.subarray(start, end), enc === 'UTF-8 BOM' ? 'utf-8' : enc);
    } catch {
      if (index === 0 && enc === 'UTF-8' && !this.codec) return this.firstLegacy(b, false);
      throw new Error(invalid);
    }
    validText(text);
    this.codec = enc;
    return { index, text, start: from + start, end: from + end };
  }

  // A GB18030 trail byte may also be a lead byte. Start at a known boundary
  // and advance in order when seeking. Keep a small bounded set of offsets.
  private firstLegacy(b: Uint8Array, forced: boolean) {
    const page = this.legacyPage(0, 0, b);
    check(forced || /[\u3400-\u9fff]/.test(page.text), invalid);
    this.codec = 'GB18030?';
    return page;
  }
  private legacyPage(index: number, start: number, b: Uint8Array): TextPage {
    const desired = Math.min(this.source.size, (index + 1) * width);
    const final = desired === this.source.size;
    for (let back = 0; back <= (final ? 0 : 3); ++back) {
      let end = desired - back;
      if (!final && b[end - start] === 10 && b[end - start - 1] === 13) --end;
      let text: string;
      try {
        text = strict(b.subarray(0, end - start), 'gb18030');
      } catch {
        continue;
      }
      validText(text);
      this.offsets.set(index + 1, end);
      if (this.offsets.size > 512) this.offsets.delete(this.offsets.keys().next().value!);
      return { index, start, end, text };
    }
    throw new Error(invalid);
  }
  private async legacy(index: number, signal: AbortSignal): Promise<TextPage> {
    let at = 0,
      start = 0;
    for (const [n, offset] of this.offsets)
      if (n <= index && n >= at) {
        at = n;
        start = offset;
      }
    let tick = Date.now();
    for (;;) {
      const to = Math.min(this.source.size, (at + 1) * width + 1);
      const b = await this.source.read(start, to, signal);
      check(!signal.aborted && b.length === to - start, '分段读取已取消。');
      const page = this.legacyPage(at, start, b);
      if (at === index) return page;
      start = page.end;
      ++at;
      if (Date.now() - tick >= 16) {
        await new Promise<void>((r) => setTimeout(r, 0));
        tick = Date.now();
      }
    }
  }
}
