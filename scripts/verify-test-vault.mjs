import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { harness, PDF_BYTES } from '../test/obsidian-stub.mjs';

// Fixed isolated destination. No production plugin or configuration is accessed.
const selectedVault = process.env.SCHOLAR_FOLIO_TEST_VAULT;
assert.ok(selectedVault, 'Set SCHOLAR_FOLIO_TEST_VAULT to an existing disposable test vault');
const vault = resolve(selectedVault);
assert.ok(existsSync(join(vault, '.scholar-folio-test-vault')), 'Disposable vault marker is required');
assert.ok(existsSync(vault));
const rel = path => relative(vault, path).replaceAll('\\', '/');
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const basePath = 'Library/Papers/Library.base';
const sourceTemplate = 'Library/Templates/Import.md';
const originals = [basePath, sourceTemplate, 'Library/Templates/Reading.md'];
const before = Object.fromEntries(originals.map(path => [path, digest(join(vault, path))]));
const notes = rel(mkdtempSync(join(vault, 'Library/Papers/Offline-')));
const pdfs = rel(mkdtempSync(join(vault, 'Library/PDFs/Offline-')));
const supportRoot = join(vault, '_Stage2验证'); mkdirSync(supportRoot, { recursive: true });
const support = mkdtempSync(join(supportRoot, 'template-'));
const template = rel(join(support, '模板.md'));
writeFileSync(join(vault, template), readFileSync(join(vault, sourceTemplate)), { flag: 'wx' });
const mapping = Object.fromEntries(Object.entries({ title: '标题', status: '状态', topics: '主题', journal: '期刊名称', authors: '作者', year: '年份', impact_factor: 'IF', cas_quartile: '中科院分区', sci_quartile: 'JCR', metric_year: '指标年份', findings: '核心发现', thoughts: '研究思考', doi: 'DOI', read_date: '阅读日期', related: '相关知识', url: '原文链接', pdf: 'PDF', abstract: '摘要' }));
const A = '10.1234/offline-stage2-a', B = '10.1234/offline-stage2-b';
const env = harness(url => {
	if (url.hostname === 'api.openalex.org') return { status: 200, json: { title: 'Stage2 离线样例 GNSS PPP-RTK αβ', doi: decodeURIComponent(url.pathname.split('/doi:')[1]), publication_year: 2024, authorships: [{ author: { display_name: 'Offline Example' } }], primary_location: { source: { display_name: '离线模拟期刊（非真实文献）' } }, best_oa_location: { pdf_url: 'https://offline.invalid/fixture.pdf' }, abstract_inverted_index: { '这是离线测试样例，不能作为真实文献引用。': [0] } } };
	if (url.hostname === 'api.unpaywall.org') return { status: 200, json: {} };
	if (url.hostname === 'offline.invalid') return { status: 200, headers: { 'content-type': 'application/pdf' }, arrayBuffer: PDF_BYTES };
	throw new Error('Unexpected fixture request');
}, { storageRoot: vault, settings: { propertyMapping: mapping, notesFolder: notes, pdfFolder: pdfs, templatePath: template, pdfMode: 'auto', pdfEmbed: true }, folders: [notes, pdfs, rel(support)] });
env.binary(template, readFileSync(join(vault, template), 'utf8'));
env.binary(basePath, readFileSync(join(vault, basePath), 'utf8'));
await env.plugin.onload();
await env.plugin.createPaperNote(A);
const firstPath = env.opened.at(-1), first = env.files.get(firstPath);
assert.ok(first); assert.equal(env.readFm(first).年份, 2024); assert.ok(env.readFm(first).PDF);
const firstBytes = readFileSync(join(vault, firstPath));
const firstPdf = env.plugin.settings.managedAttachments[first.path];
const movedPdf = `${pdfs}/已移动的离线附件.pdf`;
await env.rename(firstPdf, movedPdf);
assert.equal(env.readFm(first).PDF, `[[${movedPdf}]]`);
assert.ok(readFileSync(join(vault, first.path), 'utf8').includes(`![[${movedPdf}]]`));
const firstAfterAttachmentMove = readFileSync(join(vault, first.path));
const movedTemplate = rel(join(support, '新版模板.md'));
await env.rename(template, movedTemplate); assert.equal(env.plugin.settings.templatePath, movedTemplate);
writeFileSync(join(vault, movedTemplate), '---\n标题: "{{title}}"\nDOI: "{{doi}}"\n---\n## 离线新版结构\n\n{{abstract}}\n');
await env.plugin.createPaperNote(B);
const second = env.files.get(env.opened.at(-1));
assert.ok(readFileSync(join(vault, second.path), 'utf8').includes('## 离线新版结构'));
const currentFirst = readFileSync(join(vault, first.path));
assert.ok(!currentFirst.equals(firstBytes)); // Only the managed attachment link/embed changed.
assert.ok(currentFirst.equals(firstAfterAttachmentMove));
assert.ok(currentFirst.toString('utf8').includes('## 01 研究背景与问题'));
const writeCount = env.writes.length; await env.plugin.createPaperNote(A); assert.equal(env.writes.length, writeCount);
assert.deepEqual(Object.fromEntries(originals.map(path => [path, digest(join(vault, path))])), before);
const result = { date: '2026-12-09', kind: 'real-filesystem-with-mocked-Obsidian-and-network', vault,
	notes: [first.path, second.path], pdfFolder: pdfs, template: movedTemplate,
	checks: ['Chinese YAML numeric year', 'real PDF bytes persisted', 'PDF move and managed embed update', 'template rename and hot reload', 'historical body retained', 'duplicate DOI no writes', 'source Base and template copies hash unchanged'],
	requestsMocked: env.calls.length, actualNetworkRequests: 0, desktopAcceptance: '待验收', originals: before };
mkdirSync('reports', { recursive: true });
writeFileSync('reports/test-vault-integration.json', JSON.stringify(result, null, 2) + '\n');
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
