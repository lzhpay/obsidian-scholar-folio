import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harness, PDF_BYTES } from './obsidian-stub.mjs';
import { installProduction, migrateHotkeys } from '../scripts/install-production.mjs';

const A = '10.1234/workflow', secret = 'synthetic-offline-fixture';
const metadata = { doi: A, title: 'Fixture paper', publication_year: 2024, authorships: [{ author: { display_name: 'Ada Example' } }], primary_location: { source: { display_name: 'Fixture Journal', issn_l: '1234-567X', host_organization_name: 'Publisher' }, landing_page_url: 'https://publisher.test/article' }, type: 'article', cited_by_count: 0, best_oa_location: { pdf_url: 'https://pdf.test/file' } };
const rank = (all = { sciif: '5.2', sci: 'Q2', sciUp: '2区' }) => ({ status: 200, json: { code: 200, msg: '查询成功', data: { officialRank: { all } } } });
const route = url => url.hostname === 'api.openalex.org' ? { status: 200, json: url.pathname === '/works' ? { results: [metadata] } : metadata } : url.hostname === 'www.easyscholar.cc' ? rank() : { status: 200, headers: { 'content-type': 'application/pdf' }, arrayBuffer: PDF_BYTES };
const pause = () => new Promise(r => setTimeout(r, 5));
async function until(predicate) { for (let i = 0; i < 200 && !predicate(); i++) await pause(); assert.ok(predicate()); }
async function env(extra = {}) { const e = harness(extra.route ?? route, { settings: { pdfMode: 'never', easyScholarSecretId: 'test', searchAsYouType: false, searchSources: { openalex: true, arxiv: false, crossref: false, inspire: false, semanticscholar: false }, ...extra.settings }, secrets: { test: secret } }); await e.plugin.onload(); return e; }
const note = e => [...e.files.values()].find(f => f.extension === 'md' && f.path.startsWith('论文/'));
const find = (modal, text) => modal.contentEl.findAll(el => el.text === text)[0];

test('final: five original commands retain canonical IDs, two opt-in AI commands are context checked', async () => {
 const e = await env(); assert.deepEqual([...e.commands.keys()].sort(), ['search-papers', 'refresh-current-note', 'batch-refresh-all', 'download-current-pdf', 'create-library-base', 'ai-summarize-current', 'ai-summarize-batch'].sort());
 assert.deepEqual([...e.commands.values()].slice(0, 5).map(c => c.name), ['检索与导入文献', '批量更新文献信息', '创建文献总表', '更新当前文献信息', '管理当前文献 PDF']);
 assert.equal(e.commands.get('ai-summarize-current').checkCallback(true), false); assert.equal(e.commands.get('ai-summarize-batch').checkCallback(true), false);
 assert.equal(e.commands.get('refresh-current-note').checkCallback(true), false);
 e.app.activeFile = e.note('论文/a.md', { doi: A }); assert.equal(e.commands.get('refresh-current-note').checkCallback(true), true); assert.equal(e.modal.length, 0);
 e.commands.get('refresh-current-note').checkCallback(false); assert.equal(e.modal.at(-1).title, '更新当前文献信息');
});

for (const query of ['Fixture title', 'fixture keywords', A, `https://doi.org/${A}`]) test(`final: unified confirmed import ${query} queries metrics only after creation`, async () => {
 const e = await env(); e.commands.get('search-papers').callback(); const m = e.modal.at(-1), input = m.contentEl.findAll(x => x.tag === 'input')[0]; input.value = query; input.events.keydown({ key: 'Enter', preventDefault() {} });
 await until(() => m.contentEl.findAll(x => x.cls === 'eps1-candidate').length); assert.equal(e.calls.some(u => u.hostname.includes('easyscholar')), false); assert.equal(note(e), undefined);
 m.contentEl.findAll(x => x.cls === 'eps1-candidate')[0].onclick(); find(m, '导入选中论文').onclick();
 await until(() => note(e) && e.readFm(note(e)).impact_factor === 5.2); assert.equal(e.readFm(note(e)).sci_quartile, 'Q2'); assert.equal(e.readFm(note(e)).metric_year, null);
});

test('final: pending metrics never blocks note creation or PDF, and edits to new metrics survive', async () => {
 let finish; const e = await env({ settings: { pdfMode: 'auto' }, route: url => url.hostname.includes('easyscholar') ? new Promise(r => { finish = r; }) : route(url) });
 const work = e.plugin.createPaperNote(A); await until(() => finish && note(e) && e.readFm(note(e)).pdf);
 const f = note(e); f.content = f.content.replace('impact_factor: null', 'impact_factor: 99'); finish(rank()); await work;
 assert.equal(e.readFm(f).impact_factor, 99); assert.ok(e.readFm(f).pdf); assert.equal(e.readFm(f).thoughts, null);
});

test('final: missing credentials, 429, invalid credentials, no match and network failure preserve created notes with useful notices', async () => {
 for (const variant of ['unconfigured', 'limit', 'credential', 'missing', 'network']) {
  const e = await env({ settings: variant === 'unconfigured' ? { easyScholarSecretId: '' } : {}, route: url => {
   if (!url.hostname.includes('easyscholar')) return route(url);
   if (variant === 'network') throw Error('synthetic failure');
   return variant === 'missing' ? rank({}) : { status: variant === 'limit' ? 429 : 401 };
  } }); await e.plugin.createPaperNote(A); assert.ok(note(e)); assert.equal(e.readFm(note(e)).impact_factor, null);
  assert.ok(e.notices.some(t => /密钥|限流|未返回|查询失败/.test(t)), variant);
 }
});

test('final: import uses ISSN fallback, numeric metrics, Chinese auxiliary names and no default publisher/type/citations', async () => {
 const e = await env({ route: url => url.hostname.includes('easyscholar') ? url.searchParams.get('publicationName') === '1234-567X' ? rank() : rank({}) : route(url) });
 await e.plugin.createPaperNote(A); const fm = e.readFm(note(e)); assert.equal(fm.impact_factor, 5.2); assert.equal(fm.ISSN, '1234-567X'); assert.equal(fm.PDF下载地址, 'https://pdf.test/file'); assert.equal(fm.url, 'https://publisher.test/article'); assert.equal(fm.类型, '学术文献');
 for (const key of ['publisher', 'type', 'cited_by', 'issn', 'pdf_url']) assert.ok(!(key in fm)); assert.deepEqual(fm.tags, ['paper']);
});

test('final: explicitly requested auxiliary fields remain typed, distinct, and never acquire duplicate English aliases', async () => {
 const e = await env({ settings: { templatePath: 'template.md' } });
 e.binary('template.md', '---\n类型: 学术文献\n论文类型:\n出版社:\n引用次数:\nISSN:\nPDF下载地址:\n---\n{{title}}'); await e.plugin.createPaperNote(A); const fm = e.readFm(note(e));
 assert.equal(fm.论文类型, 'article'); assert.equal(fm.引用次数, 0); assert.equal(fm.出版社, 'Publisher'); assert.equal(fm.类型, '学术文献'); for (const k of ['type', 'cited_by', 'publisher', 'issn', 'pdf_url']) assert.ok(!(k in fm));
});

test('final: update window can select metadata alone and forces an unchanged DOI refresh without metrics', async () => {
 const e = await env(); const f = e.note('论文/a.md', { doi: A, thoughts: 'Personal', status: 'reading', impact_factor: 7 }); e.plugin.settings.sourceDoiMap[f.path] = A; e.app.activeFile = f;
 e.commands.get('refresh-current-note').checkCallback(false); const m = e.modal.at(-1); assert.equal(m.selection.metadata, true); assert.equal(m.selection.metrics, true);
 m.contentEl.findAll(x => x.attrs.type === 'checkbox')[1].onchange(false); await find(m, '确认更新').onclick();
 assert.equal(e.calls.some(u => u.hostname.includes('easyscholar')), false); assert.equal(e.readFm(f).title, 'Fixture paper'); assert.equal(e.readFm(f).thoughts, 'Personal'); assert.equal(e.readFm(f).impact_factor, 7); assert.match(f.content, /Personal reading notes/);
});

test('final: missing-only batch previews count, confirms, queries a journal once, and skips complete metrics', async () => {
 const e = await env(); e.note('论文/a.md', { journal: 'Fixture' }); e.note('论文/b.md', { journal: 'Fixture' }); const complete = e.note('论文/c.md', { journal: 'Fixture', impact_factor: 1, sci_quartile: 'Q1', cas_quartile: '1区' }); const before = complete.content;
 e.commands.get('batch-refresh-all').callback(); const m = e.modal.at(-1);
 m.contentEl.findAll(x => x.attrs.type === 'checkbox')[0].onchange(false); m.contentEl.findAll(x => x.tag === 'select')[0].onchange('missing'); assert.equal(m.targets().length, 2); assert.equal(e.calls.length, 0);
 await find(m, '确认更新').onclick(); assert.equal(e.calls.length, 1); assert.equal(complete.content, before); assert.ok(m.contentEl.findAll(x => /完成：更新 2/.test(x.text)).length);
});

test('final: metadata and metric updates recover independently if one branch fails', async () => {
 const e = await env({ route: url => url.hostname.includes('easyscholar') ? rank() : { status: 500 } }); const f = e.note('论文/a.md', { doi: A, journal: 'Fixture', thoughts: 'Mine' }); e.app.activeFile = f;
 e.commands.get('refresh-current-note').checkCallback(false); const m = e.modal.at(-1); await find(m, '确认更新').onclick(); assert.equal(e.readFm(f).impact_factor, 5.2); assert.equal(e.readFm(f).thoughts, 'Mine'); assert.ok(m.contentEl.findAll(x => /部分失败 1/.test(x.text)).length);
});

test('final: PDF manager downloads, associates through picker and opens a validated local PDF', async () => {
 const e = await env(); const f = e.note('论文/a.md', { doi: A }); e.app.activeFile = f; e.commands.get('download-current-pdf').checkCallback(false);
 await find(e.modal.at(-1), '下载').onclick(); assert.ok(e.readFm(f).pdf);
 e.commands.get('download-current-pdf').checkCallback(false); const m = e.modal.at(-1); await until(() => !find(m, '打开').disabled); await find(m, '打开').onclick(); assert.match(e.opened.at(-1), /\.pdf$/);
 e.commands.get('download-current-pdf').checkCallback(false); find(e.modal.at(-1), '选择').onclick(); assert.ok(e.modal.at(-1) !== m);
});

test('final: tag advanced tool asks for folder/count confirmation and cancellation writes nothing', async () => {
 const e = await env(); e.note('论文/a.md', {}); e.tabs[0].display(); const button = e.tabs[0].containerEl.findAll(x => x.text === '添加标签')[0]; assert.ok(button);
 const work = button.onclick(); const modal = e.modal.at(-1); assert.ok(modal.contentEl.findAll(x => /论文.*1/.test(x.text)).length); find(modal, '取消').onclick(); await work; assert.deepEqual(e.writes, []);
});

test('final: hotkeys merge old IDs, deduplicate, preserve unrelated entries and report removed tag shortcut', () => {
 const binding = { modifiers: ['Ctrl'], key: 'P' }; const x = migrateHotkeys({ 'easy-paper:create-paper-note-from-doi': [binding], 'easy-paper-stage1:search-papers': [binding], 'other:command': [binding], 'easy-paper:add-paper-tag-to-all': [binding] });
 assert.deepEqual(x.result['scholar-folio:search-papers'], [binding]); assert.deepEqual(x.result['other:command'], [binding]); assert.deepEqual(x.manual, ['easy-paper:add-paper-tag-to-all']);
});

test('final: production installer uses synthetic vault, opaque settings copy, outside backup, preserves notes and other plugins', () => {
 const root = mkdtempSync(join(tmpdir(), 'scholar-install-')), repo = join(root, 'repo'), vault = join(root, 'vault'); mkdirSync(repo); mkdirSync(join(vault, '.obsidian/plugins/easy-paper'), { recursive: true }); mkdirSync(join(repo, 'src/paper-finder'), { recursive: true });
 const manifest = { id: 'scholar-folio', name: 'Scholar Folio', version: '1.2.0', author: 'Jinchao Huang' };
 for (const file of ['main.js', 'styles.css', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'src/paper-finder/LICENSE']) writeFileSync(join(repo, file), 'fixture'); writeFileSync(join(repo, 'manifest.json'), JSON.stringify(manifest));
 writeFileSync(join(vault, '.obsidian/plugins/easy-paper/manifest.json'), JSON.stringify({ ...manifest, id: 'easy-paper' })); const data = '{"templatePath":"Templates/custom.md","easyScholarSecretId":"existing-shared-reference"}'; writeFileSync(join(vault, '.obsidian/plugins/easy-paper/data.json'), data);
 writeFileSync(join(vault, '.obsidian/community-plugins.json'), '["other","easy-paper"]'); writeFileSync(join(vault, 'reading.md'), 'Keep');
 const result = installProduction({ repo, vault, backupRoot: join(root, 'backup'), apply: true });
 assert.equal(readFileSync(join(vault, '.obsidian/plugins/scholar-folio/data.json'), 'utf8'), data); assert.equal(readFileSync(join(result.backup, 'easy-paper/data.json'), 'utf8'), data); assert.equal(readFileSync(join(vault, 'reading.md'), 'utf8'), 'Keep');
 assert.deepEqual(JSON.parse(readFileSync(join(vault, '.obsidian/community-plugins.json'))), ['other', 'scholar-folio']); assert.ok(existsSync(join(vault, '.obsidian/plugins/easy-paper/main.js')) === false);
 assert.equal(Object.keys(result.hashes).length, 6);
});
