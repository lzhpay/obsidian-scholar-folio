import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'));
assert.equal(pkg.version, manifest.version); assert.equal(versions[manifest.version], manifest.minAppVersion);
const destination = join(root, 'dist', `release-${manifest.version}`);
mkdirSync(destination, { recursive: true });
const files = { 'main.js': 'main.js', 'manifest.json': 'manifest.json', 'styles.css': 'styles.css', LICENSE: 'LICENSE', 'LICENSE.paper-finder': 'src/paper-finder/LICENSE', 'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md' };
const sums = [];
for (const [name, source] of Object.entries(files)) {
 const bytes = readFileSync(join(root, source));
 copyFileSync(join(root, source), join(destination, name));
 sums.push(`${createHash('sha256').update(bytes).digest('hex')}  ${name}`);
}
writeFileSync(join(destination, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`Prepared ${Object.keys(files).length} release files: ${destination}`);
