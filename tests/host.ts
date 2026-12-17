// Small test double for public APIs used by the bundle. Not an Obsidian client.
// All files belong to a synthetic fixture set supplied by the test.
export interface Disk {
  read(path: string): Uint8Array;
  create(path: string, bytes: Uint8Array): void;
  write(path: string, bytes: Uint8Array): void;
  mkdir(path: string): void;
  remove(path: string): void;
  rename(path: string, to: string): void;
}
const enc = new TextEncoder();
function fail(message: string): never {
  throw new Error(message);
}
class Events {
  handlers = new Map<string, Set<Function>>();
  on(name: string, callback: Function) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set());
    this.handlers.get(name)!.add(callback);
    return { off: () => this.handlers.get(name)?.delete(callback) };
  }
  emit(name: string, ...args: any[]) {
    this.handlers.get(name)?.forEach((callback) => callback(...args));
  }
}
export function host(
  doc: Document,
  initial: Record<string, Uint8Array>,
  disk?: Disk,
  reserved = ['txt', 'md', 'pdf', 'png'],
) {
  const notices: string[] = [];
  const writes: string[] = [];
  const reads: string[] = [];
  const paths = new Map<string, TFile | TFolder>();
  const contents = new Map<string, Uint8Array>();
  const registry = new Map<string, string>(reserved.map((x) => [x, 'existing-' + x]));
  const views = new Map<string, any>();
  const commands = new Map<string, () => void>();
  const hooks: { [key: string]: Function } = {};
  let clock = 1;
  class TFile {
    type = 'file';
    stat: { mtime: number; size: number };
    constructor(
      public path: string,
      size: number,
    ) {
      this.stat = { mtime: clock++, size };
    }
    get name() {
      return this.path.split('/').pop()!;
    }
    get extension() {
      return this.name.includes('.') ? this.name.split('.').pop()! : '';
    }
  }
  class TFolder {
    type = 'folder';
    constructor(public path: string) {}
    get children() {
      return [...paths.values()].filter(
        (item) => (item.path.split('/').slice(0, -1).join('/') || '/') === this.path,
      );
    }
  }
  const root = new TFolder('/');
  function get(path: string) {
    const current = paths.get(path);
    if (!(current instanceof TFile)) fail('missing file');
    return current;
  }
  function read(path: string) {
    return disk ? disk.read(path) : (contents.get(path)?.slice() ?? fail('missing data'));
  }
  function mkdir(path: string) {
    if (paths.has(path)) fail('folder collision');
    disk?.mkdir(path);
    const dir = new TFolder(path);
    paths.set(path, dir);
    return dir;
  }
  function create(path: string, bytes: Uint8Array) {
    if (paths.has(path)) fail('file collision');
    if (disk) disk.create(path, bytes);
    else contents.set(path, bytes.slice());
    const f = new TFile(path, bytes.length);
    paths.set(path, f);
    return f;
  }
  function update(path: string, bytes: Uint8Array) {
    if (disk) disk.write(path, bytes);
    else contents.set(path, bytes.slice());
    const f = get(path);
    f.stat = { mtime: clock++, size: bytes.length };
    return f;
  }
  for (const [name, bytes] of Object.entries(initial)) {
    const dirs = name.split('/');
    dirs.pop();
    for (let i = 1; i <= dirs.length; ++i) {
      const d = dirs.slice(0, i).join('/');
      if (!paths.has(d)) mkdir(d);
    }
    create(name, bytes);
  }
  const vault = Object.assign(new Events(), {
    configDir: '.obsidian',
    adapter: {
      async stat(p: string) {
        const f = paths.get(p);
        return f instanceof TFile ? { ...f.stat, type: 'file' } : f ? { type: 'folder' } : null;
      },
      async exists(p: string) {
        return paths.has(p);
      },
      async list(dir: string) {
        const files: string[] = [],
          folders: string[] = [];
        for (const [name, e] of paths)
          if ((name.split('/').slice(0, -1).join('/') || '/') === dir)
            (e instanceof TFile ? files : folders).push(name);
        return { files, folders };
      },
    },
    getFileByPath: (p: string) => (paths.get(p) instanceof TFile ? (paths.get(p) as TFile) : null),
    getFolderByPath: (p: string) => (paths.get(p) instanceof TFolder ? (paths.get(p) as TFolder) : null),
    getAbstractFileByPath: (p: string) => paths.get(p) ?? null,
    getRoot: () => root,
    getResourcePath: (file: TFile) => hooks.resource?.(file) ?? '',
    getFiles: () => [...paths.values()].filter((f) => f instanceof TFile),
    async read(file: TFile) {
      return new TextDecoder('utf-8', { ignoreBOM: true }).decode(read(file.path));
    },
    async readBinary(file: TFile) {
      reads.push(file.path);
      return read(file.path).slice().buffer;
    },
    async createFolder(p: string) {
      const dir = mkdir(p);
      writes.push('mkdir ' + p);
      return dir;
    },
    async createBinary(p: string, b: ArrayBuffer) {
      hooks.beforeCreate?.(p);
      const f = create(p, new Uint8Array(b));
      writes.push('create ' + p);
      hooks.afterCreate?.(p);
      return f;
    },
    async process(file: TFile, cb: (s: string) => string) {
      hooks.beforeProcess?.(file.path);
      const next = cb(await this.read(file));
      const f = update(file.path, enc.encode(next));
      writes.push('process ' + file.path);
      this.emit('modify', f);
      return next;
    },
    async delete(file: TFile) {
      if (!file.path.includes('简阅-未完成-')) fail('unexpected deletion');
      disk?.remove(file.path);
      contents.delete(file.path);
      paths.delete(file.path);
      writes.push('delete ' + file.path);
      this.emit('delete', file);
    },
  });
  const surface = doc.querySelector('#surface') as HTMLElement;
  const workspace = Object.assign(new Events(), {
    leaves: new Set<any>(),
    getLeaf(_type: string) {
      const leaf = {
        view: null as any,
        container: doc.createElement('section'),
        async setViewState(state: any) {
          if (this.view) this.detach();
          const factory = views.get(state.type);
          if (!factory) fail('unknown view');
          this.container.className = 'workspace-leaf-content';
          this.container.dataset.type = state.type;
          surface.appendChild(this.container);
          workspace.leaves.add(this);
          this.view = factory(this);
          this.view.onload();
          this.view.file = get(state.state.file);
          await this.view.onLoadFile(this.view.file);
        },
        detach() {
          if (!this.view) return;
          void this.view.onUnloadFile(this.view.file);
          void this.view.onClose();
          this.view.unload();
          this.container.remove();
          this.view = null;
          workspace.leaves.delete(this);
        },
      };
      return leaf;
    },
    async revealLeaf() {},
    detachLeavesOfType(type: string) {
      for (const leaf of this.leaves) if (leaf.view.getViewType() === type) leaf.detach();
    },
  });
  const app = { vault, workspace };
  class Component {
    app = app;
    cleanups: Function[] = [];
    registerEvent(evt: any) {
      this.cleanups.push(evt.off);
    }
    onload() {}
    onunload() {}
    unload() {
      this.onunload();
      this.cleanups
        .splice(0)
        .reverse()
        .forEach((f) => f());
    }
  }
  class FileView extends Component {
    contentEl = doc.createElement('div');
    file: TFile | null = null;
    constructor(public leaf: any) {
      super();
      this.contentEl.className = 'view-content';
      leaf.container.appendChild(this.contentEl);
    }
    async onClose() {}
  }
  class Plugin extends Component {
    registerView(type: string, factory: any) {
      views.set(type, factory);
      this.cleanups.push(() => views.delete(type));
    }
    registerExtensions(exts: string[], view: string) {
      for (const s of exts) {
        if (registry.has(s)) fail('already registered');
        registry.set(s, view);
        this.cleanups.push(() => registry.delete(s));
      }
    }
    addCommand(cmd: any) {
      commands.set(cmd.id, cmd.callback);
      this.cleanups.push(() => commands.delete(cmd.id));
    }
  }
  class Notice {
    constructor(s: string) {
      notices.push(s);
    }
  }
  class Modal {
    contentEl = doc.createElement('div');
    constructor(public app: any) {}
    onOpen() {}
    onClose() {}
    open() {
      this.contentEl.classList.add('modal');
      doc.body.appendChild(this.contentEl);
      this.onOpen();
    }
    close() {
      this.onClose();
      this.contentEl.remove();
    }
  }
  let lastPicker: any;
  class FuzzySuggestModal extends Modal {
    setPlaceholder() {}
    onOpen() {
      lastPicker = this;
    }
  }
  function setIcon(el: HTMLElement, id: string) {
    el.setAttribute('aria-hidden', 'true');
    // Schematic icons for browser tests. The real plugin calls the host's setIcon.
    const paths: Record<string, string> = {
      pencil: 'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',
      folder: 'M3 5h7l2 3h9v11H3z',
      file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
      'folder-output': 'M3 5h7l2 3h9v11H3z M12 10v6 M9 13l3 3 3-3',
      'rotate-cw': 'M20 10a8 8 0 10-1 7 M20 4v6h-6',
      copy: 'M8 8h12v13H8z M15 5V3H4v13h1',
      save: 'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
    };
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const outline = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    outline.setAttribute('d', paths[id] ?? '');
    svg.appendChild(outline);
    el.appendChild(svg);
  }
  const Platform = { isAndroidApp: false, isDesktopApp: false };
  const api = { FileView, Plugin, Notice, TFile, TFolder, Modal, FuzzySuggestModal, setIcon, Platform };
  let plugin: any;
  function mount(PluginClass: any) {
    plugin = new PluginClass();
    plugin.onload();
    return plugin;
  }
  async function choose(path: string) {
    commands.get('open')!();
    if (!lastPicker.getItems().includes(get(path))) fail('not in picker');
    lastPicker.onChooseItem(get(path));
    lastPicker.close();
  }
  async function direct(path: string) {
    const file = get(path),
      type = registry.get(file.extension);
    if (!type || !views.has(type)) fail('existing or unknown handler');
    const leaf = workspace.getLeaf('tab');
    await leaf.setViewState({ type, state: { file: path } });
    return leaf;
  }
  function menu(path: string) {
    let open: Function | undefined;
    const line = {
      setTitle() {
        return this;
      },
      setIcon() {
        return this;
      },
      onClick(fn: Function) {
        open = fn;
        return this;
      },
    };
    workspace.emit('file-menu', { addItem: (fn: Function) => fn(line) }, get(path), 'file-explorer');
    return open;
  }
  return {
    api,
    mount,
    choose,
    direct,
    menu,
    vault,
    workspace,
    commands,
    registry,
    views,
    paths,
    read,
    writes,
    reads,
    notices,
    hooks,
    create,
    mkdir,
    unmount() {
      plugin.unload();
    },
    external(path: string, bytes: Uint8Array, emit = true) {
      const f = update(path, bytes);
      if (emit) vault.emit('modify', f);
    },
    rename(path: string, to: string) {
      if (paths.has(to)) fail('exists');
      const f = get(path);
      if (disk) disk.rename(path, to);
      else {
        contents.set(to, read(path));
        contents.delete(path);
      }
      paths.delete(path);
      f.path = to;
      paths.set(to, f);
      vault.emit('rename', f, path);
    },
  };
}
