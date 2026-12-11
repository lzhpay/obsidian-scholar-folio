import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// Export the reviewable public file set, including staged new fixtures; no .git or node_modules.
const root = resolve(import.meta.dirname, '..');
const destination = mkdtempSync(join(tmpdir(), 'scholar-folio-standalone-'));
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
for (const path of files) {
 if (path.startsWith('reports/') && !['reports/OFFLINE_TEST_REPORT.md', 'reports/AI_TEST_REPORT.md', 'reports/AI_CONFIG_TEST_REPORT.md', 'reports/ABSTRACT_TEST_REPORT.md', 'reports/RELEASE_TEST_REPORT.md'].includes(path)) continue;
 const target = join(destination, path); mkdirSync(dirname(target), { recursive: true });
 writeFileSync(target, readFileSync(join(root, path)));
}
const steps = [];
for (const args of [['ci'], ['run', 'typecheck'], ['run', 'build'], ['test'], ['run', 'lint']]) {
 // Every command argument is fixed above; avoid shell:true argument concatenation.
 const result = process.platform === 'win32'
  ? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], { cwd: destination, encoding: 'utf8', timeout: 180000 })
  : spawnSync('npm', args, { cwd: destination, encoding: 'utf8', timeout: 180000 });
 const output = (result.stdout ?? '') + (result.stderr ?? '');
 steps.push({ command: `npm ${args.join(' ')}`, status: result.status, output });
 console.log(`${steps.at(-1).command}: ${result.status === 0 ? 'passed' : 'FAILED'}`);
 writeFileSync(join(root, 'reports/current-standalone.json'), JSON.stringify({ destination, steps }, null, 2) + '\n');
 assert.equal(result.status, 0, output);
 if (args[0] === 'test') { assert.match(output, /(?:pass|# pass) 170\b/); assert.match(output, /(?:skipped|# skipped) 0\b/); }
}
console.log(`Independent npm ci/build/test/lint completed in ${destination}`);
