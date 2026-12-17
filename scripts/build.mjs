import { build } from 'esbuild';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const manifest = JSON.parse(fs.readFileSync('manifest.json'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const wasm = fs.readFileSync('vendor/decoder.wasm');
assert.equal(
  hash(wasm),
  '19d036947a119703389716ec7b6476473a3758431479204beb493d66ecfb6898',
  'Decoder SHA-256 mismatch',
);
const imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
assert.ok(
  imports.every(
    (i) =>
      i.module === 'wasi_snapshot_preview1' &&
      ['environ_get', 'environ_sizes_get', 'fd_write', 'poll_oneoff', 'proc_exit'].includes(i.name),
  ),
);
const shared = {
  bundle: true,
  platform: 'browser',
  target: 'es2020',
  charset: 'utf8',
  write: false,
  metafile: true,
  minify: true,
  legalComments: 'none',
};
const worker = await build({
  ...shared,
  entryPoints: ['src/worker.ts'],
  format: 'iife',
  loader: { '.wasm': 'binary' },
});
const app = await build({
  ...shared,
  entryPoints: ['src/main.ts'],
  format: 'cjs',
  external: ['obsidian'],
  define: { QF_WORKER: JSON.stringify(worker.outputFiles[0].text) },
});
const js = app.outputFiles[0].text;
assert.deepEqual(
  Array.from(new Set(Object.values(app.metafile.outputs).flatMap((o) => o.imports.map((i) => i.path)))),
  ['obsidian'],
);
assert.doesNotMatch(
  js,
  /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|eval|require\(["'](?:node:|fs|electron|path))\s*\(/,
);
// Only the local-resource transport may read a host-generated URI.
assert.equal((js.match(/\bfetch\s*\(/g) ?? []).length, 1);
for (const f of fs.readdirSync('src').filter((f) => f.endsWith('.ts'))) {
  const source = fs.readFileSync('src/' + f, 'utf8');
  assert.equal((source.match(/\bfetch\s*\(/g) ?? []).length, f === 'local.ts' ? 1 : 0);
  if (f === 'local.ts')
    for (const word of [
      "redirect: 'error'",
      "credentials: 'omit'",
      "referrerPolicy: 'no-referrer'",
      '/_capacitor_file_/',
    ])
      assert.ok(source.includes(word), word);
}
assert.doesNotMatch(js, /\b(?:require|import)\(["'](?!obsidian["'])/);
assert.doesNotMatch(js, /\.innerHTML\s*=|\.outerHTML\s*=|\.insertAdjacentHTML\s*\(/);
const dir = 'dist/' + manifest.id;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(dir + '/main.js', js);
for (const name of ['styles.css', 'manifest.json', 'LICENSE', 'THIRD_PARTY_NOTICES.txt'])
  fs.copyFileSync(name, dir + '/' + name);
console.log(
  JSON.stringify({
    id: manifest.id,
    version: manifest.version,
    bytes: Buffer.byteLength(js),
    sha256: hash(js),
    workerWasm: hash(wasm),
    external: ['obsidian'],
  }),
);
