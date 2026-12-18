import { paintCode } from './syntax';
import type { TextPage } from './pages';
import { reason } from './safety';

type Navigation = {
  path: string;
  total: number;
  first: TextPage;
  signal: AbortSignal;
  allowed: () => boolean;
  move: (n: number) => Promise<TextPage>;
  progress: (s: string) => void;
  error: (e: unknown) => void;
  done: (page: TextPage) => void;
};

// One page in the DOM, one operation at a time. A bad later page never
// replaces the last successfully decoded text or advances the page number.
export function pager(foot: HTMLElement, main: HTMLElement, options: Navigation) {
  const doc = foot.ownerDocument;
  const pre = doc.createElement('pre');
  pre.className = 'qf-raw';
  main.appendChild(pre);
  const nav = doc.createElement('nav');
  nav.className = 'qf-pages';
  nav.setAttribute('aria-label', '分段阅读翻页');
  foot.appendChild(nav);
  const add = (text: string, fn: () => void) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', fn);
    nav.appendChild(b);
    return b;
  };
  let page = options.first,
    busy = false;
  const prev = add('上一页', () => void move(page.index - 1));
  const input = doc.createElement('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.enterKeyHint = 'go';
  input.maxLength = String(options.total).length;
  input.setAttribute('aria-label', '目标页码');
  nav.appendChild(input);
  const label = doc.createElement('span');
  label.className = 'qf-meta';
  label.textContent = '/ ' + options.total;
  nav.appendChild(label);
  const jump = () => {
    if (!/^[0-9]+$/.test(input.value) || Number(input.value) < 1 || Number(input.value) > options.total) {
      input.value = String(page.index + 1);
      options.error(new Error('请输入 1 到 ' + options.total + ' 之间的页码。'));
      return;
    }
    input.blur();
    void move(Number(input.value) - 1);
  };
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      jump();
    }
  });
  const go = add('跳转', jump);
  const next = add('下一页', () => void move(page.index + 1));
  const controls = () => {
    prev.disabled = busy || page.index === 0;
    next.disabled = busy || page.index + 1 === options.total;
    input.disabled = go.disabled = busy;
    input.value = String(page.index + 1);
  };
  const paint = () => {
    paintCode(pre, options.path, page.text, page.index > 0);
    pre.setAttribute('aria-label', '第 ' + (page.index + 1) + ' 页，共 ' + options.total + ' 页');
    main.scrollTop = main.scrollLeft = 0;
    options.done(page);
  };
  async function move(n: number) {
    if (busy || options.signal.aborted || !options.allowed()) return;
    busy = true;
    controls();
    options.progress('正在定位第 ' + (n + 1) + ' 页…');
    try {
      const result = await options.move(n);
      if (options.signal.aborted || !options.allowed()) return;
      page = result;
      paint();
    } catch (e) {
      if (!options.signal.aborted) options.error(e instanceof Error ? e : new Error(reason(e)));
    } finally {
      busy = false;
      controls();
    }
  }
  paint();
  controls();
  return () => busy;
}
