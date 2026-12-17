// Never points at an existing vault. Each phase runs in a fresh Node process.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const zip = 'dist/' + manifest.id + '-' + manifest.version + '.zip';
const members = ['manifest.json', 'main.js', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.txt'];
execFileSync(process.execPath, ['scripts/package.mjs', '--verify'], { stdio: 'inherit' });
fs.mkdirSync('.test', { recursive: true });
const sandbox = fs.mkdtempSync(path.resolve('.test/install-'));
const vault = path.join(sandbox, 'vault'),
  plugins = path.join(vault, '.obsidian', 'plugins');
const folder = path.join(plugins, manifest.id);
fs.mkdirSync(plugins, { recursive: true });
const python = process.platform === 'win32' ? 'python' : 'python3';
execFileSync(python, ['tests/fixtures.py', vault]);
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const original = new Map(
  fs
    .readdirSync(vault)
    .filter((n) => !n.startsWith('.'))
    .map((n) => [n, sha(path.join(vault, n))]),
);
// Verify exact names and the checked ZIP's hash before installing in this new test vault.
const digest = sha(zip);
execFileSync(python, [
  '-c',
  'import zipfile,sys,hashlib,io\nfrom pathlib import Path\n' +
    'b=Path(sys.argv[1]).read_bytes()\nif hashlib.sha256(b).hexdigest()!=sys.argv[2]:raise ValueError("ZIP changed")\n' +
    'with zipfile.ZipFile(io.BytesIO(b)) as z:\n if z.namelist()!=sys.argv[4:]:raise ValueError("ZIP paths")\n z.extractall(sys.argv[3])',
  zip,
  digest,
  plugins,
  ...members.map((n) => manifest.id + '/' + n),
]);
const entry = path.join(sandbox, 'smoke.cjs');
await build({
  entryPoints: ['tests/smoke.ts'],
  platform: 'node',
  bundle: true,
  packages: 'external',
  format: 'cjs',
  outfile: entry,
});
function stage(phase) {
  execFileSync(process.execPath, [entry, vault, phase], { stdio: 'inherit' });
  for (const [name, hash] of original) assert.equal(sha(path.join(vault, name)), hash);
}
stage('enabled');
stage('disabled-after-restart');
stage('enabled-after-restart');
for (const name of members) {
  const file = path.join(folder, name);
  assert.equal(sha(file), sha(path.join('dist', manifest.id, name)));
  fs.unlinkSync(file);
}
fs.rmdirSync(folder);
stage('uninstalled');
console.log(
  JSON.stringify({ sha256: digest, unchanged: original.size, removedOnly: members, host: 'test double' }),
);
