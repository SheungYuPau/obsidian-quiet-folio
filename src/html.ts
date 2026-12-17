import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { asBuffer, check, ext, guardLength, LIMIT, parent, safePath } from './safety';

const tags = new Set(
  'article section div header footer main aside nav address blockquote p pre code kbd samp var strong b em i small s del ins u sub sup mark span h1 h2 h3 h4 h5 h6 hr br wbr ul ol li dl dt dd table caption thead tbody tfoot tr th td figure figcaption ruby rt rp q cite time abbr bdi bdo'.split(
    ' ',
  ),
);
const drop = new Set(
  'head script style noscript meta base link iframe frame frameset embed object param applet video audio source track svg math canvas template form input button textarea select dialog portal fencedframe title'.split(
    ' ',
  ),
);
type Node = DefaultTreeAdapterMap['childNode'];
type ImageReader = (path: string, limit: number) => Promise<Uint8Array>;
const offline = '插图不可用';
const extensions = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);

export function resolveImage(from: string, value: string, config: string) {
  const s = decodeURIComponent(value.trim().split(/[?#]/, 1)[0]);
  check(s && !/^[\\/]|[:\\?#\x00-\x1f]/.test(s) && extensions.has(ext(s)), offline);
  const parts = parent(from) ? parent(from).split('/') : [];
  for (const p of s.split('/')) {
    if (p === '.') continue;
    if (p === '..') {
      check(parts.length, offline);
      parts.pop();
    } else {
      check(p, offline);
      parts.push(p);
    }
  }
  return safePath(parts.join('/'), { cfg: config });
}
export function raster(b: Uint8Array) {
  guardLength(b.length, LIMIT.image);
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const starts = (s: string, n = 0) => [...s].every((c, i) => b[i + n] === c.charCodeAt(0));
  let w = 0,
    h = 0,
    mime = '';
  if (b.length >= 33 && starts('\x89PNG\r\n\x1a\n') && d.getUint32(8) === 13 && starts('IHDR', 12)) {
    w = d.getUint32(16);
    h = d.getUint32(20);
    mime = 'image/png';
  } else if (b.length > 13 && (starts('GIF89a') || starts('GIF87a'))) {
    w = d.getUint16(6, true);
    h = d.getUint16(8, true);
    mime = 'image/gif';
  } else if (b.length >= 30 && starts('RIFF') && starts('WEBP', 8)) {
    mime = 'image/webp';
    if (starts('VP8X', 12)) {
      w = 1 + (d.getUint32(24, true) & 0xffffff);
      h = 1 + (d.getUint32(26, true) >>> 8);
    } else if (starts('VP8L', 12) && b[20] === 47) {
      const bits = d.getUint32(21, true);
      w = 1 + (bits & 16383);
      h = 1 + ((bits >>> 14) & 16383);
    } else if (starts('VP8 ', 12) && starts('\x9d\x01\x2a', 23)) {
      w = d.getUint16(26, true) & 16383;
      h = d.getUint16(28, true) & 16383;
    }
  } else if (starts('\xff\xd8')) {
    let i = 2;
    while (i + 9 < b.length && b[i] === 255) {
      if (b[i + 1] === 255) {
        ++i;
        continue;
      }
      if ([192, 193, 194].includes(b[i + 1])) {
        h = d.getUint16(i + 5);
        w = d.getUint16(i + 7);
        mime = 'image/jpeg';
        break;
      }
      const step = d.getUint16(i + 2);
      if (step < 2 || b[i + 1] === 218) break;
      i += step + 2;
    }
  }
  check(mime && w && h && w * h <= LIMIT.pixels && w <= 8192 && h <= 8192, offline);
  return { mime, pixels: w * h };
}
function inlineImage(s: string) {
  const m = /^data:image\/(?:png|jpeg|gif|webp);base64,([a-z0-9+/=\s]+)$/i.exec(s);
  check(m && m[1].length <= 1.4 * LIMIT.image, offline);
  return Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
}

// parse5 never hands untrusted markup to a browser parser. Rebuild from a small inert grammar.
// No original style, classes, IDs, URLs or event handlers are ever copied into the host.
export function renderArticle(
  container: HTMLElement,
  source: string,
  path: string,
  config: string,
  read: ImageReader,
  signal: AbortSignal,
  paginate?: (count: number, show: (page: number) => void) => void,
) {
  check(
    source.length <= LIMIT.html && (source.match(/</g)?.length ?? 0) <= 20000,
    'HTML 结构过大，请查看源码。',
  );
  const tree = parse(source);
  const doc = container.ownerDocument,
    fragment = doc.createDocumentFragment();
  const tasks: { slot: HTMLElement; src: string; alt: string }[] = [];
  // Keep long articles from forcing a single uninterruptible browser layout.
  // Start the new page with the same inert ancestor chain. Only the current
  // page is attached, and inactive pages retain their image placeholder nodes.
  const pages = [fragment],
    parents: (HTMLElement | DocumentFragment)[] = [fragment];
  let count = 0,
    units = 0,
    nodes = 0;
  const next = () => {
    const page = doc.createDocumentFragment();
    pages.push(page);
    parents[0] = page;
    for (let i = 1; i < parents.length; i++) {
      const child = parents[i].cloneNode(false) as HTMLElement;
      parents[i - 1].appendChild(child);
      parents[i] = child;
    }
    units = nodes = 0;
  };
  function visit(node: Node, depth: number) {
    check(++count <= 24000 && depth <= 96, 'HTML 层级或元素过多，请查看源码。');
    if (nodes >= 2000 || units >= 16000) next();
    ++nodes;
    const host = parents[parents.length - 1];
    if ('value' in node && node.nodeName === '#text') {
      let offset = 0;
      while (offset < node.value.length) {
        let end = Math.min(node.value.length, offset + 16000 - units);
        if (end < node.value.length && /[\udc00-\udfff]/.test(node.value[end])) ++end;
        parents[parents.length - 1].appendChild(doc.createTextNode(node.value.slice(offset, end)));
        units += end - offset;
        offset = end;
        if (offset < node.value.length) next();
      }
      return;
    }
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
    const tag = node.tagName;
    if (drop.has(tag) || node.attrs.some((a) => a.name === 'hidden')) return;
    function attr(k: string) {
      return (
        (node as DefaultTreeAdapterMap['element']).attrs.find((a) => a.name === k && !a.namespace)?.value ??
        ''
      );
    }
    if (tag === 'img') {
      const slot = doc.createElement('span'),
        alt = attr('alt').slice(0, 180);
      slot.className = 'qf-image-note';
      slot.textContent = '〔' + (alt || '插图') + ' · 已省略〕';
      units += slot.textContent.length;
      host.appendChild(slot);
      if (tasks.length < 32) tasks.push({ slot, src: attr('src'), alt });
      return;
    }
    let target = host;
    if (tags.has(tag) || tag === 'a') {
      const el = doc.createElement(tag === 'a' ? 'span' : tag);
      if (tag === 'a') el.className = 'qf-link-text';
      if (tag === 'th' || tag === 'td') {
        for (const k of ['colspan', 'rowspan'])
          if (/^[1-9][0-9]?$/.test(attr(k))) el.setAttribute(k, attr(k));
      }
      if (tag === 'ol' && /^[0-9]{1,6}$/.test(attr('start'))) el.setAttribute('start', attr('start'));
      if (/^(ltr|rtl|auto)$/.test(attr('dir'))) el.dir = attr('dir');
      host.appendChild(el);
      target = el;
    } else if (tag === 'details' || tag === 'summary') {
      target = doc.createElement(tag === 'summary' ? 'strong' : 'section');
      host.appendChild(target);
    }
    if (target !== host) parents.push(target);
    for (const child of node.childNodes) visit(child, depth + 1);
    if (target !== host) parents.pop();
  }
  for (const child of tree.childNodes) visit(child, 0);
  if (paginate && pages.length > 1) {
    let current = -1;
    const show = (index: number) => {
      if (signal.aborted || index === current || index < 0 || index >= pages.length) return;
      if (current >= 0) while (container.firstChild) pages[current].appendChild(container.firstChild);
      container.replaceChildren(pages[index]);
      current = index;
    };
    show(0);
    paginate(pages.length, show);
  } else container.replaceChildren(...pages);
  const urls = new Set<string>();
  signal.addEventListener(
    'abort',
    () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    },
    { once: true },
  );
  return (async () => {
    let bytes = 0,
      pixels = 0;
    for (const { slot, src, alt } of tasks) {
      if (signal.aborted || bytes >= LIMIT.images || pixels >= 24_000_000) return;
      try {
        const b = /^data:/i.test(src)
          ? inlineImage(src)
          : await read(resolveImage(path, src, config), Math.min(LIMIT.image, LIMIT.images - bytes));
        if (signal.aborted) return;
        bytes += b.length;
        const shape = raster(b);
        pixels += shape.pixels;
        if (bytes > LIMIT.images || pixels > 24_000_000) return;
        const url = URL.createObjectURL(new Blob([asBuffer(b)], { type: shape.mime }));
        urls.add(url);
        const img = doc.createElement('img');
        img.alt = alt;
        img.decoding = 'async';
        img.loading = 'lazy';
        img.addEventListener(
          'error',
          () => {
            img.replaceWith(slot);
          },
          { once: true },
        );
        img.src = url;
        slot.replaceWith(img);
      } catch {
        /* Render alt text without attempting any network or fallback URL. */
      }
    }
  })();
}
