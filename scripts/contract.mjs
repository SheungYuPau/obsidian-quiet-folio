// Sync the technical limits and extension list from production code into capabilities.json.
// Native platform sign-off is a human review step, never inferred from a passing test run.
import { build } from 'esbuild';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const { outputFiles } = await build({
  entryPoints: ['src/safety.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});
const api = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);
const { LIMIT, registered, textExtensions, archiveExtensions, htmlExtensions } = api;
assert.equal(registered.length, new Set(registered).size);
assert.ok(registered.every((e) => api.canChoose('x.' + e) && api.kind('x.' + e) !== 'unsupported'));
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.equal(pkg.version, manifest.version);
assert.equal(pkg.name, manifest.id);
assert.equal(manifest.isDesktopOnly, false);
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
assert.equal(lock.version, manifest.version);
assert.equal(lock.packages[''].version, manifest.version);
const versions = JSON.parse(fs.readFileSync('versions.json', 'utf8'));
assert.equal(versions['1.0.0'], '1.8.0');
assert.equal(versions['1.1.0'], '1.8.0');
assert.ok(fs.readFileSync('CHANGELOG.md', 'utf8').includes('## ' + manifest.version));
assert.equal(LIMIT.pageAfter, LIMIT.html);
assert.ok(LIMIT.textEdit >= LIMIT.pageAfter);
assert.equal(versions[manifest.version], manifest.minAppVersion);
for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
  assert.match(version, /^\d+\.\d+\.\d+$/, 'use an exact version: ' + name);
  if (name in pkg.dependencies)
    assert.ok(
      fs.readFileSync('THIRD_PARTY_NOTICES.txt', 'utf8').includes(name + ' ' + version),
      'missing notice: ' + name,
    );
}
const contract = {
  id: manifest.id,
  version: manifest.version,
  minAppVersion: manifest.minAppVersion,
  defaults: {
    open: 'read-only',
    externalNetwork: false,
    localRead: 'host-generated-local-resource-or-user-selected-file',
    overwriteExistingExtraction: false,
    docx: 'copy-only',
    nativeViewsClaimed: false,
  },
  limits: { ...LIMIT, textReadTotalBytes: null },
  pagedReading: {
    appliesAboveBytes: LIMIT.pageAfter,
    sourcePageBytes: LIMIT.pageBytes,
    maxSliceBytes: LIMIT.pageBytes + 8,
    routes: [
      'local-range',
      'local-sequential-stream',
      'checked-small-text-buffer',
      'read-only-file-picker',
    ],
    navigation: ['previous', 'next', 'jump'],
    text: 'until-eof-subject-to-readable-local-source-and-decoding',
    html: 'inert-opening-excerpt-and-full-paged-source',
    editRequires: 'fresh-complete-validated-vault-snapshot',
    pickerCanWrite: false,
  },
  sourceDisplay: {
    mode: 'offline-lexical-colour-or-plain-text',
    editor: 'native-textarea',
    executesSource: false,
    checksumFiles: 'plain-text-only',
  },
  externalHtml: {
    automatic: false,
    transfer: 'user-confirmed-single-original-via-host-default-application',
    pickerSnapshots: false,
    externalNetworkControlledByPlugin: false,
  },
  extensions: {
    plain: textExtensions,
    html: htmlExtensions,
    archive: archiveExtensions,
    office: ['docx'],
    unknown: 'explicit-command-or-file-menu',
  },
  formats: [
    [
      'text',
      'source-without-total-size-ceiling',
      'utf8-original-with-backup-or-copy / utf16-bom-copy / tentative-gb18030-read-only',
      'none',
    ],
    ['html', 'inert-article-or-excerpt-with-paged-source', 'source-within-html-budget', 'none'],
    ['docx', 'body-and-table-text', 'single-simple-paragraph-into-copy', 'none'],
    ['zip', 'listing', 'none', 'stored / deflate'],
    ['tar / tgz / tar.gz / gz', 'listing', 'none', 'regular-files-and-directories'],
    ['rar', 'listing', 'none', 'limited-rar4-rar5-crc32-worker-wasm'],
    ['7z', 'listing', 'none', 'limited-worker-wasm'],
  ].map(([group, read, write, extract]) => ({ group, read, write, extract })),
  platforms: [
    { name: 'Android / phone', state: 'unverified' },
    { name: 'Android / HONOR Pad 9', state: 'unverified' },
    { name: 'Windows', state: 'unverified' },
    { name: 'Linux / Obsidian 1.15.1', state: 'prior-launch-blocked' },
    { name: 'Chromium 154', state: 'simulated-host-touch' },
    { name: 'Node.js 24', state: 'simulated-host-disk' },
  ],
};
const json = JSON.stringify(contract, null, 2) + '\n';
const update = process.argv.includes('--update');
if (update) fs.writeFileSync('capabilities.json', json);
else
  assert.equal(
    fs.readFileSync('capabilities.json', 'utf8'),
    json,
    'run node scripts/contract.mjs --update after review',
  );
const meanings = {
  unverified: ['No native run', '实机未验证'],
  'prior-launch-blocked': [
    `Previous launch blocked before plugin load. No ${manifest.version} run`,
    `此前未能启动，${manifest.version} 未验证`,
  ],
  'simulated-host-touch': ['Touch viewport with an API test double', '触控视口与模拟宿主'],
  'simulated-host-disk': ['API test double with temporary disk files', '模拟宿主与临时磁盘文件'],
};
for (const [i, name] of ['README.md', 'README.zh-CN.md'].entries()) {
  const begin = '<!-- validation:start -->',
    end = '<!-- validation:end -->';
  const current = fs.readFileSync(name, 'utf8');
  assert.ok(current.includes(begin) && current.includes(end));
  const table = [
    begin,
    i === 0 ? '| Target | Evidence |' : '| 环境 | 验证状态 |',
    '| --- | --- |',
    ...contract.platforms.map((p) => '| ' + p.name + ' | ' + meanings[p.state][i] + ' |'),
    end,
  ].join('\n');
  const expected = current.replace(/<!-- validation:start -->[\s\S]*?<!-- validation:end -->/, table);
  if (update) fs.writeFileSync(name, expected);
  else assert.equal(current, expected, 'validation table drift: ' + name);
  assert.ok(
    current.includes(manifest.id + '-' + manifest.version + '.zip') &&
      current.includes(manifest.minAppVersion),
  );
}
console.log(
  'Checked manifest, versions, direct dependencies, notices, capabilities and bilingual platform matrix.',
);
