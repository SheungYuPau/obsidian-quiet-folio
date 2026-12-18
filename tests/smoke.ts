import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { host } from './host';
const [, , vault, phase] = process.argv;
const dir = path.join(vault, '.obsidian/plugins/quiet-folio');
const samples = [
  'native.md',
  'coast.png',
  'daily.log',
  'release.sha256',
  'release.sha256sum',
  'walk.html',
  'coast.docx',
  'travel.zip',
];
const data = Object.fromEntries(
  samples.map((k) => [k, new Uint8Array(fs.readFileSync(path.join(vault, k)))]),
);
const dom = new JSDOM('<div id="surface"></div>');
const h = host(dom.window.document, data, undefined, ['md', 'png', 'pdf', 'txt']);
const original = [...h.registry.entries()];
assert.equal(fs.existsSync(dir), phase !== 'uninstalled');
async function run() {
  if (phase.startsWith('enabled')) {
    const m = { exports: {} as any };
    const code = fs.readFileSync(path.join(dir, 'main.js'), 'utf8');
    Function(
      'module',
      'exports',
      'require',
      code,
    )(m, m.exports, (name: string) => {
      assert.equal(name, 'obsidian');
      return h.api;
    });
    h.mount(m.exports.default ?? m.exports);
    assert.equal(h.registry.get('txt'), 'existing-txt');
    assert.equal(h.registry.get('md'), 'existing-md');
    for (const file of samples.slice(2)) {
      const leaf = await h.direct(file);
      assert.equal(dom.window.document.querySelectorAll('.qf-root').length, 1);
      assert.ok(!dom.window.document.querySelector('.qf-alert'));
      if (file.includes('.sha256')) {
        assert.equal(
          dom.window.document.querySelector('.qf-raw')?.textContent,
          new TextDecoder().decode(data[file]),
        );
        assert.equal(h.registry.get(file.split('.').pop()!), 'quiet-folio-view');
      }
      if (file !== 'travel.zip') leaf.detach();
    }
    assert.equal(h.writes.length, 0);
    h.unmount();
  }
  assert.equal(h.workspace.leaves.size, 0);
  assert.equal(h.views.size, 0);
  assert.equal(h.commands.size, 0);
  assert.deepEqual([...h.registry.entries()], original);
  assert.equal(h.vault.getFiles().length, samples.length);
  assert.equal(dom.window.document.querySelectorAll('.qf-root').length, 0);
  dom.window.close();
  console.log(phase, 'OK: clean registry, no extra writes (Node API double)');
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
