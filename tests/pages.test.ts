import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { localResource, pickedFile, TransportError, type LocalBytes } from '../src/local';
import { LIMIT, MiB, strict, utf8 } from '../src/safety';
import { TextPages } from '../src/pages';
import { renderArticle } from '../src/html';

const width = LIMIT.pageBytes;
const signal = new AbortController().signal;
const android = { isAndroidApp: true, isDesktopApp: false, origin: 'http://localhost', protocol: 'http:' };
const desktop = { isAndroidApp: false, isDesktopApp: true, origin: 'app://obsidian.md', protocol: 'app:' };
const path = 'Books/河 流.txt';
const url = 'http://localhost/_capacitor_file_/vault/' + encodeURI(path) + '?v=42';
const local = (n: number) => localResource(url, path, n, android);
function memory(b: Uint8Array): LocalBytes {
  return {
    size: b.length,
    transport: 'test',
    async read(start, end) {
      assert.ok(end > start && start >= 0 && end <= b.length && end - start <= width + 8);
      return b.slice(start, end);
    },
    close() {},
  };
}

async function readAll(bytes: Uint8Array, expected: string, prefix = 0, force = false) {
  const pages = new TextPages(memory(bytes), force);
  let cursor = prefix;
  const pieces: string[] = [];
  for (let i = 0; i < pages.total; i++) {
    const p = await pages.get(i, signal);
    assert.equal(p.index, i);
    assert.equal(p.start, cursor);
    assert.ok(p.end > p.start);
    if (i > 0) assert.ok(!pieces[i - 1].endsWith('\r') || !p.text.startsWith('\n'));
    cursor = p.end;
    pieces.push(p.text);
  }
  assert.equal(cursor, bytes.length);
  assert.ok(pieces.join('') === expected, 'all decoded characters occur once and in order');
  for (const i of [pages.total - 1, 0, Math.floor(pages.total / 2)])
    assert.ok((await pages.get(i, signal)).text === pieces[i], 'out of order reread');
  return pages;
}

test('byte boundaries reunite every UTF-8 and BOM character, CRLF and embedded U+FEFF', async () => {
  for (const mark of ['', '\ufeff']) {
    for (const [s, count] of [
      ['🌊', 1],
      ['🌊', 2],
      ['🌊', 3],
      ['文', 1],
      ['文', 2],
      ['é', 1],
      ['\r\n', 1],
      ['\ufeff', 0],
    ] as const) {
      const start = utf8.encode(mark).length;
      const source = 'a'.repeat(width - start - count) + s + '中文 and English\r\n'.repeat(8000) + 'END-完';
      const pages = await readAll(utf8.encode(mark + source), source, start);
      assert.equal(pages.encoding, start ? 'UTF-8 BOM' : 'UTF-8');
    }
  }
});
test('UTF-16 LE and BE never split a surrogate pair or CRLF and refuse odd byte lengths', async () => {
  for (const le of [true, false]) {
    for (const cut of ['🌊', '\r\n']) {
      const source = '水'.repeat(width / 2 - 2) + cut + '山\uFEFF海'.repeat(100000) + 'END-完';
      const bytes = Buffer.from('\ufeff' + source, 'utf16le');
      if (!le) bytes.swap16();
      const pages = await readAll(bytes, source, 2);
      assert.equal(pages.encoding, le ? 'UTF-16LE' : 'UTF-16BE');
      await assert.rejects(new TextPages(memory(bytes.subarray(0, -1))).get(0, signal), /UTF-16/);
    }
  }
});
test('GB18030 two- and four-byte segments keep boundaries when read and sought', async () => {
  const unit = Buffer.from([0xd6, 0xd0, 0x94, 0x39, 0xfc, 0x36, 0xce, 0xc4, 13, 10, 65]);
  for (let offset = 0; offset < 4; offset++) {
    const bytes = Buffer.alloc(unit.length * 32000 + offset, 65);
    bytes.fill(unit, offset);
    const pages = await readAll(bytes, strict(bytes, 'gb18030'));
    assert.equal(pages.encoding, 'GB18030?');
  }
});
test('ASCII first page permits an explicit read-only GB18030 retry on a later decoding error', async () => {
  const b = Buffer.alloc(width * 3, 65);
  b.fill(Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), width);
  const pages = new TextPages(memory(b));
  await pages.get(0, signal);
  await assert.rejects(pages.get(1, signal), /编码/);
  assert.equal((await readAll(b, strict(b, 'gb18030'), 0, true)).encoding, 'GB18030?');
});
test('invalid signatures and later NUL bytes stop decoding, out of range and aborted requests fail closed', async () => {
  const b = new Uint8Array(width * 2 + 1).fill(65);
  b[width + 17] = 0;
  const book = new TextPages(memory(b));
  await assert.rejects(book.get(1, signal), /第一页/);
  await book.get(0, signal);
  await assert.rejects(book.get(1, signal), /二进制/);
  for (const i of [NaN, -1, 1.5, book.total]) await assert.rejects(book.get(i, signal), /页码/);
  await assert.rejects(book.get(1, AbortSignal.abort()), /取消/);
  b.set([80, 75, 3, 4]);
  await assert.rejects(new TextPages(memory(b)).get(0, signal), /二进制/);
});
test('a sparse virtual source past 32 bits can jump to EOF and back with just three bounded reads', async () => {
  const size = 5 * 1024 * MiB + 13;
  const reads: number[][] = [];
  const pages = new TextPages({
    size,
    transport: 'generated sparse test',
    async read(start, end) {
      reads.push([start, end]);
      assert.ok(end - start <= width + 8);
      const a = new Uint8Array(end - start).fill(65);
      if (end === size) a.set(utf8.encode('END-完'), a.length - 7);
      return a;
    },
    close() {},
  });
  await pages.get(0, signal);
  const last = await pages.get(pages.total - 1, signal);
  assert.ok(last.text.endsWith('END-完'));
  assert.equal(last.end, size);
  assert.ok(reads[1][0] > 2 ** 32);
  assert.equal((await pages.get(4, signal)).start, 4 * width);
  assert.equal(reads.length, 3);
});
test('the file chooser checks name, length, cancellation and bounded File slices', async () => {
  const file = new File(['abcde'.repeat(width)], '河 流.txt');
  assert.throws(() => pickedFile(file, 'else.txt', file.size), /名称/);
  assert.throws(() => pickedFile(file, path, file.size - 1), /大小/);
  const source = pickedFile(file, path, file.size);
  assert.equal(strict(await source.read(2, 6, signal)), 'cdea');
  await assert.rejects(source.read(-1, 2, signal), /范围/);
  await assert.rejects(source.read(0, width + 9, signal), /范围/);
  await assert.rejects(source.read(0, 2, AbortSignal.abort()), /取消/);
});
test('host URI gate refuses unrelated schemes, hosts, paths, credentials and cross-origin blob URLs', () => {
  const desktopUrl = 'app://aabbccdd00112233/C:/Vault/' + encodeURI(path);
  assert.doesNotThrow(() => localResource(desktopUrl, path, 30, desktop));
  assert.doesNotThrow(() => localResource(url, path, 30, android));
  assert.doesNotThrow(() =>
    localResource(url.replace('http:', 'https:'), path, 30, {
      ...android,
      origin: 'https://localhost',
      protocol: 'https:',
    }),
  );
  for (const value of [
    desktopUrl,
    '',
    url + '#a',
    url.replace('localhost', 'user@localhost'),
    url.replace('localhost', 'localhost.example.invalid'),
    url.replace('localhost', 'localhost:8080'),
    url.replace('http:', 'https:'),
    url.replace('_capacitor_file_', '_capacitor_http_'),
    url.replace('Books', 'Other'),
    url.replace('vault', '%2F..%2F'),
    url.replace('vault', '%00'),
    'blob:https://example.invalid/id',
    'data:text/plain,abc',
    'javascript:alert(1)',
    'file:///vault/' + path,
    'https://example.invalid/' + path,
  ]) {
    assert.throws(() => localResource(value, path, 30, android), TransportError);
  }
  assert.throws(() => localResource(url, path, 30, desktop), TransportError);
  assert.throws(
    () => localResource(desktopUrl, path, 30, { ...desktop, protocol: 'https:' }),
    TransportError,
  );
});
test('Android-like 206 with bytes beyond the advertised end is cut short and cancelled', async (t) => {
  const bytes = utf8.encode('abcdefghijklmnopqrstuvwxyz');
  let cancels = 0;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (u: string, opts: RequestInit) => {
    assert.equal(u, url);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.cache, 'no-store');
    assert.equal(opts.mode, 'same-origin');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    const r = new Headers(opts.headers).get('Range')!;
    calls.push(r);
    const [start, end] = r
      .replace(/^bytes=/, '')
      .split('-')
      .map(Number);
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(bytes.slice(start));
        },
        cancel() {
          ++cancels;
        },
      }),
      { status: 206, headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.length } },
    );
  });
  const source = local(bytes.length);
  assert.equal(strict(await source.read(2, 6, signal)), 'cdef');
  assert.equal(strict(await source.read(10, 19, signal)), 'klmnopqrs');
  assert.equal(cancels, 2);
  assert.deepEqual(calls, ['bytes=2-5', 'bytes=10-18']);
});
test('sequential fallback for ambiguous 200 restarts without Range and reuses overlapping bytes', async (t) => {
  const bytes = utf8.encode('abcdefghijklmnopqrstuvwxyz');
  const calls: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_u: string, opts: RequestInit) => {
    const r = new Headers(opts.headers).get('Range');
    calls.push(r);
    if (r) return new Response('fake', { status: 200 });
    let i = 0;
    return new Response(
      new ReadableStream({
        pull(c) {
          if (i === bytes.length) return c.close();
          c.enqueue(bytes.subarray(i, i + 2));
          i += 2;
        },
      }),
      { status: 200, headers: { 'Content-Length': String(bytes.length) } },
    );
  });
  const source = local(bytes.length);
  for (const [a, b] of [
    [2, 6],
    [4, 10],
    [8, 15],
    [20, 23],
    [1, 4],
    [21, 26],
  ]) {
    assert.equal(strict(await source.read(a, b, signal)), strict(bytes.slice(a, b)));
  }
  assert.equal(source.transport, '本地顺序流');
  assert.deepEqual(calls, ['bytes=2-5', null, null]);
});
test('a buffered legacy stream cannot pin an oversized spill between turns', async (t) => {
  const size = width * 8;
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(size));
            c.close();
          },
        }),
        { status: 200 },
      ),
  );
  await assert.rejects(local(size).read(0, width, signal), /过多数据/);
});
test('response identity, unexpected partial offsets, truncation and changed lengths fail closed', async (t) => {
  let reply: Response;
  t.mock.method(globalThis, 'fetch', async () => reply);
  for (const opts of [
    { status: 206 },
    { status: 206, headers: { 'Content-Range': 'bytes 1-6/20' } },
    { status: 206, headers: { 'Content-Range': 'bytes 2-6/21' } },
    { status: 206, headers: { 'Content-Range': 'bytes 2-3/20' } },
    { status: 206, headers: { 'Content-Range': 'bytes 2-20/20' } },
    { status: 206, headers: { 'Content-Range': 'bytes 2-5/20' } },
    { status: 404 },
    { status: 200, headers: { 'Content-Range': 'bytes 2-5/20' } },
  ]) {
    reply = new Response('x', opts);
    await assert.rejects(local(20).read(2, 6, signal), TransportError);
  }
  reply = new Response('1234', { status: 206, headers: { 'Content-Range': 'bytes 2-5/20' } });
  Object.defineProperty(reply, 'redirected', { value: true });
  await assert.rejects(local(20).read(2, 6, signal), TransportError);
  reply = new Response('1234', { status: 206, headers: { 'Content-Range': 'bytes 2-5/20' } });
  Object.defineProperty(reply, 'url', { value: 'https://example.invalid/other' });
  await assert.rejects(local(20).read(2, 6, signal), TransportError);
  t.mock.restoreAll();
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('123456789', { status: 200, headers: { 'Content-Length': '9' } }),
  );
  await assert.rejects(local(20).read(2, 6, signal), /长度/);
});
test('aborting a stalled local read interrupts even an uncooperative fetch, without waiting for EOF', async (t) => {
  const ctrl = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => new Promise(() => {}));
  const source = local(20);
  const p = source.read(2, 6, ctrl.signal);
  await assert.rejects(source.read(3, 4, signal), /正在读取/);
  ctrl.abort();
  await assert.rejects(p, /取消/);
});
test('a 15-second stalled pull times out, closes its reader and permits a retry', async (t) => {
  // Replace only the timer used for the inactivity deadline.
  const native = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (cb: () => void, ms: number) =>
    native(cb, ms === 15000 ? 5 : ms),
  );
  let cancelled = false;
  const source = local(100);
  const headers = { 'Content-Range': 'bytes 0-8/100' };
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { status: 206, headers },
      ),
  );
  await assert.rejects(source.read(0, 9, signal), /没有响应/);
  assert.equal(cancelled, true);
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => new Response('read-again', { status: 206, headers }));
  assert.equal(strict(await source.read(0, 9, signal)), 'read-agai');
});
test('the desktop app resource uses only the host URI and validates the returned range', async (t) => {
  const u = 'app://f010203040506070/C:/Vault/' + encodeURI(path) + '?revision=77';
  t.mock.method(globalThis, 'fetch', async (value: string, opts: RequestInit) => {
    assert.equal(value, u);
    assert.equal(opts.mode, 'cors');
    assert.equal(new Headers(opts.headers).get('Range'), 'bytes=8-11');
    return new Response('ABCD', { status: 206, headers: { 'Content-Range': 'bytes 8-11/100' } });
  });
  const source = localResource(u, path, 100, desktop);
  assert.equal(strict(await source.read(8, 12, signal)), 'ABCD');
});
test('long static articles keep text order, HTML inertness and ancestor formatting across page turns', async () => {
  const dom = new JSDOM('<article></article>');
  const article = dom.window.document.querySelector('article')!;
  const text = 'a'.repeat(15999) + '🌊' + '中文\nA'.repeat(35000) + '结束';
  const many = '<p>X</p>'.repeat(3000);
  const ctrl = new AbortController();
  let pages = 0;
  let show!: (i: number) => void;
  await renderArticle(
    article,
    '<script>hidden</script><section><b onclick="bad()">' + text + '</b>' + many + '</section><p>END</p>',
    'x.html',
    '.obsidian',
    async () => {
      throw Error();
    },
    ctrl.signal,
    (n, display) => {
      pages = n;
      show = display;
    },
  );
  assert.ok(pages > 9);
  let joined = '';
  for (let i = 0; i < pages; i++) {
    show(i);
    const piece = article.textContent!;
    assert.ok(piece.length <= 16001 && !/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(piece));
    assert.ok(!article.querySelector('script,[onclick]'));
    if (i === 1) assert.ok(article.querySelector('section > b'));
    joined += piece;
  }
  assert.ok(joined === text + 'X'.repeat(3000) + 'END');
  show(0);
  const first = article.textContent;
  ctrl.abort();
  show(1);
  assert.equal(article.textContent, first);
  dom.window.close();
});
