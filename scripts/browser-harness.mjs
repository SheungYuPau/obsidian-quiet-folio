// Prepare a private, offline browser test for the exact installed bundle. No web server is used.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const target = process.argv[2] || '.test/browser';
const install = process.argv[3] || 'dist/quiet-folio';
fs.mkdirSync(target, { recursive: true });
const input = path.join(target, 'samples');
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['tests/fixtures.py', input]);
const host = (
  await build({
    entryPoints: ['tests/host.ts'],
    format: 'iife',
    globalName: 'QFTest',
    bundle: true,
    platform: 'browser',
    write: false,
  })
).outputFiles[0].text;
const data = Object.fromEntries(
  fs.readdirSync(input).map((f) => [f, fs.readFileSync(path.join(input, f)).toString('base64')]),
);
fs.writeFileSync(path.join(target, 'host.js'), host);
fs.writeFileSync(path.join(target, 'fixtures.json'), JSON.stringify(data));
for (const f of ['main.js', 'manifest.json', 'styles.css'])
  fs.copyFileSync(path.join(install, f), path.join(target, f));
