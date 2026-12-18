import { Modal, Notice, type App } from 'obsidian';
import { base, kind } from './safety';
import { unchanged, verifyStamp, type FileStamp, type Snapshot } from './store';

// This host capability is not part of the public Obsidian API. Never synthesize
// a file:// URI, pass a vault resource URL to a page, or open a blob in the host.
type ExternalHost = App & {
  openWithDefaultApp?: (path: string) => unknown;
};
const manual = '若未打开浏览器，请在系统文件管理器中找到此文件，选择“打开方式 → 浏览器”。';

export class BrowserPrompt extends Modal {
  private closed = false;
  private dismiss = () => this.close();
  constructor(
    app: App,
    private original: Snapshot | FileStamp,
    private signal: AbortSignal,
    private isCurrent: () => boolean,
  ) {
    super(app);
  }
  onOpen() {
    const root = this.contentEl,
      file = this.original,
      host = this.app as ExternalHost;
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string) => {
      const el = root.ownerDocument.createElement(tag);
      el.textContent = text;
      root.append(el);
      return el;
    };
    this.signal.addEventListener('abort', this.dismiss, { once: true });
    root.classList.add('qf-browser');
    add('h3', '在浏览器中打开原始 HTML');
    add('strong', base(file.path));
    add(
      'p',
      '仅打开你信任的文件。外部应用可以执行脚本、访问网络，也可能看到文件位置。简阅的离线保护只在预览中生效。',
    );
    if (!('bytes' in file)) add('p', '这是大文件，将打开整份原件。简阅只检查了文件信息和已读取的部分。');
    const info = add(
      'p',
      typeof host.openWithDefaultApp === 'function'
        ? '系统会用默认应用打开这一个文件。若出现选择框，请选浏览器。'
        : '当前宿主没有提供外部打开接口。' + manual,
    );
    info.setAttribute('role', 'status');
    const cancel = add('button', '返回简阅');
    cancel.type = 'button';
    cancel.onclick = this.dismiss;
    cancel.focus();
    if (typeof host.openWithDefaultApp !== 'function') return;
    const open = add('button', '信任并用系统打开');
    open.type = 'button';
    open.className = 'mod-cta';
    open.onclick = async (event) => {
      if (
        !event.isTrusted ||
        open.disabled ||
        this.closed ||
        this.signal.aborted ||
        kind(file.path) !== 'html'
      )
        return;
      open.disabled = true;
      try {
        if ('bytes' in file) await unchanged(this.app.vault, file);
        else await verifyStamp(this.app.vault, file);
      } catch {
        info.textContent = '无法确认原文件未变。请返回简阅，重新读取后再试。';
        return;
      }
      if (this.closed || this.signal.aborted) return;
      if (
        !this.isCurrent() ||
        file.file.path !== file.path ||
        this.app.vault.getFileByPath(file.path) !== file.file
      ) {
        info.textContent = '文件已变化，请返回简阅并重新读取。';
        return;
      }
      try {
        const result = await host.openWithDefaultApp!(file.path);
        if (result === false) throw Error();
        if (this.closed) return;
        this.close();
        new Notice('已请求系统打开。' + manual, 8000);
      } catch {
        if (!this.closed) info.textContent = '系统未能打开文件。' + manual;
      }
    };
  }
  onClose() {
    this.closed = true;
    this.signal.removeEventListener('abort', this.dismiss);
    this.contentEl.replaceChildren();
  }
}
