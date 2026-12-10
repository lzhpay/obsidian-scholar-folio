import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const commandMap = {
 'search-papers': 'search-papers', 'create-paper-note-from-doi': 'search-papers',
 'refresh-current-note': 'refresh-current-note', 'refresh-current-journal-metrics': 'refresh-current-note',
 'batch-refresh-all': 'batch-refresh-all', 'batch-refresh-journal-metrics': 'batch-refresh-all',
 'download-current-pdf': 'download-current-pdf', 'link-current-pdf': 'download-current-pdf', 'create-library-base': 'create-library-base',
};

export function migrateHotkeys(original) {
 const result = structuredClone(original), migrated = [], manual = [];
 for (const [key, bindings] of Object.entries(original)) {
  const [plugin, command] = key.split(':');
  if (!['easy-paper', 'easy-paper-stage1', 'scholar-folio'].includes(plugin)) continue;
  const target = commandMap[command];
  if (!target) { manual.push(key); continue; }
  const next = `scholar-folio:${target}`;
  if (key === next) continue;
  const merged = [...(result[next] ?? []), ...bindings];
  result[next] = [...new Map(merged.map(b => [JSON.stringify(b), b])).values()];
  delete result[key]; migrated.push({ from: key, to: next });
 }
 return { result, migrated, manual };
}

const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');

export function installProduction({ repo, vault, backupRoot, apply = false }) {
 repo = realpathSync(repo); vault = realpathSync(vault);
 const config = join(vault, '.obsidian');
 assert.ok(existsSync(config) && statSync(config).isDirectory(), 'Existing .obsidian is required; never create a guessed config directory');
 assert.equal(realpathSync(config), config, 'Refuse redirected config directory');
 const manifest = JSON.parse(readFileSync(join(repo, 'manifest.json')));
 assert.equal(manifest.id, 'scholar-folio');
 const plugins = join(config, 'plugins'); assert.ok(existsSync(plugins));
 const known = [];
 for (const folder of readdirSync(plugins)) {
  const path = join(plugins, folder, 'manifest.json'); if (!existsSync(path)) continue;
  const m = JSON.parse(readFileSync(path));
  if (['easy-paper', 'easy-paper-stage1', manifest.id].includes(m.id)) {
   assert.equal(folder, m.id, 'Conflicting plugin ID in another folder; manual resolution required');
   assert.equal(m.author, manifest.author, 'Unexpected author; refuse overwriting unrelated plugin');
   assert.equal(realpathSync(join(plugins, folder)), join(plugins, folder), 'Refuse redirected plugin directory');
   known.push(folder);
  }
 }
 const destination = join(plugins, manifest.id), enabledPath = join(config, 'community-plugins.json');
 const enabledText = readFileSync(enabledPath, 'utf8'), enabled = JSON.parse(enabledText); assert.ok(Array.isArray(enabled));
 const hotkeyPath = join(config, 'hotkeys.json'), hotkeyText = existsSync(hotkeyPath) ? readFileSync(hotkeyPath, 'utf8') : null;
 const hotkeys = migrateHotkeys(hotkeyText ? JSON.parse(hotkeyText) : {});
 const source = known.includes('easy-paper-stage1') ? 'easy-paper-stage1' : known.includes('easy-paper') ? 'easy-paper' : null;
 const artifacts = { 'main.js': 'main.js', 'manifest.json': 'manifest.json', 'styles.css': 'styles.css', LICENSE: 'LICENSE', 'LICENSE.paper-finder': 'src/paper-finder/LICENSE', 'THIRD_PARTY_NOTICES.md': 'THIRD_PARTY_NOTICES.md' };
 for (const path of Object.values(artifacts)) assert.ok(existsSync(join(repo, path)));
 const plan = { version: manifest.version, destination, oldPlugins: known.filter(id => id !== manifest.id), settingsCopiedFrom: !existsSync(join(destination, 'data.json')) && source && existsSync(join(plugins, source, 'data.json')) ? source : null, migratedHotkeys: hotkeys.migrated, manualHotkeys: hotkeys.manual };
 if (!apply) return plan;
 const backup = resolve(backupRoot, `scholar-folio-${Date.now()}`);
 assert.ok(backup.toLowerCase() !== vault.toLowerCase() && !backup.toLowerCase().startsWith(vault.toLowerCase() + '\\') && !backup.toLowerCase().startsWith(vault.toLowerCase() + '/'), 'Backup must stay outside vault');
 mkdirSync(backup, { recursive: true });
 for (const id of known) cpSync(join(plugins, id), join(backup, id), { recursive: true, errorOnExist: true, force: false });
 copyFileSync(enabledPath, join(backup, 'community-plugins.json'));
 if (hotkeyText !== null) copyFileSync(hotkeyPath, join(backup, 'hotkeys.json'));
 // data.json is an opaque file: no parsing, logging, or credential inspection.
 mkdirSync(destination, { recursive: true });
 if (plan.settingsCopiedFrom) copyFileSync(join(plugins, plan.settingsCopiedFrom, 'data.json'), join(destination, 'data.json'));
 const hashes = {};
 for (const [name, path] of Object.entries(artifacts)) { copyFileSync(join(repo, path), join(destination, name)); hashes[name] = digest(join(destination, name)); assert.equal(hashes[name], digest(join(repo, path))); }
 // Abort before changing live enablement if Obsidian saved config since the snapshot.
 assert.equal(readFileSync(enabledPath, 'utf8'), enabledText, 'Obsidian changed enablement; stop and reload normally');
 if (hotkeyText !== null) assert.equal(readFileSync(hotkeyPath, 'utf8'), hotkeyText, 'Obsidian changed shortcuts; stop and reload normally');
 const nextEnabled = enabled.filter(id => !['easy-paper', 'easy-paper-stage1', manifest.id].includes(id));
 const position = enabled.findIndex(id => ['easy-paper', 'easy-paper-stage1', manifest.id].includes(id));
 nextEnabled.splice(position < 0 ? nextEnabled.length : position, 0, manifest.id);
 writeFileSync(enabledPath, JSON.stringify(nextEnabled, null, 2) + '\n');
 if (hotkeys.migrated.length) writeFileSync(hotkeyPath, JSON.stringify(hotkeys.result, null, 2) + '\n');
 const result = { ...plan, backup, hashes, configuration: 'data.json copied byte-for-byte if needed; no contents read', reloadRequired: true };
 writeFileSync(join(backup, 'installation.json'), JSON.stringify(result, null, 2) + '\n');
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 const argument = name => { const index = process.argv.indexOf(name); return index < 0 ? undefined : process.argv[index + 1]; };
 const vault = argument('--vault'), backupRoot = argument('--backup');
 assert.ok(vault && backupRoot, 'Specify --vault <existing-vault> and --backup <private-directory-outside-vault>');
 console.log(JSON.stringify(installProduction({ repo: resolve(import.meta.dirname, '..'), vault, backupRoot, apply: process.argv.includes('--apply') }), null, 2));
}
