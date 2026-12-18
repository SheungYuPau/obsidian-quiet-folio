import {
  FileView,
  FuzzySuggestModal,
  Modal,
  Notice,
  Platform,
  Plugin,
  setIcon,
  TFile,
  type WorkspaceLeaf,
} from 'obsidian';
import { openArchive, stemFor, type Archive } from './archives';
import { BrowserPrompt } from './external';
import { paintCode, language, liveLimit } from './syntax';
import { decorateEditor } from './editor';
import { renderArticle } from './html';
import { Office } from './office';
import {
  base,
  canChoose,
  check,
  ext,
  bufferLimit,
  LIMIT,
  loadGuard,
  strict,
  join,
  kind,
  parent,
  reason,
  registered,
  size,
  textExtensions,
} from './safety';
import {
  capture,
  copyPath,
  extract,
  readImage,
  saveCopy,
  saveOriginal,
  fileStamp,
  verifyStamp,
  type FileStamp,
  type Snapshot,
} from './store';
import { localResource, pickedFile, TransportError, type LocalBytes } from './local';
import { TextPages, type TextPage } from './pages';
import { pager } from './pager';
import { editedText, readText, type Plain } from './text';

const VIEW = 'quiet-folio-view';
type Job = () => unknown;
function node<K extends keyof HTMLElementTagNameMap>(host: HTMLElement, tag: K, cls = '', label?: string) {
  const el = host.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (label !== undefined) el.textContent = label;
  host.appendChild(el);
  return el;
}
function button(host: HTMLElement, title: string, action: Job, primary = false, icon = '') {
  const b = node(host, 'button', primary ? 'mod-cta' : '');
  b.type = 'button';
  if (icon) setIcon(node(b, 'span', 'qf-icon'), icon);
  node(b, 'span', '', title);
  b.addEventListener('click', () => {
    void action();
  });
  return b;
}
function field(host: HTMLElement, title: string, value: string) {
  const label = node(host, 'label', 'qf-field');
  node(label, 'span', '', title);
  const input = node(label, 'input');
  input.type = 'text';
  input.value = value;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'off');
  return input;
}
class Picker extends FuzzySuggestModal<TFile> {
  files: TFile[];
  constructor(private plugin: Folio) {
    super(plugin.app);
    this.files = this.app.vault.getFiles().filter((f) => canChoose(f.path));
    this.setPlaceholder('搜索库内文件，也可输入未知扩展名');
  }
  getItems() {
    return this.files;
  }
  getItemText(file: TFile) {
    return file.path;
  }
  onChooseItem(file: TFile) {
    void this.plugin.openChosen(file);
  }
}
interface Draft {
  path: string;
  value: string;
}
class Drafts extends Modal {
  constructor(private plugin: Folio) {
    super(plugin.app);
  }
  onOpen() {
    const root = this.contentEl;
    root.replaceChildren();
    root.classList.add('qf-drafts');
    node(root, 'h3', '', '本次会话的未保存草稿');
    node(root, 'p', '', '可选中并复制。重启应用、禁用插件后清空。');
    if (!this.plugin.drafts.size) node(root, 'p', '', '暂无草稿。');
    for (const draft of this.plugin.drafts) {
      const panel = node(root, 'details');
      node(panel, 'summary', '', draft.path);
      const t = node(panel, 'textarea');
      t.readOnly = true;
      t.value = draft.value;
      button(panel, '全选文字', () => {
        t.focus();
        t.select();
      });
      const drop = button(panel, '清除草稿', () => {
        drop.disabled = true;
        const sure = node(panel, 'div');
        button(sure, '确认清除', () => {
          this.plugin.drafts.delete(draft);
          panel.remove();
        });
        button(sure, '保留', () => {
          drop.disabled = false;
          sure.remove();
        });
      });
    }
  }
  onClose() {
    this.contentEl.replaceChildren();
  }
}

export default class Folio extends Plugin {
  readonly owned = new Set<string>();
  readonly drafts = new Set<Draft>();
  onload() {
    this.registerView(VIEW, (leaf) => new Reader(leaf, this));
    const skipped: string[] = [];
    for (const extension of registered) {
      try {
        this.registerExtensions([extension], VIEW);
        this.owned.add(extension);
      } catch {
        skipped.push(extension);
      }
    }
    this.addCommand({ id: 'open', name: '打开库内文件', callback: () => new Picker(this).open() });
    this.addCommand({ id: 'drafts', name: '查看未保存草稿', callback: () => new Drafts(this).open() });
    this.addCommand({
      id: 'extensions',
      name: '查看扩展名接管情况',
      callback: () => {
        new Notice(
          skipped.length
            ? '以下类型保留原来的打开方式，可用“简阅：打开库内文件”手动查看。\n' + skipped.join('、')
            : '已注册全部预设类型。其他文本可用“简阅：打开库内文件”。',
          9000,
        );
      },
    });
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (file instanceof TFile && canChoose(file.path)) {
          menu.addItem((item) =>
            item
              .setTitle('用简阅打开')
              .setIcon('book-open')
              .onClick(() => {
                void this.openChosen(file);
              }),
          );
        }
      }),
    );
    if (skipped.length)
      new Notice(
        '简阅保留了已有的打开方式（' +
          skipped.slice(0, 5).join('、') +
          (skipped.length > 5 ? ' 等' : '') +
          '）。可用命令“打开库内文件”。',
        6500,
      );
  }
  async openChosen(file: TFile) {
    try {
      check(canChoose(file.path), '请用原生视图打开此文件');
      const leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW, active: true, state: { file: file.path } });
      await this.app.workspace.revealLeaf(leaf);
    } catch (e) {
      new Notice('简阅打开失败。' + reason(e));
    }
  }
  onunload() {
    this.app.workspace.detachLeavesOfType(VIEW);
    this.owned.clear();
    this.drafts.clear();
  }
}

class Reader extends FileView {
  private controller = new AbortController();
  private page = new AbortController();
  private snap?: Pick<Snapshot, 'file' | 'path'>;
  private segment?: AbortController;
  private stream?: LocalBytes;
  private actionBar!: HTMLElement;
  private heading!: HTMLElement;
  private message!: HTMLElement;
  private main!: HTMLElement;
  private foot!: HTMLElement;
  private draft?: Draft;
  private stale = false;
  private saving = false;
  private editing = false;
  constructor(
    leaf: WorkspaceLeaf,
    private plugin: Folio,
  ) {
    super(leaf);
  }
  getViewType() {
    return VIEW;
  }
  getIcon() {
    return 'book-open';
  }
  canAcceptExtension(extension: string) {
    return this.plugin.owned.has(extension.toLowerCase());
  }
  onload() {
    super.onload();
    this.registerEvent(
      this.app.vault.on('modify', (f) => {
        if (this.snap?.file === f && !this.saving) this.markStale();
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        if (this.snap?.file === f || this.snap?.path === old) this.markStale();
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        if (this.snap?.file === f) this.markStale();
      }),
    );
  }
  private markStale() {
    this.stale = true;
    this.stopReading();
    this.status(
      '文件已在外部更改、移动或删除。' +
        (this.editing ? '请先复制草稿，再取消编辑并重新读取。' : '请重新读取。'),
      true,
    );
  }
  private stopReading() {
    this.segment?.abort();
    this.segment = undefined;
    this.stream?.close();
    this.stream = undefined;
  }
  private clearView() {
    this.stopReading();
    this.page.abort();
    this.controller.abort();
    if (this.draft && this.plugin.drafts.has(this.draft))
      new Notice('草稿仅暂存于内存，可用“简阅：查看未保存草稿”复制。重启后清空。', 7000);
    this.snap = undefined;
    this.draft = undefined;
    this.editing = false;
    this.saving = false;
    this.stale = false;
    this.contentEl.replaceChildren();
  }
  async onUnloadFile(_f: TFile) {
    this.clearView();
  }
  protected async onClose() {
    this.clearView();
    await super.onClose();
  }
  async onLoadFile(file: TFile) {
    this.clearView();
    this.controller = new AbortController();
    const { signal } = this.controller;
    const host = node(this.contentEl, 'div', 'qf-root');
    const header = node(host, 'header', 'qf-header');
    this.heading = node(header, 'div', 'qf-heading');
    this.actionBar = node(header, 'div', 'qf-actions');
    this.message = node(host, 'div', 'qf-status');
    this.message.setAttribute('role', 'status');
    this.message.setAttribute('aria-live', 'polite');
    this.main = node(host, 'div', 'qf-main');
    this.foot = node(host, 'div', 'qf-foot');
    this.heading.textContent = '读取中…';
    try {
      const info = await fileStamp(this.app.vault, file);
      if (signal.aborted) return;
      const format = kind(info.path);
      if ((format === 'text' || format === 'html') && info.size > LIMIT.pageAfter) {
        this.snap = info;
        await this.openPages(info);
        return;
      }
      loadGuard(info.path, info.size);
      const s = await capture(this.app.vault, file);
      if (signal.aborted) return;
      this.snap = s;
      switch (kind(s.path)) {
        case 'archive': {
          this.heading.textContent = '正在读取目录…';
          const a = await openArchive(s.path, s.bytes, signal);
          if (!signal.aborted) this.archive(s, a);
          break;
        }
        case 'docx':
          this.office(s, new Office(s.bytes));
          break;
        default:
          this.plain(s, readText(s.bytes));
      }
    } catch (e) {
      if (signal.aborted) return;
      this.frame('无法打开', '原文件未改动');
      this.status(reason(e), true);
      node(this.main, 'p', 'qf-empty', '可以关闭此页，或重新选择其他文件。');
      button(this.actionBar, '选择文件', () => new Picker(this.plugin).open());
      button(this.actionBar, '关闭', () => this.leaf.detach());
    }
  }
  private frame(title: string, info: string) {
    this.page.abort();
    this.page = new AbortController();
    this.editing = false;
    this.heading.replaceChildren();
    node(this.heading, 'strong', '', title);
    node(this.heading, 'span', '', info);
    this.actionBar.replaceChildren();
    this.main.replaceChildren();
    this.main.className = 'qf-main';
    this.main.scrollTop = 0;
    this.foot.replaceChildren();
    this.status('');
    if (this.stale) this.markStale();
  }
  private status(s: string, alert = false) {
    this.message.textContent = s;
    this.message.classList.toggle('qf-alert', alert);
  }
  private refresh() {
    button(
      this.actionBar,
      '重新读取',
      () => {
        if (this.file) void this.onLoadFile(this.file);
      },
      false,
      'rotate-cw',
    );
  }
  private picking(info: FileStamp) {
    if (this.actionBar.querySelector('[data-local-file]')) return;
    const input = node(this.actionBar, 'input');
    input.type = 'file';
    input.hidden = true;
    input.setAttribute('aria-label', '选择同名、同大小的本地文本');
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file || this.stale || this.controller.signal.aborted || this.snap !== info) return;
      if (file.name !== base(info.path) || file.size !== info.size) {
        this.status('名称或大小不一致，请重新选取同一份本地文件。', true);
        return;
      }
      void this.openPages(info, file);
    });
    const choose = button(
      this.actionBar,
      '选择本地原文件',
      () => {
        if (!this.stale) input.click();
      },
      true,
    );
    choose.dataset.localFile = '1';
  }
  private async openPages(info: FileStamp, picked?: File, forceGB = false) {
    if (this.stale || this.controller.signal.aborted || this.snap !== info) return;
    this.stopReading();
    const job = (this.segment = new AbortController()),
      signal = job.signal;
    this.frame('准备分段阅读', size(info.size) + ' · 只读');
    this.refresh();
    button(this.actionBar, '关闭', () => this.leaf.detach());
    this.status('正在读取第一页…');
    const html = kind(info.path) === 'html';
    const vault = this.app.vault;
    try {
      let source: LocalBytes;
      if (picked) source = pickedFile(picked, info.path, info.size);
      else {
        const { origin, protocol } = this.contentEl.ownerDocument.location;
        try {
          source = localResource(vault.getResourcePath(info.file), info.path, info.size, {
            origin,
            protocol,
            isAndroidApp: Platform.isAndroidApp,
            isDesktopApp: Platform.isDesktopApp,
          });
        } catch {
          throw new TransportError();
        }
      }
      this.stream = source;
      const book = new TextPages(source, forceGB);
      const verify = async () => {
        try {
          await verifyStamp(vault, info);
        } catch (e) {
          if (!signal.aborted) this.markStale();
          throw e;
        }
        check(!signal.aborted, '操作已取消。');
      };
      const read = async (index: number) => {
        await verify();
        const part = await book.get(index, signal);
        await verify();
        return part;
      };
      const first = await read(0);
      if (signal.aborted) return;
      const encoding = book.encoding!;
      const label = [size(info.size), encoding, source.transport].join(' · ');
      const goSource = () => {
        if (signal.aborted) return;
        this.frame(html ? 'HTML 源码 · 分段只读' : '文本 · 分段阅读', label);
        const pageSignal = this.page.signal;
        let visible = first,
          locking = false;
        const mayEdit = !picked && !html && info.size <= LIMIT.textEdit && encoding !== 'GB18030?';
        const note = () => {
          if (picked) return '系统所选文件的只读快照。仅核对名称与大小，无法确认路径。';
          if (html) return '完整源码可逐页读到末尾。超过 1 MiB，已停用完整排版与编辑。';
          if (encoding === 'GB18030?') return 'GB18030 试读，编码未确认。按顺序定位，远距离跳页可能较慢。';
          return (
            (source.transport === '本地顺序流' ? '远距离跳页可能较慢，可选择本地原文件。' : '') +
            (mayEdit
              ? '每次显示一页。编辑前会重新读取并校验全文。'
              : '可逐页读到末尾。超过 2 MiB，仅供阅读。编辑请先另做较小副本。')
          );
        };
        const allow = () => !signal.aborted && !this.stale && !locking;
        const busy = pager(this.foot, this.main, {
          path: info.path,
          total: book.total,
          first,
          signal: pageSignal,
          allowed: allow,
          move: read,
          progress: (s) => this.status(s),
          done: (part) => {
            visible = part;
            this.status(note() + (part.index === book.total - 1 ? ' 已到末页。' : ''));
          },
          error: (e) => {
            if (!allow()) return;
            this.status(reason(e) + ' 当前仍显示第 ' + (visible.index + 1) + ' 页。', true);
            if (e instanceof TransportError) this.picking(info);
            else if (
              encoding === 'UTF-8' &&
              !this.actionBar.querySelector('[data-legacy]') &&
              /编码/.test(reason(e))
            ) {
              const gb = button(this.actionBar, '按 GB18030 试读', () =>
                this.openPages(info, picked, true),
              );
              gb.dataset.legacy = '1';
            }
          },
        });
        if (mayEdit)
          button(
            this.actionBar,
            '编辑',
            async () => {
              if (!allow() || busy() || pageSignal.aborted) return;
              locking = true;
              this.status('正在重新读取全文，核对编码和文件版本…');
              try {
                await verify();
                const s = await capture(vault, info.file);
                await verify();
                if (pageSignal.aborted) return;
                check(
                  s.path === info.path && s.mtime === info.mtime && s.bytes.length === info.size,
                  '文件已在外部更改，请重新读取。',
                );
                const full = readText(s.bytes);
                check(
                  !full.readOnly && full.encoding === encoding,
                  full.readOnly ?? '文件编码发生了变化，请重新读取。',
                );
                for (const page of [first, visible]) {
                  check(
                    strict(
                      s.bytes.subarray(page.start, page.end),
                      encoding === 'UTF-8 BOM' ? 'utf-8' : encoding,
                    ) === page.text,
                    '预览内容与磁盘不一致，请重新读取。',
                  );
                }
                this.edit(s, full.editor, () => this.plain(s, full), full);
                if (this.editing) {
                  this.stopReading();
                  this.snap = s;
                }
              } catch (e) {
                if (!signal.aborted && !pageSignal.aborted) this.status('未进入编辑。' + reason(e), true);
              } finally {
                locking = false;
              }
            },
            true,
            'pencil',
          );
        if (html)
          button(this.actionBar, '预览开头', () => {
            if (allow() && !busy()) snippet();
          });
        if (html && !picked) this.browser(info);
        if (source.transport === '本地顺序流') this.picking(info);
        this.refresh();
        button(this.actionBar, '关闭', () => this.leaf.detach());
      };
      const snippet = () => {
        if (signal.aborted) return;
        this.frame('HTML · 开头预览', label);
        button(this.actionBar, '查看完整源码', goSource, true);
        if (!picked) this.browser(info);
        this.refresh();
        button(this.actionBar, '关闭', () => this.leaf.detach());
        this.status(
          '大于 1 MiB，只排版文件开头约 64 KB，正文可能不完整。完整源码可分页阅读，不可编辑。' +
            (picked ? ' 当前为系统选取的只读快照。' : ''),
        );
        const article = node(this.main, 'article', 'qf-article');
        try {
          void renderArticle(
            article,
            first.text,
            info.path,
            vault.configDir,
            (p, max) =>
              picked ? Promise.reject(new Error('无法确认所选文件的相对路径')) : readImage(vault, p, max),
            this.page.signal,
            (count, show) => this.articlePages(count, show),
          );
          if (!article.textContent?.trim() && !article.querySelector('img'))
            node(article, 'p', 'qf-empty', '文件开头没有可显示的正文，请点“查看完整源码”。');
        } catch {
          node(article, 'p', 'qf-empty', '开头结构过于复杂，请点“查看完整源码”。');
        }
      };
      if (html) snippet();
      else goSource();
    } catch (e) {
      if (signal.aborted) return;
      this.stream?.close();
      this.stream = undefined;
      if (e instanceof TransportError && !picked) {
        let message = e.message;
        // Small editable texts can still use the existing checked whole-file
        // path if a WebView has no local resource reader.
        if (!html && info.size <= LIMIT.textEdit) {
          try {
            const s = await capture(vault, info.file);
            if (signal.aborted) return;
            const t = readText(s.bytes);
            this.snap = s;
            this.plain(s, t);
            return;
          } catch (failure) {
            if (signal.aborted) return;
            message += ' 整体读取未通过检查。' + reason(failure);
          }
        }
        this.frame('选择文件后分段阅读', size(info.size) + ' · 只读');
        this.status(message);
        node(
          this.main,
          'p',
          'qf-summary',
          '请在系统文件选择器中选取本地的“' +
            base(info.path) +
            '”。插件只核对名称和大小，无法确认完整路径。仅按页读取所选版本，绝不会写回。',
        );
        this.picking(info);
      } else {
        this.frame('无法打开', '未改动原文件');
        this.status(reason(e), true);
        if (picked) this.picking(info);
      }
      this.refresh();
      button(this.actionBar, '关闭', () => this.leaf.detach());
    }
  }
  private browser(file: Snapshot | FileStamp) {
    const signal = this.page.signal;
    button(this.actionBar, '在浏览器中打开原始 HTML', () => {
      if (this.stale) {
        this.markStale();
        return;
      }
      if (!signal.aborted && this.snap === file)
        new BrowserPrompt(this.app, file, signal, () => this.snap === file && !this.stale).open();
    });
  }
  private source(path: string, text: string) {
    const pre = node(this.main, 'pre', 'qf-raw');
    if (!text) {
      pre.textContent = '（空文件）';
      return;
    }
    const length = 64000;
    if (text.length <= length) {
      paintCode(pre, path, text);
      return;
    }
    const starts = [0];
    while (starts[starts.length - 1] + length < text.length) {
      let end = starts[starts.length - 1] + length;
      if (/[\udc00-\udfff]/.test(text[end]) || (text[end - 1] === '\r' && text[end] === '\n')) ++end;
      starts.push(end);
    }
    let page = 0;
    const prev = button(this.foot, '上一页', () => show(page - 1));
    const label = node(this.foot, 'span', 'qf-meta');
    const next = button(this.foot, '下一页', () => show(page + 1));
    const show = (n: number) => {
      page = n;
      paintCode(pre, path, text.slice(starts[n], starts[n + 1] ?? text.length), n > 0);
      label.textContent = n + 1 + ' / ' + starts.length;
      prev.disabled = !page;
      next.disabled = page === starts.length - 1;
      this.main.scrollTop = 0;
    };
    show(0);
  }
  private articlePages(count: number, show: (page: number) => void) {
    this.foot.replaceChildren();
    let index = 0;
    const prev = button(this.foot, '上一页', () => move(index - 1));
    const label = node(this.foot, 'span', 'qf-meta');
    const next = button(this.foot, '下一页', () => move(index + 1));
    const move = (n: number) => {
      if (n < 0 || n >= count) return;
      index = n;
      show(n);
      this.main.scrollTop = 0;
      prev.disabled = n === 0;
      next.disabled = n === count - 1;
      label.textContent = '离线排版 · ' + (n + 1) + ' / ' + count;
    };
    move(0);
  }
  private plain(s: Snapshot, t: Plain, source = false) {
    const html = kind(s.path) === 'html';
    const type = html
      ? source
        ? 'HTML 源码'
        : 'HTML 静态预览'
      : textExtensions.includes(ext(s.path))
        ? ext(s.path).toUpperCase()
        : '按文本打开';
    this.frame(type, [t.encoding, t.eol, size(s.bytes.length), '只读预览'].join(' · '));
    if (!t.readOnly)
      button(
        this.actionBar,
        html ? '编辑源码' : '编辑',
        () => this.edit(s, t.editor, () => this.plain(s, t, source), t),
        true,
        'pencil',
      );
    if (html) {
      button(this.actionBar, source ? '预览文章' : '查看源码', () => this.plain(s, t, !source));
      this.browser(s);
    }
    this.refresh();
    if (t.readOnly) this.status(t.readOnly, true);
    else if (!this.stale && ['sha256', 'sha256sum'].includes(ext(s.path)))
      this.status('校验清单 · 仅显示文本，不执行校验。');
    if (html && !source) {
      const article = node(this.main, 'article', 'qf-article');
      node(this.foot, 'span', 'qf-meta', '离线预览 · 脚本、外链及原网页样式已停用');
      try {
        void renderArticle(
          article,
          t.raw,
          s.path,
          this.app.vault.configDir,
          (p, max) => readImage(this.app.vault, p, max),
          this.page.signal,
          (count, show) => this.articlePages(count, show),
        );
        if (!article.textContent?.trim() && !article.querySelector('img'))
          node(article, 'p', 'qf-empty', '没有可显示的正文，可切换到源码。');
      } catch (e) {
        this.status(reason(e), true);
      }
    } else this.source(s.path, t.raw);
  }
  private office(s: Snapshot, doc: Office, choosing = false) {
    this.frame('DOCX 正文', doc.rows.length + ' 段 · ' + (choosing ? '选择可编辑段落' : '只读预览'));
    if (doc.patches.size)
      button(
        this.actionBar,
        choosing ? '返回预览' : '编辑段落',
        () => this.office(s, doc, !choosing),
        !choosing,
        choosing ? 'arrow-left' : 'pencil',
      );
    this.refresh();
    const article = node(this.main, 'article', 'qf-article qf-docx');
    if (doc.lock) this.status(doc.lock, true);
    else if (!doc.patches.size) this.status('未找到可安全修改的简单正文段落。');
    else if (choosing) this.status('选择一段修改，每次仅另存一个新 DOCX。灰色段落只读。');
    doc.rows.forEach((r, i) => {
      const row = node(
        article,
        'div',
        'qf-row qf-' + r.style + (choosing && !r.writable ? ' qf-locked' : ''),
      );
      node(row, r.style === 'heading' ? 'h2' : 'p', '', r.text || '\u00a0');
      if (choosing && r.writable) {
        const b = button(row, '修改此段', () =>
          this.edit(
            s,
            r.text,
            () => this.office(s, doc),
            undefined,
            (v) => doc.copy(i, v),
            i + 1,
          ),
        );
        b.setAttribute('aria-label', '修改第 ' + (i + 1) + ' 段');
      }
    });
    if (!doc.rows.length) node(article, 'p', 'qf-empty', '没有能显示的正文。');
    node(this.foot, 'span', 'qf-meta', '仅显示正文与表格文字 · 排版、页眉、批注及复杂对象可能省略');
  }
  private edit(
    s: Snapshot,
    original: string,
    back: Job,
    plain?: Plain,
    buildDoc?: (s: string) => Uint8Array,
    index?: number,
  ) {
    if (this.stale) {
      this.markStale();
      return;
    }
    if (this.plugin.drafts.size >= 6) {
      this.status('已暂存 6 份草稿，请先在“查看未保存草稿”中复制并清理。', true);
      return;
    }
    this.frame(
      plain ? (kind(s.path) === 'html' ? '编辑源码' : '编辑文本') : '修改第 ' + index + ' 段',
      plain ? plain.encoding + ' · ' + plain.eol : 'DOCX · 仅生成副本',
    );
    this.editing = true;
    const d = (this.draft = { path: s.path, value: original });
    const signal = this.controller.signal;
    const copyOnly = !plain || plain.copyOnly;
    const save = async (copy: boolean) => {
      if (this.saving || signal.aborted) return;
      if (this.stale) {
        this.markStale();
        return;
      }
      this.saving = true;
      for (const b of this.actionBar.querySelectorAll('button')) b.disabled = true;
      editor.readOnly = true;
      filename.disabled = true;
      this.status('正在校验并保存…');
      const value = editor.value;
      try {
        check(value !== original, '文字没有变化。');
        let note: string, next: Snapshot | undefined;
        if (copy) {
          check(!/[/\\]/.test(filename.value), '请输入文件名，不含目录。');
          const path = join(parent(s.path), filename.value);
          const bytes = plain ? editedText(plain, value, bufferLimit(s.path)) : buildDoc!(value);
          await saveCopy(this.app.vault, s, path, bytes, signal);
          note = '已另存 ' + path + '。原件未修改。';
        } else {
          const result = await saveOriginal(this.app.vault, s, plain!, value, signal);
          next = result.updated;
          note = '已保存，备份位于 ' + result.backup;
        }
        this.plugin.drafts.delete(d);
        if (signal.aborted) {
          new Notice(note);
          return;
        }
        this.draft = undefined;
        if (next) {
          this.snap = next;
          this.plain(next, readText(next.bytes));
        } else back();
        this.status(note);
      } catch (e) {
        if (!signal.aborted) this.status(reason(e), true);
        else new Notice(reason(e));
      } finally {
        if (!signal.aborted) {
          this.saving = false;
          editor.readOnly = false;
          filename.disabled = false;
          for (const b of this.actionBar.querySelectorAll('button')) b.disabled = false;
        }
      }
    };
    if (!copyOnly) button(this.actionBar, '保存并备份', () => save(false), true, 'save');
    button(this.actionBar, plain ? '另存副本' : '另存 DOCX 副本', () => save(true), copyOnly, 'copy');
    const cancel = button(this.actionBar, '取消', () => {
      if (editor.value === original) {
        this.draft = undefined;
        back();
        return;
      }
      const confirm = node(this.actionBar, 'div', 'qf-actions');
      cancel.disabled = true;
      button(confirm, '放弃修改', () => {
        this.plugin.drafts.delete(d);
        this.draft = undefined;
        back();
      });
      button(confirm, '继续编辑', () => {
        confirm.remove();
        cancel.disabled = false;
        editor.focus();
      });
    });
    this.main.classList.add('qf-edit');
    if (!plain) {
      const context = node(this.main, 'details', 'qf-original');
      node(context, 'summary', '', '查看原段落');
      node(context, 'p', '', original);
    }
    const editor = node(this.main, 'textarea', 'qf-editor');
    editor.spellcheck = false;
    editor.setAttribute('autocapitalize', 'off');
    editor.setAttribute('autocorrect', 'off');
    editor.setAttribute('aria-label', plain ? '文本或源码' : 'DOCX 段落');
    if (original.length > liveLimit) editor.wrap = 'off';
    editor.value = original;
    if (plain && language(s.path)) {
      editor.setSelectionRange(0, 0);
      decorateEditor(editor, s.path, this.actionBar, this.page.signal);
    }
    editor.addEventListener('input', () => {
      d.value = editor.value;
      if (d.value === original) this.plugin.drafts.delete(d);
      else this.plugin.drafts.add(d);
      if (this.stale) this.markStale();
    });
    editor.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && !ev.isComposing) {
        ev.preventDefault();
        ev.stopPropagation();
        void save(copyOnly);
      }
    });
    const filename = field(this.foot, '副本名称', base(copyPath(s)));
    this.status(
      copyOnly
        ? '仅另存同格式副本。草稿在重启后清空。'
        : '保存会在原目录保留 .bak 安全副本。草稿在重启后清空。',
    );
    editor.focus();
  }
  private archive(s: Snapshot, a: Archive) {
    const total = a.list.reduce((n, e) => n + e.size, 0);
    this.frame(a.label + ' 目录', a.list.length + ' 项 · 展开后 ' + size(total));
    const chosen = new Set<string>(),
      boxes = new Map<string, HTMLInputElement>();
    const signal = this.controller.signal;
    let active: AbortController | undefined;
    const extractNow = async () => {
      if (active || this.stale) {
        if (this.stale) this.markStale();
        return;
      }
      const operation = (active = new AbortController());
      const stop = () => operation.abort();
      signal.addEventListener('abort', stop, { once: true });
      const controls = [...this.actionBar.querySelectorAll('button'), ...boxes.values(), dest, go];
      controls.forEach((b) => (b.disabled = true));
      const cancel = button(this.actionBar, '停止', () => {
        stop();
        cancel.disabled = true;
      });
      try {
        const result = await extract(this.app.vault, s, a, {
          chosen,
          dest: dest.value,
          signal: operation.signal,
          progress: (m) => {
            if (!signal.aborted) this.status(m);
          },
        });
        const message =
          '已解压到 ' + result.dest + '，共 ' + result.count + ' 个文件、' + result.folders + ' 个子目录。';
        if (signal.aborted) new Notice(message);
        else {
          select(false);
          this.status(message);
        }
      } catch (e) {
        if (signal.aborted) new Notice(reason(e), 8000);
        else this.status(reason(e), true);
      } finally {
        signal.removeEventListener('abort', stop);
        active = undefined;
        cancel.remove();
        controls.forEach((b) => (b.disabled = false));
        summary();
      }
    };
    const summary = () => {
      const bytes = a.list.reduce((n, e) => n + (chosen.has(e.path) ? e.size : 0), 0);
      count.textContent = '已选 ' + chosen.size + ' 项 · ' + size(bytes);
      go.disabled = !chosen.size || !!active;
    };
    const select = (yes: boolean) => {
      for (const [path, box] of boxes) {
        box.checked = yes;
        box.indeterminate = false;
        if (yes) chosen.add(path);
        else chosen.delete(path);
      }
      summary();
    };
    button(this.actionBar, '全选', () => select(true));
    button(this.actionBar, '清空选择', () => select(false));
    this.refresh();
    if (a.hint) this.status(a.hint);
    if (!a.list.length) node(this.main, 'p', 'qf-empty', '压缩包中没有条目。');
    const items = node(this.main, 'div', 'qf-items');
    const sorted = [...a.list].sort((x, y) => x.path.localeCompare(y.path));
    for (const entry of sorted) {
      const line = node(items, 'label', 'qf-item');
      const tick = node(line, 'input');
      tick.type = 'checkbox';
      tick.setAttribute('aria-label', entry.path);
      boxes.set(entry.path, tick);
      setIcon(node(line, 'span', 'qf-icon'), entry.directory ? 'folder' : 'file');
      node(line, 'span', 'qf-path', entry.path + (entry.directory ? '/' : ''));
      node(line, 'span', 'qf-meta', entry.directory ? '文件夹' : size(entry.size));
      tick.addEventListener('change', () => {
        const yes = tick.checked;
        for (const [path, box] of boxes)
          if (path === entry.path || (entry.directory && path.startsWith(entry.path + '/'))) {
            box.checked = yes;
            box.indeterminate = false;
            if (yes) chosen.add(path);
            else chosen.delete(path);
          }
        for (const e of sorted)
          if (e.directory && entry.path.startsWith(e.path + '/')) {
            const sub = sorted.filter((x) => x.path.startsWith(e.path + '/') && !x.directory);
            if (!sub.length) continue;
            const hits = sub.filter((x) => chosen.has(x.path)).length;
            const box = boxes.get(e.path)!;
            box.indeterminate = hits > 0 && hits < sub.length;
            box.checked = hits === sub.length;
            if (box.checked) chosen.add(e.path);
            else chosen.delete(e.path);
          }
        summary();
      });
    }
    const dest = field(this.foot, '新建目录', join(parent(s.path), stemFor(s.path)));
    dest.setAttribute('placeholder', '库内路径，上级目录须存在');
    const count = node(this.foot, 'span', 'qf-meta');
    const go = button(this.foot, '解压所选', extractNow, true, 'folder-output');
    summary();
  }
}
