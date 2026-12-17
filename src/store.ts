import type { TFile, TFolder, Vault } from 'obsidian';
import { abortIf, type Archive, verifyMaterial } from './archives';
import {
  asBuffer,
  base,
  check,
  equal,
  guardLength,
  bufferLimit,
  loadGuard,
  join,
  key,
  kind,
  LIMIT,
  parent,
  reason,
  safePath,
  splitFile,
  strict,
  utf8,
} from './safety';
import { editedText, type Plain } from './text';

export type Snapshot = { file: TFile; path: string; bytes: Uint8Array; mtime: number };
export type FileStamp = { file: TFile; path: string; size: number; mtime: number };
const conflict = '源文件已在外部更改、移动或删除。为避免覆盖，请先保留草稿，再重新打开。';
const busy = new WeakSet<Vault>();
async function exclusive<T>(vault: Vault, task: () => Promise<T>) {
  check(!busy.has(vault), '另一项写入尚未完成，请稍后再试。');
  busy.add(vault);
  try {
    return await task();
  } finally {
    busy.delete(vault);
  }
}

function checked(vault: Vault, path: string) {
  return safePath(path, { cfg: vault.configDir });
}
function identity(vault: Vault, file: TFile, path: string) {
  checked(vault, path);
  check(file.path === path && vault.getFileByPath(path) === file, conflict);
}
async function diskSize(vault: Vault, path: string, limit?: number) {
  const s = await vault.adapter.stat(path);
  check(s?.type === 'file', conflict);
  check(Number.isSafeInteger(s.size) && s.size >= 0, '无法确认文件大小，请检查本地文件权限并重新打开。');
  if (limit !== undefined) guardLength(s.size, limit);
  return s;
}
export async function fileStamp(vault: Vault, file: TFile): Promise<FileStamp> {
  const path = file.path;
  identity(vault, file, path);
  check(kind(path) !== 'unsupported', '此类型由原生视图处理或暂不支持，未改动文件。');
  const { size, mtime } = await diskSize(vault, path);
  identity(vault, file, path);
  return { size, mtime, path, file };
}
export async function verifyStamp(vault: Vault, stamp: FileStamp) {
  identity(vault, stamp.file, stamp.path);
  const now = await fileStamp(vault, stamp.file);
  check(now.path === stamp.path && now.size === stamp.size && now.mtime === stamp.mtime, conflict);
}
async function readFile(vault: Vault, file: TFile, limit: number) {
  const path = file.path;
  identity(vault, file, path);
  const s = await diskSize(vault, path, limit);
  identity(vault, file, path);
  const b = new Uint8Array(await vault.readBinary(file));
  const after = await diskSize(vault, path, limit);
  identity(vault, file, path);
  check(b.length === s.size && after.size === s.size && after.mtime === s.mtime, conflict);
  return { file, path, bytes: b, mtime: s.mtime };
}
export async function readImage(vault: Vault, path: string, limit: number) {
  const f = vault.getFileByPath(checked(vault, path));
  check(f, '未找到图片');
  return (await readFile(vault, f, limit)).bytes;
}
export async function capture(vault: Vault, file: TFile): Promise<Snapshot> {
  check(kind(file.path) !== 'unsupported', '此类型由原生视图处理或暂不支持，未改动文件。');
  return readFile(vault, file, bufferLimit(file.path));
}
export async function unchanged(vault: Vault, snap: Snapshot) {
  identity(vault, snap.file, snap.path);
  const again = await capture(vault, snap.file);
  check(again.path === snap.path && again.mtime === snap.mtime && equal(again.bytes, snap.bytes), conflict);
}

function folder(vault: Vault, path: string): TFolder {
  const d = path ? vault.getFolderByPath(checked(vault, path)) : vault.getRoot();
  check(d && (!path || d.path === path), '上级目录不存在，请先在库内建立。');
  return d;
}
async function unused(vault: Vault, path: string, scan = true) {
  checked(vault, path);
  const dir = parent(path),
    where = folder(vault, dir);
  const occupied = '路径已存在或大小写冲突，请换一个新名称。';
  check(!vault.getAbstractFileByPath(path) && !(await vault.adapter.exists(path)), occupied);
  const k = key(base(path));
  // A sync client can add a case or Unicode alias even inside a directory we just created.
  check(!where.children.some((f) => key(base(f.path)) === k), occupied);
  if (scan) {
    const files = await vault.adapter.list(dir || '/');
    check(!files.files.concat(files.folders).some((p) => key(base(p)) === k), occupied);
  }
  check(folder(vault, dir) === where && !vault.getAbstractFileByPath(path), occupied);
}
async function createChecked(vault: Vault, path: string, data: Uint8Array, scan = true) {
  await unused(vault, path, scan);
  const file = await vault.createBinary(path, asBuffer(data));
  identity(vault, file, path);
  check(
    equal((await readFile(vault, file, data.length)).bytes, data),
    '文件写入后校验失败，请核对 ' + path,
  );
  return file;
}
function stamp() {
  const date = new Date().toISOString().replace(/\D/g, '').slice(0, 17);
  return date + '-' + Math.random().toString(36).slice(2, 7);
}
export function copyPath(snap: Snapshot) {
  const { stem, suffix } = splitFile(snap.path);
  return join(parent(snap.path), stem + ' - 副本' + suffix);
}
export function saveCopy(
  vault: Vault,
  snap: Snapshot,
  path: string,
  data: Uint8Array,
  signal?: AbortSignal,
) {
  return exclusive(vault, async () => {
    const suffix = splitFile(snap.path).suffix;
    check(
      parent(path) === parent(snap.path) &&
        splitFile(path).suffix === suffix &&
        kind(path) === kind(snap.path),
      '副本需保留原目录及原扩展名。',
    );
    loadGuard(snap.path, snap.bytes.length);
    loadGuard(path, data.length);
    await unused(vault, path);
    await unchanged(vault, snap);
    abortIf(signal);
    try {
      return await createChecked(vault, path, data);
    } catch (e) {
      throw new Error('副本未确认写入成功，请检查 ' + path + '。' + reason(e));
    }
  });
}
export function saveOriginal(
  vault: Vault,
  snap: Snapshot,
  plain: Plain,
  value: string,
  signal?: AbortSignal,
) {
  return exclusive(vault, async () => {
    check(
      !plain.copyOnly && !plain.readOnly && ['text', 'html'].includes(kind(snap.path)),
      '此格式只可另存或预览。',
    );
    loadGuard(snap.path, snap.bytes.length);
    const next = editedText(plain, value, bufferLimit(snap.path));
    check(!equal(next, snap.bytes), '文字没有变化。');
    const before = strict(snap.bytes),
      after = strict(next);
    await unchanged(vault, snap);
    check((await vault.read(snap.file)) === before, '当前平台读取时改变了编码或换行，请另存副本。');
    const backup = snap.path + '.简阅备份-' + stamp() + '.bak';
    abortIf(signal);
    await createChecked(vault, backup, snap.bytes);
    try {
      await unchanged(vault, snap);
      abortIf(signal);
      await vault.process(snap.file, (current) => {
        abortIf(signal);
        identity(vault, snap.file, snap.path);
        check(current === before, conflict);
        return after;
      });
      const updated = await capture(vault, snap.file);
      check(
        updated.path === snap.path && equal(updated.bytes, next),
        '保存后读取不一致，请检查原件和备份。',
      );
      return { backup, updated };
    } catch (e) {
      throw new Error(reason(e) + ' 安全副本位于 ' + backup);
    }
  });
}

export type ExtractOptions = {
  dest: string;
  chosen: Set<string>;
  signal?: AbortSignal;
  progress?: (message: string) => void;
};
export function extract(vault: Vault, snap: Snapshot, archive: Archive, options: ExtractOptions) {
  const { dest, signal, progress } = options,
    chosen = new Set(options.chosen);
  return exclusive(vault, async () => {
    check(kind(snap.path) === 'archive' && !!chosen.size, '请先选择至少一项。');
    const dirs = new Set<string>();
    const targetOf = (path: string) => checked(vault, join(dest, safePath(path)));
    for (const e of archive.list) {
      if (!chosen.has(e.path)) continue;
      targetOf(e.path);
      let dir = e.directory ? e.path : parent(e.path);
      while (dir) {
        dirs.add(dir);
        dir = parent(dir);
      }
    }
    check(dirs.size <= LIMIT.dirs, '目录数量超限');
    await unused(vault, dest);
    const markerPath = targetOf('简阅-未完成-' + stamp() + '.txt');
    const markerData = utf8.encode(
      '本目录的解压尚未完成。若已中断，请核对内容并移走该目录，再从原归档解压到全新的目录。',
    );
    abortIf(signal);
    progress?.('正在校验所选内容…');
    await unchanged(vault, snap);
    const files = await archive.expand(chosen, signal);
    verifyMaterial(archive.list, chosen, files);
    await unchanged(vault, snap);
    await unused(vault, dest);
    abortIf(signal);
    const owned = new Map<string, TFolder>();
    const assertOwned = (path: string) => {
      const original = owned.get(path);
      check(
        original && original.path === path && vault.getFolderByPath(path) === original,
        '解压目录已在外部变动，已停止。',
      );
    };
    const root = await vault.createFolder(dest);
    owned.set(dest, root);
    try {
      assertOwned(dest);
      const marker = await createChecked(vault, markerPath, markerData, false);
      for (const p of [...dirs].sort((a, b) => a.length - b.length)) {
        abortIf(signal);
        const path = targetOf(p);
        assertOwned(parent(path));
        await unused(vault, path, false);
        const created = await vault.createFolder(path);
        owned.set(path, created);
        assertOwned(path);
      }
      let count = 0;
      const regular = files.filter((e) => !e.directory).length;
      for (const f of files) {
        if (f.directory) continue;
        abortIf(signal);
        const path = targetOf(f.path);
        assertOwned(parent(path));
        progress?.('正在写入并核对 ' + ++count + ' / ' + regular);
        await createChecked(vault, path, f.data, false);
      }
      abortIf(signal);
      assertOwned(dest);
      await unchanged(vault, snap);
      // Only remove our own verified sentinel. Never recursively delete a folder that may have synced.
      identity(vault, marker, markerPath);
      check(
        equal((await readFile(vault, marker, markerData.length)).bytes, markerData),
        '未完成标记被外部修改',
      );
      identity(vault, marker, markerPath);
      await vault.delete(marker);
      check(!(await vault.adapter.exists(markerPath)), '无法移除未完成标记');
      return { dest, count, folders: dirs.size };
    } catch (e) {
      throw new Error(
        '解压未完成，请检查“' + dest + '”及其中的未完成标记。已有内容不会被自动清除。' + reason(e),
      );
    }
  });
}
