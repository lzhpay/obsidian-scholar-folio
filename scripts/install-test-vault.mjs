import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const repo = resolve(import.meta.dirname, '..');
const selectedVault = process.env.SCHOLAR_FOLIO_TEST_VAULT;
assert.ok(selectedVault, 'Set SCHOLAR_FOLIO_TEST_VAULT to an existing disposable test vault');
const vault = resolve(selectedVault);
assert.ok(existsSync(join(vault, '.scholar-folio-test-vault')), 'Disposable vault marker is required');
assert.ok(existsSync(vault), 'The authorised test vault must already exist');
const manifest = JSON.parse(readFileSync(join(repo, 'manifest.json'), 'utf8'));
assert.equal(manifest.id, 'scholar-folio'); assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.equal(manifest.version, JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version);
assert.equal(JSON.parse(readFileSync(join(repo, 'versions.json'), 'utf8'))[manifest.version], manifest.minAppVersion);
const destination = join(vault, '.obsidian/plugins', manifest.id);
mkdirSync(destination, { recursive: true });
const backup = join(repo, 'dist', `installation-backup-${Date.now()}`); mkdirSync(backup, { recursive: true });
const artifacts = ['main.js', 'manifest.json', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.md'];
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const result = { version: manifest.version, id: manifest.id, vault, destination, files: [], configCreated: false, desktopAcceptance: '待验收', onlineAcceptance: '待验收' };
for (const name of [...artifacts, 'LICENSE.paper-finder']) {
	const source = name === 'LICENSE.paper-finder' ? join(repo, 'src/paper-finder/LICENSE') : join(repo, name);
	const target = join(destination, name);
	if (existsSync(target) && !existsSync(join(backup, name))) copyFileSync(target, join(backup, name), constants.COPYFILE_EXCL);
	copyFileSync(source, target);
	assert.equal(hash(source), hash(target)); result.files.push({ name, sha256: hash(target) });
}
// No data.json, templates, Base files or community plugin configuration is read or written.
mkdirSync(join(repo, 'reports'), { recursive: true });
writeFileSync(join(repo, 'reports/test-vault-installation.json'), JSON.stringify(result, null, 2) + '\n');
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
