import { paintCode, liveLimit } from './syntax';

// The textarea remains the only input, clipboard, draft and save source.
// Decoration is opt-out. Drop it during IME composition or mismatched layout.
export function decorateEditor(
  editor: HTMLTextAreaElement,
  path: string,
  actions: HTMLElement,
  signal: AbortSignal,
) {
  const doc = editor.ownerDocument,
    win = doc.defaultView;
  if (!win?.ResizeObserver) return;
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  const large = doc.createElement('span');
  large.className = 'qf-meta';
  large.textContent = '长文编辑 · 阅读时高亮';
  actions.append(toggle, large);
  const layer = doc.createElement('div'),
    mirror = doc.createElement('pre');
  layer.className = 'qf-code-edit';
  mirror.className = 'qf-mirror';
  mirror.setAttribute('aria-hidden', 'true');
  editor.before(layer);
  layer.append(mirror, editor);
  let enabled = true,
    composing = false,
    timer: number | undefined;
  const sync = () => {
    mirror.scrollTop = editor.scrollTop;
    mirror.scrollLeft = editor.scrollLeft;
  };
  const hide = () => layer.classList.remove('qf-lit');
  const align = () => {
    hide();
    if (
      !enabled ||
      composing ||
      signal.aborted ||
      timer !== undefined ||
      !editor.clientWidth ||
      !mirror.childNodes.length
    )
      return;
    mirror.style.width = editor.clientWidth + 'px';
    mirror.style.height = editor.clientHeight + 'px';
    // A custom theme can give a pre and a textarea different metrics.
    // Leave the real input visible if these do not match.
    if (
      Math.abs(mirror.scrollHeight - editor.scrollHeight) > 1 ||
      Math.abs(mirror.scrollWidth - editor.scrollWidth) > 1
    )
      return;
    sync();
    layer.classList.add('qf-lit');
  };
  const paint = () => {
    timer = undefined;
    if (signal.aborted || composing || !enabled) return;
    const text = editor.value;
    if (!paintCode(mirror, path, text)) {
      mirror.replaceChildren();
      return;
    }
    align();
  };
  const update = () => {
    hide();
    win.clearTimeout(timer);
    timer = undefined;
    if (composing || signal.aborted) return;
    const tooLarge = editor.textLength > liveLimit;
    toggle.hidden = tooLarge;
    large.hidden = !tooLarge;
    if (tooLarge || !enabled) {
      mirror.replaceChildren();
      return;
    }
    // Coalesce expensive paints. Typing and saving never wait on this timer.
    // Chromium can emit one event per inserted line, even for one paste.
    timer = win.setTimeout(paint, editor.textLength > 8000 ? 180 : 0);
  };
  toggle.setAttribute('aria-pressed', 'true');
  toggle.title = '切换编辑高亮，不改变原文';
  toggle.textContent = '高亮';
  toggle.onclick = () => {
    enabled = !enabled;
    toggle.setAttribute('aria-pressed', String(enabled));
    update();
    editor.focus();
  };
  const observer = new win.ResizeObserver(align);
  observer.observe(editor);
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      win.clearTimeout(timer);
    },
    { once: true },
  );
  editor.addEventListener('compositionstart', () => {
    composing = true;
    update();
  });
  editor.addEventListener('compositionend', () => {
    composing = false;
    update();
  });
  editor.addEventListener('input', update);
  editor.addEventListener('scroll', sync, { passive: true });
  update();
}
