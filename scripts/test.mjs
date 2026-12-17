import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
fs.mkdirSync('.test', { recursive: true });
const work = fs.mkdtempSync(path.resolve('.test/run-'));
const input = path.join(work, 'input');
execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['tests/fixtures.py', input], {
  stdio: 'inherit',
});
const files = ['tests/core.test.ts', 'tests/entry.test.ts', 'tests/pages.test.ts'];
const tests = files.map((f) => path.join(work, path.basename(f, '.ts') + '.cjs'));
await build({
  entryPoints: files,
  outdir: work,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  packages: 'external',
  sourcemap: 'inline',
});
execFileSync(process.execPath, ['--test', '--test-reporter=tap', ...tests], {
  stdio: 'inherit',
  env: { ...process.env, QF_INPUT: input, QF_RUN: work },
});
