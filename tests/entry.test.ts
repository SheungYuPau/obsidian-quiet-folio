import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { host } from './host';
import { Office } from '../src/office';
import { LIMIT, strict, utf8, textExtensions } from '../src/safety';

const input = process.env.QF_INPUT!,
  work = process.env.QF_RUN!;
const bundle = fs.readFileSync('dist/quiet-folio/main.js', 'utf8');
const sample = (name: string) => new Uint8Array(fs.readFileSync(path.join(input, name)));
const wait = async (predicate: () => unknown, detail = 'expected UI state') => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error(detail);
};
function setup(t: TestContext, files: string[], extra: Record<string, Uint8Array> = {}) {
  const dom = new JSDOM('<div id="surface"></div>');
  const doc = dom.window.document,
    root = fs.mkdtempSync(path.join(work, 'vault-'));
  const target = (file: string) => {
    const p = path.resolve(root, file);
    assert.ok(p.startsWith(root + path.sep), 'sandboxed test directory');
    return p;
  };
  const disk = {
    read: (p: string) => new Uint8Array(fs.readFileSync(target(p))),
    create: (p: string, b: Uint8Array) => fs.writeFileSync(target(p), b, { flag: 'wx' }),
    write: (p: string, b: Uint8Array) => fs.writeFileSync(target(p), b),
    mkdir: (p: string) => fs.mkdirSync(target(p)),
    remove: (p: string) => fs.unlinkSync(target(p)),
    rename: (p: string, d: string) => fs.renameSync(target(p), target(d)),
  };
  const initial = { ...Object.fromEntries(files.map((f) => [f, sample(f)])), ...extra };
  const h = host(doc, initial, disk);
  const mod = { exports: {} as any };
  Function(
    'module',
    'exports',
    'require',
    bundle,
  )(mod, mod.exports, (name: string) => {
    assert.equal(name, 'obsidian');
    return h.api;
  });
  const PluginClass = mod.exports.default ?? mod.exports;
  h.mount(PluginClass);
  t.after(() => {
    h.unmount();
    dom.window.close();
  });
  const buttons = () => [...doc.querySelectorAll('button')];
  const button = (text: string) => buttons().find((b) => b.textContent?.endsWith(text));
  const click = (text: string) => {
    const b = button(text);
    assert.ok(b, 'missing action ' + text);
    assert.ok(!b.disabled, 'disabled ' + text);
    b.click();
  };
  const get = (s: string) => doc.querySelector(s) as HTMLElement;
  const status = () => get('.qf-status')?.textContent || '';
  const editor = () => doc.querySelector('.qf-editor') as HTMLTextAreaElement;
  function edit(value: string) {
    editor().value = value;
    editor().dispatchEvent(new dom.window.Event('input'));
  }
  function select(name: string) {
    const box = [...doc.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].find(
      (b) => b.getAttribute('aria-label') === name,
    );
    assert.ok(box);
    box.click();
  }
  function assertSource(name: string) {
    assert.deepEqual(disk.read(name), initial[name], name);
  }
  async function choose(name: string) {
    await h.choose(name);
    await wait(() => button('重新读取') || button('关闭'));
  }
  return {
    ...h,
    dom,
    root,
    doc,
    get,
    button,
    click,
    status,
    editor,
    edit,
    select,
    assertSource,
    choose,
    PluginClass,
  };
}

test('build loads only obsidian; conflict skips, command and file menu open, unload/re-enable restores mock registry', async (t) => {
  const h = setup(t, ['rows.txt', 'native.md', 'novel.xyznote', 'travel.zip', 'coast.png']);
  assert.equal(h.registry.get('txt'), 'existing-txt');
  assert.equal(h.registry.get('md'), 'existing-md');
  assert.equal(h.registry.get('png'), 'existing-png');
  assert.equal(h.menu('native.md'), undefined);
  assert.equal(h.menu('coast.png'), undefined);
  assert.equal(h.registry.get('xyznote'), undefined);
  await h.choose('rows.txt');
  assert.match(h.get('.qf-raw').textContent!, /你好/);
  assert.equal(h.editor(), null);
  h.workspace.detachLeavesOfType('quiet-folio-view');
  h.menu('novel.xyznote')!();
  await wait(() => !!h.get('.qf-raw'));
  assert.match(h.get('.qf-raw').textContent!, /未注册/);
  assert.equal(h.writes.length, 0);
  h.unmount();
  assert.equal(h.workspace.leaves.size, 0);
  assert.equal(h.views.size, 0);
  assert.equal(h.commands.size, 0);
  assert.equal(h.registry.get('zip'), undefined);
  assert.equal(h.registry.size, 4);
  assert.equal(h.menu('novel.xyznote'), undefined);
  h.mount(h.PluginClass);
  await h.direct('travel.zip');
  assert.equal(h.get('.qf-items').childElementCount, 5);
  h.assertSource('native.md');
  h.assertSource('travel.zip');
});
test('text preview, discard, explicit write with byte-identical sibling backup and no auto-save', async (t) => {
  const h = setup(t, ['rows.txt']);
  await h.choose('rows.txt');
  assert.match(h.get('.qf-heading').textContent!, /UTF-8 BOM.*CRLF/);
  h.click('编辑');
  h.edit('取消');
  h.click('取消');
  h.click('放弃修改');
  h.assertSource('rows.txt');
  assert.equal(h.writes.length, 0);
  h.click('编辑');
  h.edit('你好\n清晨\n');
  h.click('保存并备份');
  await wait(() => h.status().includes('已保存'));
  const backup = [...h.paths.keys()].find((f) => f.endsWith('.bak'))!;
  assert.deepEqual(h.read(backup), sample('rows.txt'));
  assert.equal(strict(h.read('rows.txt')), '\ufeff你好\r\n清晨\r\n');
  assert.equal(h.writes.length, 2);
  assert.equal(h.editor(), null);
});
test('backups are verified before committing and a failed backup prevents writing', async (t) => {
  const h = setup(t, ['daily.log']);
  await h.direct('daily.log');
  h.click('编辑');
  h.edit('one');
  h.hooks.beforeCreate = () => {
    throw Error('模拟空间不足');
  };
  h.click('保存并备份');
  await wait(() => h.status().includes('空间不足'));
  h.assertSource('daily.log');
  assert.equal(h.writes.length, 0);
  delete h.hooks.beforeCreate;
  h.hooks.afterCreate = (p: string) => h.external(p, utf8.encode('changed'));
  h.click('保存并备份');
  await wait(() => h.status().includes('校验失败'));
  h.assertSource('daily.log');
  assert.equal(h.editor().value, 'one');
});
test('external same-length change, atomic callback race and stale editor preserve the newest file', async (t) => {
  const h = setup(t, ['daily.log', 'config.json']);
  let leaf = await h.direct('daily.log');
  h.click('编辑');
  h.edit('draft');
  h.external('daily.log', utf8.encode('line 9\nline 2\n'), false);
  h.click('保存并备份');
  await wait(() => h.status().includes('外部更改'));
  assert.equal(h.writes.length, 0);
  assert.equal(h.editor().value, 'draft');
  leaf.detach();
  h.commands.get('drafts')!();
  assert.equal(h.doc.querySelector('textarea')?.value, 'draft');
  h.doc.querySelector('.modal')!.remove();
  await h.direct('config.json');
  h.click('编辑');
  h.edit('{"local":1}');
  h.hooks.beforeProcess = (p: string) => h.external(p, utf8.encode('{"sync":1}'), false);
  h.click('保存并备份');
  await wait(() => h.status().includes('安全副本位于'));
  assert.equal(strict(h.read('config.json')), '{"sync":1}');
  assert.ok(!h.writes.some((x) => x.startsWith('process ')));
});
test('external rename retains draft; close/reopen and index leave no old path or duplicate file', async (t) => {
  const h = setup(t, ['settings.yaml']);
  const leaf = await h.direct('settings.yaml');
  h.click('编辑');
  h.edit('修改');
  h.rename('settings.yaml', 'other.yaml');
  h.click('保存并备份');
  assert.match(h.status(), /外部更改/);
  assert.equal(h.editor().value, '修改');
  assert.equal(h.writes.length, 0);
  leaf.detach();
  assert.equal(h.vault.getFileByPath('settings.yaml'), null);
  assert.deepEqual(
    h.vault.getFiles().map((f) => f.path),
    ['other.yaml'],
  );
  assert.deepEqual(fs.readdirSync(h.root), ['other.yaml']);
  await h.direct('other.yaml');
  assert.equal(h.doc.querySelectorAll('.qf-root').length, 1);
  assert.deepEqual(h.read('other.yaml'), sample('settings.yaml'));
});
test('explicit HTML source edit and UTF-16 copy: preview makes no writes; companion image is unchanged', async (t) => {
  const h = setup(t, ['walk.html', 'coast.png', 'utf16.txt']);
  const leaf = await h.direct('walk.html');
  await wait(() => h.get('.qf-article img'));
  assert.equal(h.editor(), null);
  assert.equal(h.get('iframe,script,form,link'), null);
  assert.equal(h.writes.length, 0);
  h.click('查看源码');
  assert.match(h.get('.qf-raw').textContent!, /window.pageRan/);
  h.click('编辑源码');
  h.edit(h.editor().value.replace('湖岸', '堤岸'));
  h.click('保存并备份');
  await wait(() => h.status().includes('已保存'));
  assert.equal(strict(h.read('walk.html')), strict(sample('walk.html')).replace('湖岸', '堤岸'));
  h.assertSource('coast.png');
  leaf.detach();
  await h.choose('utf16.txt');
  h.click('编辑');
  assert.ok(!h.button('保存并备份'));
  h.edit('副本\n');
  h.click('另存副本');
  await wait(() => h.status().includes('已另存'));
  h.assertSource('utf16.txt');
  assert.deepEqual(h.read('utf16 - 副本.txt'), new Uint8Array(Buffer.from('\ufeff副本\r\n', 'utf16le')));
});
test('DOCX button writes a separate verified copy, keeps original after success and filename collision', async (t) => {
  const h = setup(t, ['coast.docx']);
  await h.direct('coast.docx');
  assert.equal(h.writes.length, 0);
  assert.equal(h.editor(), null);
  h.click('编辑段落');
  assert.equal(h.doc.querySelectorAll('.qf-row button').length, 3);
  h.get('[aria-label="修改第 2 段"]').click();
  h.edit('保留 <风> & 雨');
  h.click('另存 DOCX 副本');
  await wait(() => h.status().includes('已另存'));
  h.assertSource('coast.docx');
  const saved = h.read('coast - 副本.docx');
  assert.equal(new Office(saved).rows[1].text, '保留 <风> & 雨');
  h.click('编辑段落');
  h.click('修改此段');
  h.edit('不覆盖');
  h.click('另存 DOCX 副本');
  await wait(() => h.status().includes('已存在'));
  assert.deepEqual(h.read('coast - 副本.docx'), saved);
  h.assertSource('coast.docx');
  assert.equal(h.writes.length, 1);
});
test('ZIP preview has no write, one selection and custom destination write only that file', async (t) => {
  const h = setup(t, ['travel.zip']);
  await h.direct('travel.zip');
  assert.equal(h.writes.length, 0);
  assert.equal((h.get('.qf-field input') as HTMLInputElement).value, 'travel');
  assert.ok(h.button('解压所选')!.disabled);
  h.select('资料/观测.txt');
  assert.equal(h.writes.length, 0);
  (h.get('.qf-field input') as HTMLInputElement).value = '收藏';
  h.click('解压所选');
  await wait(() => h.status().includes('已解压到'));
  assert.deepEqual(fs.readdirSync(h.root).sort(), ['travel.zip', '收藏']);
  assert.deepEqual(fs.readdirSync(h.root + '/收藏/资料'), ['观测.txt']);
  assert.equal(strict(h.read('收藏/资料/观测.txt')), '湖边\n');
  assert.equal(
    h.vault.getFiles().some((f) => f.path.includes('未完成')),
    false,
  );
  h.assertSource('travel.zip');
  h.click('全选');
  h.click('解压所选');
  await wait(() => h.status().includes('已存在'));
  assert.deepEqual(fs.readdirSync(h.root + '/收藏/资料'), ['观测.txt']);
});
test('ZIP default folder, all files including empty dirs, source nested beside output', async (t) => {
  const h = setup(t, [], { 'inbox/travel.zip': sample('travel.zip') });
  await h.direct('inbox/travel.zip');
  h.click('全选');
  h.click('解压所选');
  await wait(() => h.status().includes('已解压到'));
  assert.equal(fs.statSync(h.root + '/inbox/travel/保留空目录').isDirectory(), true);
  assert.deepEqual(
    h.read('inbox/travel/raw.bin'),
    new Uint8Array(Array.from({ length: 256 }, (_, i) => i)),
  );
  assert.deepEqual(h.read('inbox/travel.zip'), sample('travel.zip'));
  assert.ok([...h.paths.keys()].every((x) => !x.includes('未完成')));
});
test('ZIP refuses unsafe destinations, missing parents, existing paths and stale input before writing', async (t) => {
  const h = setup(t, ['travel.zip', 'daily.log']);
  h.mkdir('OLD');
  await h.direct('travel.zip');
  h.click('全选');
  for (const bad of ['../out', '/out', '.obsidian', 'old', 'daily.log', 'missing/out']) {
    (h.get('.qf-field input') as HTMLInputElement).value = bad;
    h.click('解压所选');
    await wait(() => !h.button('解压所选')!.disabled);
    assert.equal(h.writes.length, 0);
    assert.ok(h.get('.qf-alert'));
  }
  (h.get('.qf-field input') as HTMLInputElement).value = 'output';
  h.external('travel.zip', sample('stream.zip'), false);
  h.click('解压所选');
  await wait(() => h.status().includes('外部更改'));
  assert.equal(h.writes.length, 0);
  h.assertSource('daily.log');
});
test('CRC failure, invalid path and unsupported Worker show clear errors and produce no files', async (t) => {
  const h = setup(t, ['crc.zip', 'up.zip', 'bravo.rar', 'native.md']);
  const leaf = await h.direct('crc.zip');
  h.click('全选');
  h.click('解压所选');
  await wait(() => h.status().includes('CRC'));
  leaf.detach();
  for (const name of ['up.zip', 'bravo.rar']) {
    await h.direct(name);
    assert.ok(h.get('.qf-alert'));
    h.click('关闭');
    assert.equal(h.workspace.leaves.size, 0);
    h.assertSource(name);
  }
  h.assertSource('crc.zip');
  h.assertSource('native.md');
  assert.equal(h.writes.length, 0);
});
test('partial extraction keeps a verified visible marker and synced external files, never deletes the folder', async (t) => {
  const h = setup(t, ['travel.zip']);
  h.hooks.beforeCreate = (p: string) => {
    if (p.endsWith('raw.bin')) {
      h.create('travel/sync.txt', utf8.encode('outside'));
      throw Error('模拟存储中断');
    }
  };
  await h.direct('travel.zip');
  h.click('全选');
  h.click('解压所选');
  await wait(() => h.status().includes('解压未完成'));
  assert.equal(fs.readdirSync(h.root + '/travel').filter((f) => f.includes('简阅-未完成-')).length, 1);
  assert.equal(strict(h.read('travel/sync.txt')), 'outside');
  assert.ok(!h.writes.some((x) => x.startsWith('delete ')));
  h.assertSource('travel.zip');
});
test('case alias synced into a new extraction folder blocks the competing write', async (t) => {
  const h = setup(t, ['travel.zip']);
  h.hooks.afterCreate = (path: string) => {
    if (path.includes('简阅-未完成-')) h.create('travel/RAW.BIN', utf8.encode('external'));
  };
  await h.direct('travel.zip');
  h.select('raw.bin');
  h.click('解压所选');
  await wait(() => h.status().includes('解压未完成'));
  assert.match(h.status(), /大小写冲突/);
  assert.ok(!h.paths.has('travel/raw.bin'));
  assert.equal(strict(h.read('travel/RAW.BIN')), 'external');
  assert.ok([...h.paths.keys()].some((k) => k.startsWith('travel/简阅-未完成-')));
  h.assertSource('travel.zip');
});
function localText(t: TestContext, name: string, bytes: Uint8Array, resource = bytes) {
  const h = setup(t, [], { [name]: bytes });
  const url = URL.createObjectURL(new Blob([resource]));
  h.hooks.resource = () => url;
  t.after(() => URL.revokeObjectURL(url));
  return h;
}

test('a >1 MiB document opened from a registered suffix edits the complete validated text, with a byte-exact backup', async (t) => {
  const name = 'river.log';
  const original = '\ufeff开篇\r\n' + 'abcde\r\n'.repeat(170000) + '最后\r\n';
  const bytes = utf8.encode(original);
  const h = localText(t, name, bytes);
  await h.direct(name);
  assert.ok(h.get('.qf-pages'), h.status());
  assert.equal(h.reads.length, 0);
  h.click('下一页');
  await wait(() => h.get('.qf-raw').getAttribute('aria-label')?.startsWith('第 2 页'));
  assert.ok(!h.get('.qf-raw').textContent?.includes('开篇'));
  h.click('编辑');
  await wait(() => h.editor());
  const expected = original.slice(1).replaceAll('\r\n', '\n');
  assert.ok(h.editor().value === expected);
  assert.equal(h.reads.length, 1);
  h.edit(expected.replace('最后', '改好'));
  h.assertSource(name);
  h.click('保存并备份');
  await wait(() => h.status().includes('已保存'));
  const backup = [...h.paths.keys()].find((p) => p.endsWith('.bak'))!;
  assert.deepEqual(h.read(backup), bytes);
  assert.ok(strict(h.read(name)) === original.replace('最后', '改好'));
  assert.deepEqual(h.writes, ['create ' + backup, 'process ' + name]);
});

test('2 MiB is an edit budget, not a read limit. Oversized output leaves the editor and disk intact', async (t) => {
  const name = 'limit.csv';
  const src = new Uint8Array(LIMIT.textEdit).fill(65);
  const h = localText(t, name, src);
  await h.direct(name);
  h.click('编辑');
  await wait(() => h.editor());
  h.edit('B'.repeat(src.length - 1) + '界');
  h.click('保存并备份');
  await wait(() => h.status().includes('编辑上限'));
  assert.ok(h.editor().value.endsWith('界'));
  assert.equal(h.writes.length, 0);
  h.assertSource(name);
});
test('file menu and unknown text command reach the genuine last page without whole-file reads, no edit or writes', async (t) => {
  const name = 'logs/snow.xyzlog';
  const bytes = utf8.encode('雪'.repeat(1800000) + 'END-完');
  const h = localText(t, name, bytes);
  for (const open of [() => h.menu(name)!(), () => h.choose(name)]) {
    await open();
    await wait(() => h.get('.qf-pages'));
    assert.equal(h.button('编辑'), undefined);
    const page = h.get('input[aria-label=目标页码]') as HTMLInputElement;
    page.value = String(Math.ceil(bytes.length / LIMIT.pageBytes));
    h.click('跳转');
    await wait(() => h.status().includes('末页'));
    assert.ok(h.get('.qf-raw').textContent?.endsWith('END-完'));
    assert.ok(h.button('下一页')?.disabled);
    h.click('上一页');
    await wait(() => h.button('下一页')?.disabled === false);
    h.click('关闭');
    assert.equal(h.workspace.leaves.size, 0);
  }
  assert.equal(h.writes.length + h.reads.length, 0);
  h.assertSource(name);
});
test('a corrupt later page leaves the last readable page intact and cannot become an editable file', async (t) => {
  const name = 'odd.yaml';
  const bytes = new Uint8Array(LIMIT.pageAfter + 1).fill(65);
  bytes[LIMIT.pageBytes + 10] = 0;
  const h = localText(t, name, bytes);
  await h.direct(name);
  const before = h.get('.qf-raw').textContent;
  h.click('下一页');
  await wait(() => h.status().includes('当前仍显示第 1 页'));
  assert.equal(h.get('.qf-raw').textContent, before);
  h.click('编辑');
  await wait(() => h.status().includes('未进入编辑'));
  assert.equal(h.editor(), null);
  h.assertSource(name);
  assert.equal(h.writes.length, 0);
});
test('a stale or mismatched resource with the right length is blocked before entering the editor', async (t) => {
  const name = 'wrong.log',
    size = LIMIT.pageAfter + 1;
  const h = localText(t, name, new Uint8Array(size).fill(65), new Uint8Array(size).fill(66));
  await h.direct(name);
  assert.ok(h.get('.qf-raw').textContent?.startsWith('B'));
  h.click('编辑');
  await wait(() => h.status().includes('预览内容与磁盘不一致'));
  assert.equal(h.editor(), null);
  h.assertSource(name);
  assert.equal(h.writes.length, 0);
});
test('external modifications with or without events, and renaming, stop later page reads and edits', async (t) => {
  for (const action of ['modify', 'silent', 'rename']) {
    const name = 'sync.jsonl';
    const bytes = new Uint8Array(LIMIT.pageAfter + 1).fill(65);
    const h = localText(t, name, bytes);
    await h.direct(name);
    const before = h.get('.qf-raw').textContent;
    const newBytes = new Uint8Array(bytes.length).fill(66);
    if (action === 'rename') h.rename(name, 'moved.jsonl');
    else h.external(name, newBytes, action === 'modify');
    h.click('下一页');
    await wait(() => h.status().includes('外部更改'));
    h.click('编辑');
    assert.equal(h.editor(), null);
    assert.equal(h.get('.qf-raw').textContent, before);
    assert.equal(h.writes.length, 0);
    if (action === 'rename') assert.deepEqual(h.read('moved.jsonl'), bytes);
    else assert.deepEqual(h.read(name), newBytes);
    h.click('关闭');
  }
});
test('large HTML defaults to a labelled inert excerpt and its complete paged source remains read-only', async (t) => {
  const name = 'lake.html';
  const bytes = utf8.encode(
    '<article><h1>湖</h1><script>notVisible()</script><p>' + '水'.repeat(750000) + '</p></article>',
  );
  const h = localText(t, name, bytes);
  await h.direct(name);
  assert.equal(h.get('article h1').textContent, '湖');
  assert.equal(h.get('script'), null);
  assert.match(h.status(), /开头/);
  assert.equal(h.button('编辑源码'), undefined);
  h.click('查看完整源码');
  assert.ok(h.get('.qf-raw').textContent?.includes('<script>notVisible()</script>'));
  const field = h.get('.qf-pages input') as HTMLInputElement;
  field.value = String(Math.ceil(bytes.length / LIMIT.pageBytes));
  h.click('跳转');
  await wait(() => h.status().includes('末页'));
  assert.ok(h.get('.qf-raw').textContent?.endsWith('</p></article>'));
  h.click('预览开头');
  assert.equal(h.get('article h1').textContent, '湖');
  h.click('关闭');
  assert.equal(h.writes.length + h.reads.length, 0);
  h.assertSource(name);
});
test('missing host URI keeps the earlier whole-file checks available for editable text up to 2 MiB', async (t) => {
  const name = 'small.log';
  const bytes = new Uint8Array(LIMIT.pageAfter + 1).fill(65);
  const h = setup(t, [], { [name]: bytes });
  await h.direct(name);
  assert.ok(h.button('编辑'));
  assert.equal(h.reads.length, 1);
  assert.equal(h.writes.length, 0);
  h.assertSource(name);
});

test('small-buffer fallback preserves the actual binary rejection reason', async (t) => {
  const name = 'binary.log';
  const h = setup(t, [], { [name]: new Uint8Array(LIMIT.pageAfter + 1) });
  await h.direct(name);
  assert.match(h.status(), /二进制/);
  assert.equal(h.editor(), null);
  assert.equal(h.button('编辑'), undefined);
  assert.equal(h.writes.length, 0);
  h.assertSource(name);
});
test('missing resource offers a picker, archive guards precede reads, and large vault opens free listeners', async (t) => {
  const h = setup(t, ['daily.log', 'gbk.txt', 'unknown.bintext'], {
    'huge.txt': new Uint8Array(LIMIT.textEdit + 1),
    'big.html': new Uint8Array(LIMIT.html + 1),
    'big.zip': new Uint8Array(LIMIT.archive + 1),
    'big.docx': new Uint8Array(LIMIT.docx + 1),
  });
  for (const name of ['huge.txt', 'big.html']) {
    await h.choose(name);
    assert.ok(h.button('选择本地原文件'));
    assert.match(h.status(), /分段读取通道/);
    h.click('关闭');
  }
  for (const name of ['big.zip', 'big.docx']) {
    await h.choose(name);
    assert.match(h.status(), /上限/);
    h.click('关闭');
  }
  assert.equal(h.reads.length, 0);
  await h.choose('unknown.bintext');
  assert.match(h.status(), /二进制/);
  h.click('关闭');
  await h.choose('gbk.txt');
  assert.ok(!h.button('编辑'));
  h.workspace.detachLeavesOfType('quiet-folio-view');
  for (let i = 0; i < 2000; i++) h.create('page-' + i + '.log', utf8.encode('test'));
  h.reads.splice(0);
  for (let i = 0; i < 25; i++) {
    await h.choose('daily.log');
    assert.equal(h.doc.querySelectorAll('.qf-root').length, 1);
    h.workspace.detachLeavesOfType('quiet-folio-view');
  }
  assert.deepEqual(h.reads, Array(25).fill('daily.log'));
  assert.equal(h.writes.length, 0);
  assert.ok([...h.vault.handlers.values()].every((x) => !x.size));
  assert.equal(h.doc.querySelectorAll('.qf-root').length, 0);
});
test('every registered text suffix and one arbitrary suffix completes preview → edit → save through the bundle', async (t) => {
  const files: Record<string, Uint8Array> = {};
  for (const ext of [...textExtensions, 'mynotes']) files['source.' + ext] = utf8.encode('A\r\nB\r\n');
  const h = setup(t, [], files);
  for (const name of Object.keys(files)) {
    if (h.registry.get(name.split('.').pop()!) === 'quiet-folio-view') await h.direct(name);
    else await h.choose(name);
    assert.equal(h.editor(), null, name);
    h.click('编辑');
    h.edit('A\n世界\n');
    h.click('保存并备份');
    await wait(() => h.status().includes('已保存'), name);
    assert.equal(strict(h.read(name)), 'A\r\n世界\r\n', name);
    h.workspace.detachLeavesOfType('quiet-folio-view');
  }
  assert.equal(
    [...h.paths.keys()].filter((name) => name.endsWith('.bak')).length,
    Object.keys(files).length,
  );
});
test('user cancellation after extraction starts keeps a visible marker and preserves source', async (t) => {
  const h = setup(t, ['travel.zip']);
  h.hooks.afterCreate = (p: string) => {
    if (p.endsWith('观测.txt')) h.click('停止');
  };
  await h.direct('travel.zip');
  h.click('全选');
  h.click('解压所选');
  await wait(() => h.status().includes('已取消'));
  h.assertSource('travel.zip');
  assert.equal(fs.readdirSync(h.root + '/travel').filter((f) => f.includes('未完成')).length, 1);
  assert.ok(!h.paths.has('travel/raw.bin'));
});
test('in-memory draft survives navigation, is removable, and no file is created', async (t) => {
  const h = setup(t, ['daily.log']);
  const leaf = await h.direct('daily.log');
  h.click('编辑');
  h.edit('transient');
  leaf.detach();
  h.commands.get('drafts')!();
  assert.equal(h.doc.querySelector('textarea')?.value, 'transient');
  h.click('清除草稿');
  h.click('确认清除');
  assert.equal(h.doc.querySelectorAll('textarea').length, 0);
  assert.equal(h.writes.length, 0);
  h.assertSource('daily.log');
});

test('registered checksum lists open by file click, without following filenames or computing a digest', async (t) => {
  const h = setup(t, ['release.sha256', 'release.sha256sum'], { 'bad.sha256': new Uint8Array([0, 1, 2]) });
  for (const name of ['release.sha256', 'release.sha256sum']) {
    const leaf = await h.direct(name);
    assert.equal(h.get('.qf-raw').textContent, strict(sample(name)));
    assert.equal(h.get('.qf-raw').childElementCount, 0);
    assert.ok(leaf.view.canAcceptExtension(name.split('.')[1].toUpperCase()));
    leaf.detach();
  }
  assert.deepEqual(h.reads, ['release.sha256', 'release.sha256sum']);
  await h.direct('bad.sha256');
  assert.match(h.status(), /二进制|编码/);
  assert.equal(h.writes.length, 0);
});

test('checksum association conflict leaves existing handler untouched with file menu and command fallback', async (t) => {
  const h = setup(t, ['release.sha256']);
  h.unmount();
  h.registry.set('sha256', 'existing');
  h.mount(h.PluginClass);
  assert.equal(h.registry.get('sha256'), 'existing');
  h.commands.get('extensions')!();
  assert.match(h.notices.at(-1)!, /sha256/);
  h.menu('release.sha256')!();
  await wait(() => h.get('.qf-raw'));
  assert.equal(h.get('.qf-raw').textContent, strict(sample('release.sha256')));
  h.workspace.detachLeavesOfType('quiet-folio-view');
  await h.choose('release.sha256');
  assert.equal(h.get('.qf-raw').textContent, strict(sample('release.sha256')));
  assert.equal(h.writes.length, 0);
});

test('source decoration across language families preserves every character and never creates source elements', async (t) => {
  const inputs: Record<string, [string, string[]]> = {
    'data.json': [
      '{ "海": "🌊", "id": 999999999999999999, "open": false }\r\n',
      ['key', 'string', 'number', 'literal'],
    ],
    'stream.jsonl': ['{"a":1}\r\n{"b":2}\n', ['key', 'number']],
    'broken.json': ['{"a": "unfinished\r\n BAD <img onerror=alert(1)>', ['key', 'string']],
    'first.py': [
      '# 天气\ndef foo():\n    print("""甲\n乙""",True,1)',
      ['comment', 'keyword', 'function', 'string', 'literal', 'number'],
    ],
    'test.sh': [
      '#!/bin/sh\nexport NAME="湖"\necho $NAME',
      ['comment', 'keyword', 'key', 'string', 'function', 'variable'],
    ],
    'test.js': ['const fn=()=>true; // comment', ['keyword', 'literal', 'comment']],
    'test.ts': ['interface A { id: number }', ['keyword', 'key']],
    'cfg.yaml': ['enabled: true # note\ncount: 1', ['key', 'literal', 'number', 'comment']],
    'cfg.toml': ['theme = "light" # note', ['key', 'string', 'comment']],
    'doc.xml': ['<x:root key=">"><!-- tag --></x:root>', ['tag', 'key', 'string', 'comment']],
    'main.css': ['.app { color: #fed; width: 2em; }', ['tag', 'key', 'number']],
    'rows.sql': ["SELECT * FROM rows WHERE name = 'sky' -- sample", ['keyword', 'string', 'comment']],
    'main.rs': ['fn main() { let x = 42; }', ['keyword', 'function', 'number']],
    'index.html': [
      '<p id="abc">A &amp; B</p><script>const n=1;</script><style>p{color:#ffe}</style>',
      ['tag', 'key', 'string', 'keyword', 'number'],
    ],
    'run.htm': [
      '<style>body{display:none}</style><button onclick="bad()">Go</button>',
      ['tag', 'key', 'string'],
    ],
    Dockerfile: ['FROM node\nRUN printf "hi"', ['keyword', 'string']],
    'unknown.qff': ['def self(): <img src="x">\r\n', []],
    'plain.txt': ['{"a":1,"b":"<iframe>"}', []],
  };
  const h = setup(t, [], Object.fromEntries(Object.entries(inputs).map(([k, [v]]) => [k, utf8.encode(v)])));
  for (const [name, [source, expected]] of Object.entries(inputs)) {
    if (h.registry.get(name.split('.').pop()!) === 'quiet-folio-view') await h.direct(name);
    else await h.choose(name);
    if (/\.html?$/.test(name)) h.click('查看源码');
    const pre = h.get('.qf-raw');
    assert.equal(pre.textContent, source, name);
    for (const tone of expected) assert.ok(pre.querySelector('.qf-syn-' + tone), name + ' ' + tone);
    if (!expected.length) assert.equal(pre.children.length, 0, name);
    assert.equal(pre.querySelector(':not(span)'), null);
    assert.equal(h.get('iframe,script,img,style,link,form'), null);
    h.workspace.detachLeavesOfType('quiet-folio-view');
    h.assertSource(name);
  }
  assert.equal(h.writes.length, 0);
});

test('browser prompt is opt-in, unavailable host explains fallback and closing the file clears it', async (t) => {
  const h = setup(t, ['walk.html', 'daily.log']);
  const leaf = await h.direct('walk.html');
  assert.equal(h.get('.qf-browser'), null);
  h.click('在浏览器中打开原始 HTML');
  assert.match(h.get('.qf-browser').textContent!, /文件管理器/);
  assert.ok(!h.button('信任并用系统打开'));
  leaf.detach();
  assert.equal(h.get('.qf-browser'), null);
  await h.direct('daily.log');
  assert.ok(!h.button('在浏览器中打开原始 HTML'));
  assert.equal(h.writes.length, 0);
});
