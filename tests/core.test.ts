import { paintCode } from '../src/syntax';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import {
  textExtensions,
  safePath,
  kind,
  equal,
  LIMIT,
  utf8,
  strict,
  inspectEntries,
  canChoose,
} from '../src/safety';
import { readText, editedText } from '../src/text';
import { Office } from '../src/office';
import { renderArticle, resolveImage, raster } from '../src/html';
import { Zip, crc32, inflateBounded, readCheckedStream } from '../src/zip';
import { decodeExtra } from '../src/decoder';
import { openArchive, verifyMaterial } from '../src/archives';
const root = process.env.QF_INPUT!;
const read = (name: string) => new Uint8Array(fs.readFileSync(root + '/' + name));
const wasm = new Uint8Array(fs.readFileSync('vendor/decoder.wasm'));
const decode = (data: Uint8Array, seven: boolean, selection?: string[]) =>
  decodeExtra(wasm, data, seven, selection);
const archive = (name: string) => openArchive(name, read(name), undefined, decode);
const cases: [string, string, string][] = [
  ['txt', 'A\rB\r', 'A\r手记\r'],
  ['json', '{  "a": 999999999999999999, "b": "B" }\r\n', '{  "a": 999999999999999999, "b": "手记" }\r\n'],
  ['jsonl', '{"one":1}\n{"two":"B"}', '{"one":1}\n{"two":"手记"}'],
  ['yaml', 'x: "B"  # note\n', 'x: "手记"  # note\n'],
  ['yml', 'B: 1\n', '手记: 1\n'],
  ['csv', 'a,"B, raw"\n', 'a,"手记, raw"\n'],
  ['tsv', 'a\tB\n', 'a\t手记\n'],
  ['xml', '<T>B</T>', '<T>手记</T>'],
  ['toml', 'x = "B"', 'x = "手记"'],
  ['ini', 'x=B\r\n', 'x=手记\r\n'],
  ['py', 'print("B")\n', 'print("手记")\n'],
  ['log', 'B\rX\nZ\r\n', '手记\rX\nZ\r\n'],
  ['noreg', 'B text', '手记 text'],
  ['html', '<b>B</b>', '<b>手记</b>'],
];
for (const [ext, raw, expected] of cases)
  test('lossless edit: ' + ext, () => {
    const t = readText(utf8.encode(raw));
    assert.equal(strict(editedText(t, t.editor.replace('B', '手记'))), expected);
    assert.equal(kind('x.' + ext), ext === 'html' ? 'html' : 'text');
  });
test('all declared text extensions route to plain source', () => {
  for (const ext of textExtensions) assert.equal(kind('x.' + ext), 'text');
  for (const x of ['md', 'pdf', 'png', 'canvas', 'base', 'mp4'])
    assert.equal(canChoose('native.' + x), false);
  for (const x of ['doc', 'docm', 'xlsx', 'exe', 'epub', '001'])
    assert.equal(kind('legacy.' + x), 'unsupported');
});
test('UTF-8 BOM, UTF-16 LE/BE BOM and CRLF round-trip', () => {
  for (const b of [
    read('rows.txt'),
    read('utf16.txt'),
    new Uint8Array(Buffer.from('\ufeff春\r\n😀', 'utf16le').swap16()),
  ]) {
    const t = readText(b);
    assert.ok(equal(editedText(t, t.editor), b));
    const changed = editedText(t, t.editor + '茶');
    assert.equal(readText(changed).raw, t.raw + '茶');
    assert.equal(t.copyOnly, t.encoding.startsWith('UTF-16'));
  }
});
test('full-size dense and mixed line endings survive edits across buffer boundaries', () => {
  for (const raw of [
    '\n'.repeat(LIMIT.textEdit - 1) + 'X',
    '\r\n'.repeat(LIMIT.textEdit / 2 - 1) + 'X',
    '\r\n\rX\n'.repeat(300000),
    '春'.repeat(4095) + '🌱\rX\n🍃\r\n',
  ]) {
    const text = readText(utf8.encode(raw));
    assert.equal(text.editor, raw.replace(/\r\n?/g, '\n'));
    assert.equal(strict(editedText(text, text.editor.replace('X', 'Y'))), raw.replace('X', 'Y'));
    if (text.eol === '混合换行') {
      assert.throws(() => editedText(text, text.editor + '\n'), /行数/);
      assert.throws(() => editedText(text, text.editor.replace('\n', '')), /行数/);
    }
  }
});
test('stored and deflated data yield before finishing and support mid-stream cancellation', async () => {
  const bytes = new Uint8Array(3 * 1024 * 1024 + 123);
  let v = 99;
  for (let i = 0; i < bytes.length; i++) {
    v = (Math.imul(v, 1664525) + 1013904223) >>> 0;
    bytes[i] = v >>> 24;
  }
  const crc = crc32(bytes);
  for (const stored of [true, false]) {
    const packed = stored ? bytes : new Uint8Array(deflateRawSync(bytes));
    const run = (signal?: AbortSignal, expected = crc) =>
      readCheckedStream(packed, bytes.length, LIMIT.entry, expected, stored, signal);
    const stop = new AbortController();
    const pending = run(stop.signal);
    stop.abort();
    await assert.rejects(pending, /取消/);
    assert.deepEqual(await run(), bytes);
    await assert.rejects(run(undefined, crc ^ 1), /CRC/);
  }
});
test('reject binary, unknown or misleading encoding, oversized and mixed-EOL recount', () => {
  for (const b of [
    read('unknown.bintext'),
    new Uint8Array([0xff]),
    new Uint8Array([0xff, 0xfe, 0x23]),
    new Uint8Array(LIMIT.textEdit + 1),
    utf8.encode('%PDF-1.7'),
  ])
    assert.throws(() => readText(b));
  for (const b of [read('gbk.txt'), utf8.encode('<meta charset=gbk>ABC'), utf8.encode('bad\ufffd')]) {
    const t = readText(b);
    assert.ok(t.readOnly);
    assert.throws(() => editedText(t, 'x'));
  }
  assert.throws(() => editedText(readText(utf8.encode('x\r\ny\n')), 'a\nb'));
  assert.throws(() => editedText(readText(utf8.encode('x')), 'x\udfff'));
  assert.throws(() => editedText(readText(utf8.encode('x')), '🙂'.repeat(600000)));
});
test('HTML is rebuilt without active content, untrusted attributes, links or network', async () => {
  const dom = new JSDOM('<main></main>', { url: 'https://example.invalid/' });
  const el = dom.window.document.querySelector('main')!;
  const paths: string[] = [];
  const ctrl = new AbortController();
  await renderArticle(
    el,
    strict(read('walk.html')),
    'Library/walk.html',
    '.obsidian',
    async (path) => {
      paths.push(path);
      return read('coast.png');
    },
    ctrl.signal,
  );
  assert.deepEqual(paths, ['Library/coast.png']);
  assert.equal(el.querySelector('h1')!.textContent, '清晨的湖岸');
  assert.equal(el.querySelectorAll('table tr').length, 2);
  assert.equal(el.querySelectorAll('img').length, 1);
  assert.match(el.querySelector('img')!.src, /^blob:/);
  assert.equal(
    el.querySelector(
      'script,svg,iframe,object,style,a,form,input,[href],[onclick],[onload],[onerror],[srcset]',
    ),
    null,
  );
  assert.ok(!el.textContent!.includes('pageRan'));
  ctrl.abort();
  dom.window.close();
});
test('HTML local image bounds and data validation', () => {
  assert.equal(resolveImage('a/b/index.html', '../图%20片.png?x=1', '.obsidian'), 'a/图 片.png');
  for (const s of [
    '../up.png',
    '//outside/x.png',
    'http://example.invalid/a.jpg',
    'file:///a.png',
    'data:image/svg+xml,xx',
    '%2e%2e%2fa.png',
    'config/z.png',
    'a.svg',
    '.obsidian/a.png',
    '\\share\\a.png',
  ])
    assert.throws(() => resolveImage('a.html', s, 'config'));
  assert.equal(raster(read('coast.png')).mime, 'image/png');
  assert.throws(() => raster(utf8.encode('<svg/>')));
  const img = read('coast.png');
  img[16] = 0x55;
  assert.throws(() => raster(img));
});
for (const name of ['coast.docx', 'stream.docx'])
  test('DOCX: only one w:t changes, byte-conserved records ' + name, () => {
    const before = read(name),
      doc = new Office(before);
    assert.deepEqual([...doc.patches.keys()], [0, 1, 5]);
    assert.equal(doc.rows[4].style, 'cell');
    for (const index of [2, 3, 4]) assert.throws(() => doc.copy(index, 'no'));
    for (const value of ['a\nb', '\u0001', '\ud800', '', 'a\tb']) assert.throws(() => doc.copy(1, value));
    assert.throws(() => doc.copy(0, ' trim '));
    const out = doc.copy(1, ' 风 & <雨> 🌱 '),
      again = new Office(out);
    assert.equal(again.raw, doc.raw.replace('雨 &amp; 风 🌱', ' 风 &amp; &lt;雨&gt; 🌱 '));
    for (const e of doc.zip.entries) {
      const other = again.zip.get(e.path);
      if (e.path !== 'word/document.xml')
        assert.deepEqual(before.slice(e.local, e.end), out.slice(other.local, other.end));
    }
    assert.deepEqual(before, read(name));
  });
for (const name of ['protected.docx', 'signature.docx', 'fields.docx'])
  test('DOCX guarded: ' + name, () => {
    const doc = new Office(read(name));
    assert.equal(doc.patches.size, 0);
    assert.ok(doc.lock);
    assert.throws(() => doc.copy(1, 'change'));
  });
test('ZIP: crc32, exact output limit, truncation, extra data and malformed DOCX', () => {
  assert.equal(crc32(utf8.encode('123456789')), 0xcbf43926);
  const sample = new Uint8Array(deflateRawSync(Buffer.alloc(65536, 65)));
  assert.equal(inflateBounded(sample, 65536, 65536).length, 65536);
  assert.throws(() => inflateBounded(sample, 2, 2));
  assert.throws(() => inflateBounded(sample.slice(0, -1), 65536, 65536));
  assert.throws(() => inflateBounded(new Uint8Array([...sample, 1]), 65536, 65536));
  assert.throws(() => new Office(read('travel.zip')));
  const bad = read('coast.docx'),
    zip = new Zip(bad, true);
  bad[zip.get('word/media/shore.png').start] ^= 1;
  assert.throws(() => new Office(bad).copy(1, 'new'));
});
test('cross-platform paths, target aliases and archive budgets', () => {
  for (const p of [
    'a/../b',
    '/x',
    'a//b',
    'D:x',
    'a\\b',
    'a/.x',
    'a/..',
    'a/CON.ini',
    'nul.',
    'x/aux',
    'lpt⁹.log',
    'x\u202ey',
    'a\u0000b',
    'a/．．/b',
    'x/ foo',
    'prototype',
    '__proto__',
    'a/'.repeat(20) + 'b',
  ])
    assert.throws(() => safePath(p), p);
  assert.throws(() => safePath('Config/foo', { cfg: 'config' }));
  const file = (path: string, size = 0) => ({ path, size, directory: false });
  assert.throws(() => inspectEntries([file('é'), file('e\u0301')], 1));
  assert.throws(() => inspectEntries([file('a'), file('a')], 1));
  assert.throws(() => inspectEntries([file('a', LIMIT.entry + 1)], LIMIT.archive));
  assert.throws(() =>
    inspectEntries(
      [file('a', LIMIT.entry), file('b', LIMIT.entry), file('c', LIMIT.entry), file('d', 1)],
      LIMIT.archive,
    ),
  );
});
for (const name of [
  'travel.zip',
  'stream.zip',
  'day.tar',
  'day-pax.tar',
  'day.tgz',
  'day.tar.gz',
  'single.txt.gz',
  'alpha.rar',
  'bravo.rar',
  'china.7z',
])
  test('list and selective decode: ' + name, async () => {
    const a = await archive(name);
    const paths = new Set(
      a.list
        .filter((x) => !x.directory)
        .slice(0, 1)
        .map((x) => x.path),
    );
    const result = await a.expand(paths);
    verifyMaterial(a.list, paths, result);
    assert.equal(result.length, 1);
    assert.equal(
      strict(result[0].data),
      name.endsWith('.zip')
        ? '湖边\n'
        : name === 'alpha.rar'
          ? 'alpha\n'
          : name === 'bravo.rar'
            ? '离线文本\n'
            : name.endsWith('.7z')
              ? 'Cloud archive\n'.repeat(5)
              : name === 'single.txt.gz'
                ? 'one\n'
                : 'day\n',
    );
    if (name === 'bravo.rar') assert.equal(result[0].path, '短信/你好.txt');
    if (name === 'china.7z') assert.equal(result[0].path, '文档/雨天.txt');
  });
for (const name of [
  'up.zip',
  'absolute.zip',
  'config.zip',
  'case.zip',
  'overlap.zip',
  'windows.zip',
  'hidden.zip',
  'slash.zip',
  'link.zip',
  'encrypted.zip',
  'method.zip',
  'wrongSize.zip',
  'ratio.zip',
  'tooMany.zip',
  'link.tar',
  'volume.rar',
  'up.7z',
])
  test('reject unsafe or unsupported: ' + name, async () => {
    await assert.rejects(() => archive(name));
  });
test('bad ZIP CRC detected during actual extraction, empty ZIP and abort', async () => {
  const a = await archive('crc.zip');
  await assert.rejects(() => a.expand(new Set(['x.bin'])), /CRC/);
  assert.equal((await archive('empty.zip')).list.length, 0);
  const b = await archive('travel.zip'),
    ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(() => b.expand(new Set(['raw.bin']), ctrl.signal), /取消/);
});
test('reject corrupt or truncated extra archives', async () => {
  for (const name of ['china.7z', 'bravo.rar', 'alpha.rar']) {
    const b = read(name);
    if (name.endsWith('.7z')) b[b.length - 2] ^= 1;
    else b[Buffer.from(b).indexOf('beta')] ^= 1;
    await assert.rejects(async () => {
      const a = await openArchive(name, b, undefined, decode);
      await a.expand(new Set(a.list.map((e) => e.path)));
    });
  }
});
test('7z one-stream folder digest: mutated payload can never produce a different accepted result', async () => {
  const src = read('china.7z'),
    end = 32 + new DataView(src.buffer).getUint32(12, true);
  const expected = utf8.encode('Cloud archive\n'.repeat(5));
  for (let i = 32; i < end; ++i) {
    const changed = src.slice();
    changed[i] ^= 1;
    let result;
    try {
      result = await decode(changed, true, ['文档/雨天.txt']);
    } catch {
      continue;
    }
    assert.deepEqual(result.files[0].data, expected, 'byte ' + i);
  }
});
test('ZIP raw stream at supported boundaries and damaged compressed payloads', () => {
  for (const n of [0, 1, 127, 32767, 32768, 65535, 65536, 65537, 262144]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37) % 239),
      deflated = deflateRawSync(b);
    assert.deepEqual(inflateBounded(deflated, n, n), b);
    if (n) assert.throws(() => inflateBounded(deflated, n - 1, n));
    assert.throws(() => inflateBounded(deflated, n + 1, n + 1));
  }
});

test('bounded decoration on dense input, Unicode, malformed fragments, inert fallback', () => {
  const dom = new JSDOM();
  const pre = dom.window.document.createElement('pre');
  for (const [name, s] of [
    ['dense.json', '1,'.repeat(32000)],
    ['broken.sh', '${'.repeat(32000)],
    ['bad.htm', '<script>"<!--\n<span id=\""\n</script><script>'],
    ['bad.sql', '\udc00\r\n😀𝚡\ud800/*unfinished'],
    ['bad.py', 'x="<>\n# 😀 \r\n def a(): pass\n'],
    ['large.py', 'print(1)\n'.repeat(24000)],
  ]) {
    paintCode(pre, name, s);
    assert.equal(pre.textContent, s);
    assert.ok(pre.children.length <= 6000);
    assert.equal(pre.querySelector(':not(span)'), null);
  }
  dom.window.close();
});
