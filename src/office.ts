import { SaxesParser, type SaxesTagNS } from 'saxes';
import { check, LIMIT, strict, utf8 } from './safety';
import { Zip } from './zip';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const strictWord = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const content = 'http://schemas.openxmlformats.org/package/2006/content-types';
const relations = 'http://schemas.openxmlformats.org/package/2006/relationships';
const mainType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const main = 'word/document.xml';
const invalid = 'DOCX 结构无效、加密或格式不受支持。';
interface X {
  ns: string;
  tag: string;
  text: string;
  props: Record<string, string>;
  children: X[];
  start: number;
  end: number;
  literal: boolean;
}
function xml(raw: string): X {
  check(!/<!DOCTYPE|<!ENTITY/i.test(raw), '不解析带 DTD 或实体声明的 DOCX');
  const p = new SaxesParser({ xmlns: true }),
    stack: X[] = [];
  let root: X | undefined,
    elements = 0;
  p.on('xmldecl', (d) => check(!d.encoding || /^utf-?8$/i.test(d.encoding), 'DOCX 仅支持 UTF-8 XML'));
  p.on('error', () => {
    throw new Error(invalid);
  });
  p.on('opentag', (t: SaxesTagNS) => {
    check(
      stack.length < 90 && ++elements <= 70000 && Object.keys(t.attributes).length <= 100,
      'DOCX 层级或元素数量过多',
    );
    const props: Record<string, string> = Object.create(null);
    for (const a of Object.values(t.attributes)) props[a.name] = a.value;
    const x: X = {
      ns: t.uri,
      tag: t.local,
      text: '',
      props,
      children: [],
      start: p.position,
      end: -1,
      literal: !t.isSelfClosing,
    };
    if (stack.length) stack[stack.length - 1].children.push(x);
    else root = x;
    stack.push(x);
  });
  p.on('text', (s) => {
    if (stack.length) stack[stack.length - 1].text += s;
  });
  p.on('cdata', (s) => {
    const e = stack[stack.length - 1];
    e.literal = false;
    e.text += s;
  });
  p.on('closetag', (t) => {
    const e = stack.pop()!;
    if (!t.isSelfClosing && e.tag === 't') {
      e.end = raw.lastIndexOf('<', p.position - 1);
      check(e.end >= e.start && raw.slice(e.end, p.position).startsWith('</' + t.name), invalid);
      e.literal = e.literal && !raw.slice(e.start, e.end).includes('<');
    }
  });
  p.write(raw).close();
  check(root && !stack.length, invalid);
  return root;
}
function child(e: X, name: string) {
  return e.children.find((x) => x.ns === e.ns && x.tag === name);
}
function walk(e: X, f: (node: X) => void) {
  f(e);
  for (const c of e.children) walk(c, f);
}
function display(p: X, ns: string): string {
  const parts: string[] = [];
  function show(x: X) {
    if (x.ns === ns) {
      switch (x.tag) {
        case 'del':
        case 'moveFrom':
        case 'instrText':
        case 'pPr':
        case 'rPr':
          return;
        case 'drawing':
        case 'object':
        case 'pict':
          parts.push('〔插图或对象〕');
          return;
        case 'tab':
          parts.push('\t');
          return;
        case 'br':
        case 'cr':
          parts.push('\n');
          return;
        case 't':
          parts.push(x.text);
          return;
        case 'r': {
          const r = child(x, 'rPr');
          if (r && (child(r, 'vanish') || child(r, 'webHidden'))) return;
        }
      }
    }
    if (x.tag === 'AlternateContent') {
      parts.push('〔兼容对象〕');
      return;
    }
    for (const c of x.children) show(c);
  }
  show(p);
  return parts.join('');
}
const pProps = new Set(
  'pStyle jc spacing ind keepNext keepLines pageBreakBefore widowControl contextualSpacing outlineLvl textAlignment bidi suppressAutoHyphens rPr tabs tab'.split(
    ' ',
  ),
);
const rProps = new Set(
  'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid color spacing w kern position sz szCs highlight u vertAlign rtl cs lang shd'.split(
    ' ',
  ),
);
function safeProperties(p: X, props: Set<string>): boolean {
  return p.children.every(
    (c) =>
      c.ns === p.ns &&
      props.has(c.tag) &&
      (c.tag === 'rPr'
        ? safeProperties(c, rProps)
        : c.tag === 'tabs'
          ? c.children.every((t) => t.ns === p.ns && t.tag === 'tab' && !t.children.length)
          : !c.children.length),
  );
}
function plainRun(p: X) {
  if (
    p.text.trim() ||
    p.children.some((c) => c.ns !== p.ns) ||
    !/^(pPr )?r$/.test(p.children.map((c) => c.tag).join(' '))
  )
    return;
  const pp = child(p, 'pPr'),
    run = child(p, 'r')!;
  if (pp && !safeProperties(pp, pProps)) return;
  if (
    run.text.trim() ||
    run.children.some((c) => c.ns !== p.ns) ||
    !/^(rPr )?t$/.test(run.children.map((c) => c.tag).join(' '))
  )
    return;
  const rp = child(run, 'rPr'),
    t = child(run, 't')!;
  if (rp && !safeProperties(rp, rProps)) return;
  if (!t.literal || t.children.length || !t.text || t.text.length > 32000 || /[\r\n\t]/.test(t.text))
    return;
  if (
    Object.keys(t.props).some((k) => k !== 'xml:space') ||
    (t.props['xml:space'] && !['default', 'preserve'].includes(t.props['xml:space']))
  )
    return;
  return t;
}
export interface Paragraph {
  text: string;
  style: 'heading' | 'body' | 'cell' | 'object';
  writable: boolean;
}
interface Patch {
  start: number;
  end: number;
  preserve: boolean;
}
export class Office {
  readonly rows: Paragraph[] = [];
  readonly patches = new Map<number, Patch>();
  readonly zip: Zip;
  readonly raw: string;
  readonly lock: string;
  constructor(bytes: Uint8Array) {
    const zip = (this.zip = new Zip(bytes, true));
    const text = (name: string, max: number) => {
      const part = zip.get(name);
      check(
        part.size <= max,
        name === main
          ? 'DOCX 正文 XML 超过 4 MiB，解析内存过高。请用本地 Office 将文档拆成较小副本。'
          : 'DOCX 元数据超过 512 KiB，请用本地 Office 另存精简副本。',
      );
      return strict(zip.read(part, max));
    };
    const types = xml(text('[Content_Types].xml', 512 * 1024));
    check(
      types.ns === content &&
        types.tag === 'Types' &&
        types.children.filter(
          (x) =>
            x.ns === content &&
            x.tag === 'Override' &&
            x.props.PartName === '/' + main &&
            x.props.ContentType === mainType,
        ).length === 1,
      invalid,
    );
    const rels = xml(text('_rels/.rels', 512 * 1024));
    check(
      rels.ns === relations &&
        rels.tag === 'Relationships' &&
        rels.children.filter(
          (x) =>
            x.ns === relations &&
            x.tag === 'Relationship' &&
            /\/officeDocument$/.test(x.props.Type) &&
            [main, '/' + main].includes(x.props.Target) &&
            x.props.TargetMode !== 'External',
        ).length === 1,
      invalid,
    );
    const raw = (this.raw = text(main, LIMIT.xml)),
      root = xml(raw),
      ns = root.ns;
    check((ns === word || ns === strictWord) && root.tag === 'document', invalid);
    const body = child(root, 'body');
    check(body, invalid);
    let lock = '';
    if (ns !== word) lock = '严格版 OOXML 仅支持预览。';
    if (
      zip.entries.some((e) =>
        /(_xmlsignatures|origin\.sigs|vbaProject|\/activeX\/|\/embeddings\/|\/afchunk|\.bin$)/i.test(
          e.path,
        ),
      ) ||
      types.children.some((e) => /signature|macroEnabled|activex|vba/i.test(e.props.ContentType ?? ''))
    )
      lock = '包含签名、宏或嵌入对象，仅供预览。';
    if (zip.entries.some((e) => e.path === 'word/settings.xml')) {
      const settings = xml(text('word/settings.xml', 512 * 1024));
      walk(settings, (node) => {
        if (/^(documentProtection|writeProtection|trackRevisions|attachedTemplate)$/.test(node.tag))
          lock = '存在文档保护、修订设置或关联模板，仅供预览。';
      });
    }
    walk(root, (node) => {
      if (
        /^(ins|del|moveFrom|moveTo|pPrChange|rPrChange|fldChar|instrText|customXml|altChunk|permStart|permEnd|commentRangeStart|commentRangeEnd|bookmarkStart|bookmarkEnd)$/.test(
          node.tag,
        )
      ) {
        lock = '含修订、域或跨段标记，仅供预览。';
      }
    });
    this.lock = lock;
    const add = (x: X, direct: boolean, table: boolean) => {
      const text = display(x, ns),
        t = !lock && direct ? plainRun(x) : undefined;
      const props = child(x, 'pPr'),
        style = props ? (child(props, 'pStyle')?.props['w:val'] ?? '') : '';
      const index = this.rows.length;
      check(index < 6000, 'DOCX 段落过多');
      if (t && t.text === text)
        this.patches.set(index, {
          start: t.start,
          end: t.end,
          preserve: t.props['xml:space'] === 'preserve',
        });
      this.rows.push({
        text,
        style: table ? 'cell' : /^(heading|title|标题)/i.test(style) ? 'heading' : 'body',
        writable: this.patches.has(index),
      });
    };
    const collect = (x: X, direct: boolean, table: boolean) => {
      if (x.ns === ns && x.tag === 'p') {
        add(x, direct, table);
        return;
      }
      if (x.ns === ns && ['del', 'moveFrom', 'sectPr'].includes(x.tag)) return;
      if (x.tag === 'AlternateContent' || x.tag === 'altChunk') {
        this.rows.push({ text: '〔未展开的对象〕', style: 'object', writable: false });
        return;
      }
      for (const sub of x.children) collect(sub, false, table || x.tag === 'tbl');
    };
    for (const x of body.children) collect(x, true, false);
    check(this.rows.length <= 6000, 'DOCX 段落过多');
  }
  copy(index: number, value: string) {
    const range = this.patches.get(index);
    check(range && !this.lock, '此段含复杂结构，禁止修改。');
    check(
      value.length > 0 &&
        value.length <= 32000 &&
        value.trim().length > 0 &&
        !/[\x00-\x1f\u007f-\u009f\ufffe\uffff\ud800-\udfff]/u.test(value),
      '请输入一段非空文字，不含换行、制表符或控制字符。',
    );
    check(range.preserve || value.trim() === value, '此段未启用首尾空格保留。请移除首尾空格。');
    check(value !== this.rows[index].text, '文字没有变化');
    const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const next = this.raw.slice(0, range.start) + escaped + this.raw.slice(range.end);
    const output = this.zip.replaceXml(utf8.encode(next));
    const proof = new Office(output);
    check(
      proof.raw === next &&
        proof.rows.length === this.rows.length &&
        proof.rows.every((r, i) => r.text === (i === index ? value : this.rows[i].text)),
      'DOCX 修改后无法重新校验',
    );
    return output;
  }
}
