// A canonical ZIP with fixed timestamps, fixed order and a pinned JS compressor.
// A second, independent parser (Python zipfile) checks every member's bytes.
import { deflateRaw } from 'pako';
import { crc32 } from 'node:zlib';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const { id, version, minAppVersion, isDesktopOnly } = json('manifest.json');
const pkg = json('package.json');
assert.equal(id, pkg.name);
assert.equal(version, pkg.version);
assert.equal(json('versions.json')[version], minAppVersion);
assert.equal(isDesktopOnly, false);
assert.match(id, /^[a-z][a-z0-9-]+$/);
assert.match(version, /^\d+\.\d+\.\d+$/);
const files = ['manifest.json', 'main.js', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.txt'];
const target = 'dist/' + id + '-' + version + '.zip';
const dir = 'dist/' + id;
const stream = [],
  index = [];
let offset = 0;
for (const file of files) {
  const name = Buffer.from(id + '/' + file),
    data = fs.readFileSync(dir + '/' + file);
  if (file !== 'main.js') assert.deepEqual(data, fs.readFileSync(file));
  assert.ok(data.length > 0 && data.length < 5 * 1024 * 1024);
  const raw = deflateRaw(new Uint8Array(data), { level: 9 });
  const header = Buffer.alloc(30),
    record = Buffer.alloc(46);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(0x21, 12);
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(raw.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  record.writeUInt32LE(0x02014b50, 0);
  record.writeUInt16LE(0x0314, 4);
  header.copy(record, 6, 4, 30);
  record.writeUInt32LE(0o100644 * 65536, 38);
  record.writeUInt32LE(offset, 42);
  stream.push(header, name, raw);
  index.push(record, name);
  offset += header.length + name.length + raw.length;
}
const central = Buffer.concat(index),
  end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);
const bytes = Buffer.concat([...stream, central, end]);
assert.ok(bytes.length < 5 * 1024 * 1024, 'mobile installation ZIP exceeds 5 MiB');
const hash = createHash('sha256').update(bytes).digest('hex');
const checksum = hash + '  ' + id + '-' + version + '.zip\n';
if (process.argv.includes('--verify')) {
  assert.ok(fs.readFileSync(target).equals(bytes), 'ZIP differs from the current build');
  assert.equal(fs.readFileSync(target + '.sha256', 'utf8'), checksum);
} else {
  fs.writeFileSync(target, bytes);
  fs.writeFileSync(target + '.sha256', checksum);
}
execFileSync(
  process.platform === 'win32' ? 'python' : 'python3',
  ['scripts/verify.py', target, id, ...files],
  { stdio: 'inherit' },
);
console.log(JSON.stringify({ file: target, size: bytes.length, sha256: hash, verified: true }));
