import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { parse, stringify } from 'yaml';
import { harness, PDF_BYTES } from './obsidian-stub.mjs';

const load = async path => {
	const out = await build({ entryPoints: [path], bundle: true, write: false, format: 'esm', platform: 'node' });
	return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
};
const { CHINESE_MAP, ENGLISH_MAP } = await load('src/properties.ts');
const A = '10.1234/stage2-a', B = '10.1234/stage2-b';
const root = 'Library/Papers';
const pdfRoot = 'Library/PDFs';
const templatePath = 'Library/Templates/Import.md';
const existingTemplate = readFileSync(new URL('fixtures/文献自动导入模板.md', import.meta.url), 'utf8');
const existingBase = readFileSync(new URL('fixtures/文献总表.base', import.meta.url), 'utf8');
const ok = json => ({ status: 200, json });
const metadata = (doi = A, title = 'A rigorous paper') => ({ doi, title, publication_year: 2024,
	authorships: [{ author: { display_name: 'Ada Example' } }, { author: { display_name: 'Bo Author' } }],
	primary_location: { source: { display_name: 'Journal of Fixtures' } },
	abstract_inverted_index: { 'Offline': [0], 'abstract.': [1] }, cited_by_count: 0 });
const route = url => url.hostname === 'api.openalex.org' ? ok(metadata(decodeURIComponent(url.pathname.split('/doi:')[1]))) : ok({});
const tick = () => new Promise(resolve => setImmediate(resolve));
const imported = e => [...e.files.values()].filter(f => f.extension === 'md' && f.path.startsWith(root + '/'));
async function env({ settings = {}, route: request = route, template = existingTemplate, folders = [root, pdfRoot, 'Library/Templates'], ...extra } = {}) {
	const e = harness(request, { settings: { propertyMapping: CHINESE_MAP, notesFolder: root, pdfFolder: pdfRoot, templatePath, pdfMode: 'never', ...settings }, folders, ...extra });
	if (template !== null) e.binary(templatePath, template);
	await e.plugin.onload(); return e;
}

test('S2-01 generic template fixture imports Chinese fields, numeric year, short-author text and exactly the original body structure', async () => {
	const e = await env(); await e.plugin.createPaperNote(A);
	const [file] = imported(e), fm = e.readFm(file);
	assert.equal(fm.标题, 'A rigorous paper'); assert.equal(fm.作者, 'Example and Author');
	assert.equal(fm.年份, 2024); assert.equal(typeof fm.年份, 'number'); assert.equal(fm.DOI, A);
	assert.equal(fm.状态, '待读'); assert.deepEqual(fm.主题, []); assert.deepEqual(fm.相关知识, []);
	assert.equal(fm.IF, null); assert.equal(fm.指标年份, null); assert.equal(fm.中科院分区, null);
	assert.equal(fm.原文链接, `https://doi.org/${A}`);
	assert.ok(!('title' in fm) && !('authors' in fm) && !('year' in fm) && !('doi' in fm));
	assert.match(file.content, /## 原文摘要\n\nOffline abstract\./);
	assert.equal((file.content.match(/^## /gm) ?? []).length, 8);
	assert.doesNotMatch(file.content, /公式推导|实验记录|## 我的笔记|## 引用/);
});

test('S2-02 English preset and existing Chinese template never create two property sets', async () => {
	const e = await env({ settings: { propertyMapping: ENGLISH_MAP } }); await e.plugin.createPaperNote(A);
	const fm = e.readFm(imported(e)[0]); assert.equal(fm.DOI, A); assert.equal(fm.年份, 2024);
	assert.ok(!('doi' in fm) && !('year' in fm) && !('title' in fm));
});

test('S2-03 legacy English note refresh uses its existing keys under Chinese defaults and preserves the body and metrics', async () => {
	const e = await env(); const file = e.note(`${root}/legacy.md`, { doi: A, title: 'Old', year: 2020, authors: ['Old Author'], impact_factor: 6.2, sci_quartile: 'Q2', metric_year: 2023, pdf: '[[keep.pdf]]' });
	assert.equal(await e.plugin.refreshNoteMetadata(file), 'updated');
	const fm = e.readFm(file); assert.equal(fm.title, 'A rigorous paper'); assert.equal(fm.year, 2024);
	assert.equal(fm.impact_factor, 6.2); assert.equal(fm.sci_quartile, 'Q2'); assert.equal(fm.metric_year, 2023); assert.equal(fm.pdf, '[[keep.pdf]]');
	assert.ok(!('DOI' in fm) && !('标题' in fm) && !('年份' in fm) && !('IF' in fm));
	assert.ok(file.content.endsWith('Personal reading notes\n'));
});

test('S2-04 Chinese reading fields survive a metadata refresh and are not reset to template defaults', async () => {
	const e = await env(); const maintained = { 状态: '精读中', 主题: ['GNSS'], 核心发现: 'personal result', 研究思考: 'next idea', 阅读日期: '2026-12-08', 相关知识: ['[[定位]]'] };
	const file = e.note(`${root}/personal.md`, { DOI: A, 作者: 'Original short string', ...maintained });
	assert.equal(await e.plugin.refreshNoteMetadata(file), 'updated');
	const fm = e.readFm(file); for (const [k, v] of Object.entries(maintained)) assert.deepEqual(fm[k], v);
	assert.equal(typeof fm.作者, 'string'); assert.ok(!('authors' in fm));
});

test('S2-05 duplicate aliases stop refresh before network or writes, including equal-valued duplicates', async () => {
	for (const conflicting of [{ 标题: 'a', title: 'b' }, { DOI: A, doi: A }, { IF: 2, impact_factor: 3 }]) {
		const e = await env(); const file = e.note(`${root}/conflict.md`, { DOI: A, ...conflicting }); const before = file.content;
		assert.equal(await e.plugin.refreshNoteMetadata(file), 'failed'); assert.equal(file.content, before);
		assert.deepEqual(e.writes, []); assert.deepEqual(e.calls, []); assert.ok(e.notices.some(s => /冲突/.test(s)));
	}
});

test('S2-06 a conflicting existing DOI note blocks a new import rather than creating a duplicate', async () => {
	const e = await env(); const file = e.note(`${root}/conflict.md`, { DOI: A, doi: B }); const before = file.content;
	await e.plugin.createPaperNote(A); assert.equal(file.content, before); assert.deepEqual(e.writes, []); assert.deepEqual(e.calls, []);
	assert.ok(e.notices.some(s => /冲突/.test(s)));
});

test('S2-07 custom property mappings support creation, duplicate detection and read-only view projection', async () => {
	const mapping = { ...CHINESE_MAP, title: '论文题名', doi: '标识符', year: '出版年' };
	const e = await env({ settings: { propertyMapping: mapping }, template: '---\n作者: []\n---\n## 阅读\n{{title}}\n' });
	await e.plugin.createPaperNote(A); const [file] = imported(e), fm = e.readFm(file);
	assert.equal(fm.论文题名, 'A rigorous paper'); assert.equal(fm.标识符, A); assert.equal(fm.出版年, 2024);
	const before = e.writes.length, calls = e.calls.length; await e.plugin.createPaperNote(A);
	assert.equal(e.writes.length, before); assert.equal(e.calls.length, calls);
	assert.equal(e.plugin.entryProperties({ file }).doi, A); assert.equal(e.plugin.entryProperties({ file }).year, 2024);
});

test('S2-08 unsafe or overlapping configured mappings reject new notes', async () => {
	for (const value of ['DOI', 'authors', 'tags', '__proto__', 'bad: key', '']) {
		const e = await env({ settings: { propertyMapping: { ...CHINESE_MAP, title: value } } });
		await e.plugin.createPaperNote(A); assert.equal(imported(e).length, 0); assert.deepEqual(e.writes, []);
	}
});

test('S2-09 template values with quotes, colons, newlines and markup cannot inject YAML or active HTML', async () => {
	const title = 'A: "quoted" title\nDOI: injected <img src=x>';
	const e = await env({ route: url => url.hostname === 'api.openalex.org' ? ok(metadata(A, title)) : ok({}) });
	await e.plugin.createPaperNote(A); const [file] = imported(e), fm = e.readFm(file);
	assert.equal(fm.DOI, A); assert.match(fm.标题, /quoted/); assert.equal(Object.keys(fm).filter(k => k === 'DOI').length, 1);
	assert.ok(!('injected' in fm));
});

test('S2-10 Paper Finder variables, YAML author lists and metric aliases render with their intended types', async () => {
	const template = `---\ntitle: '{{title}}'\nauthors:\n  - "{{authors}}"\nyear: "{{year}}"\nvenue: '{{venue}}'\ndoi: '{{doi}}'\nIF: '{{IF}}'\nJCR: '{{JCR}}'\n中科院分区: '{{casQuartile}}'\n指标年份: '{{metricYear}}'\n---\n{{author}}|{{firstAuthor}}|{{authorsShort}}|{{arxiv}}|{{url}}|{{citekey}}|{{abstract}}|{{date}}|{{time}}`;
	const e = await env({ template });
	e.plugin.fetchMetadata = async () => ({ doi: A, title: 'Typed', authors: ['Ada Example', 'Bo Author'], year: 2024, journal: 'J', arxivId: '2401.12345', oaUrl: 'https://example.test/paper', abstract: '<img src=x> body', impactFactor: 7.3, sciQuartile: 'Q1', casQuartile: '1区', pdfUrl: null, citedByCount: null });
	await e.plugin.createPaperNote(A); const [file] = imported(e), fm = e.readFm(file);
	assert.deepEqual(fm.authors, ['Ada Example', 'Bo Author']); assert.equal(fm.year, 2024); assert.equal(fm.IF, 7.3);
	assert.equal(fm.JCR, 'Q1'); assert.equal(fm.指标年份, null); assert.equal(fm.中科院分区, '1区');
	assert.match(file.content, /Example\|Ada Example\|Example and Author\|2401\.12345\|https:\/\/example.test\/paper\|Example2024\|\\<img/);
	assert.match(file.content, /\d{4}-\d{2}-\d{2}\|\d{2}:\d{2}$/);
});

test('S2-11 missing metadata yields empty metrics and year, never fabricated zeros or objects', async () => {
	const e = await env({ route: url => url.hostname === 'api.openalex.org' ? ok({ title: 'Sparse', doi: A }) : ok({}) });
	await e.plugin.createPaperNote(A); const fm = e.readFm(imported(e)[0]);
	for (const k of ['年份', 'IF', '指标年份', 'JCR', '中科院分区']) assert.equal(fm[k], null);
	assert.equal(fm.DOI, A); assert.ok(!('PDF' in fm));
});

test('S2-12 invalid YAML, unsupported variables, script syntax and invalid typed properties reject before creating any file', async () => {
	const templates = [
		'---\n标题: "{{title}}\n---\nbody', '---\n标题: [unclosed\n---\nbody', '---\n标题: a\n标题: b\n---\nbody',
		'---\n- scalar\n---\nbody', '---\n标题: a', '---\n标题: "{{unknown}}"\n---\nbody', 'body {{title',
		'<% tp.date.now() %>', '---\n年份: { value: 2024 }\n---\nbody', '---\n主题: plain text\n---\nbody',
		'---\nIF: wrong\n---\nbody', '---\n作者: {name: wrong}\n---\nbody', '---\nDOI: "10.1234/wrong"\n---\nbody',
		'---\nPDF: "[[unvalidated.pdf]]"\n---\nbody', '---\n阅读日期: "2026-02-31"\n---\nbody',
		'',
	];
	for (const template of templates) {
		const e = await env({ template }); await e.plugin.createPaperNote(A);
		assert.equal(imported(e).length, 0, template); assert.deepEqual(e.writes, [], template);
		assert.ok(e.notices.length > 1, template);
	}
});

test('S2-13 property alias conflicts in templates reject rather than writing two names', async () => {
	const e = await env({ template: '---\n标题: "{{title}}"\ntitle: "{{title}}"\n---\nbody' });
	await e.plugin.createPaperNote(A); assert.equal(imported(e).length, 0); assert.deepEqual(e.writes, []);
});

test('S2-14 template edits take effect on the next import without changing any historical note', async () => {
	const e = await env(); await e.plugin.createPaperNote(A); const [first] = imported(e), before = first.content;
	e.files.get(templatePath).content = '---\nDOI: "{{doi}}"\n---\n## 用户定制结构\n{{title}}\n';
	await e.plugin.createPaperNote(B); const second = imported(e).find(f => f !== first);
	assert.match(second.content, /## 用户定制结构/); assert.doesNotMatch(second.content, /研究背景与问题|## 摘要|## 我的笔记/);
	assert.equal(first.content, before);
});

test('S2-15 built-in template uses the seven requested reading sections and English preset remains available', async () => {
	const e = await env({ settings: { templatePath: '', propertyMapping: ENGLISH_MAP }, template: null }); await e.plugin.createPaperNote(A);
	const [file] = imported(e); assert.equal((file.content.match(/^## /gm) ?? []).length, 7);
	assert.equal(e.readFm(file).doi, A); assert.equal(e.readFm(file).year, 2024);
});

test('S2-16 startup and import reject stale, absolute, traversal and config paths without making directories', async () => {
	for (const path of ['missing', 'E:/absolute', '/absolute', '../outside', '论文/../outside', '.obsidian/plugins', 'bad//folder']) {
		const e = await env({ settings: { notesFolder: path } }); assert.equal(e.writes.length, 0);
		await e.plugin.createPaperNote(A); assert.deepEqual(e.writes, []); assert.deepEqual(e.calls, []);
		assert.ok(e.notices.some(s => /路径|目录/.test(s)));
	}
});

test('S2-17 a missing template or unsafe template inside the note directory prevents creation', async () => {
	for (const settings of [{ templatePath: 'missing.md' }, { templatePath: `${root}/template.md` }]) {
		const e = await env({ settings }); if (settings.templatePath.startsWith(root)) e.binary(settings.templatePath, existingTemplate);
		await e.plugin.createPaperNote(A); assert.deepEqual(e.writes, []);
	}
});

test('S2-18 selecting a nonexistent DOI target never silently recreates that directory', async () => {
	const e = await env(); await e.plugin.createPaperNote(A, 'Deleted target'); assert.deepEqual(e.writes, []); assert.deepEqual(e.calls, []);
});

test('S2-19 a template file rename updates the saved path and subsequent imports read the moved template', async () => {
	const e = await env(); await e.rename(templatePath, 'Templates/新版模板.md');
	assert.equal(e.plugin.settings.templatePath, 'Templates/新版模板.md'); await e.plugin.createPaperNote(A);
	assert.equal(imported(e).length, 1);
});

test('S2-20 ancestor folder rename updates all configured paths and DOI index prefixes without touching similar names', async () => {
	const e = await env({ folders: ['Library', root, pdfRoot, 'Library/Templates'] });
	e.plugin.settings.sourceDoiMap = { [`${root}/a.md`]: A, 'Library2/keep.md': B };
	const base = e.binary('文献总表.base', existingBase), before = base.content;
	await e.rename('Library', 'Research');
	assert.equal(e.plugin.settings.notesFolder, root.replace('Library/', 'Research/'));
	assert.equal(e.plugin.settings.pdfFolder, pdfRoot.replace('Library/', 'Research/'));
	assert.equal(e.plugin.settings.templatePath, templatePath.replace('Library/', 'Research/'));
	assert.equal(e.plugin.settings.sourceDoiMap[root.replace('Library/', 'Research/') + '/a.md'], A);
	assert.equal(e.plugin.settings.sourceDoiMap['Library2/keep.md'], B);
	assert.equal(base.content, before); assert.ok(e.notices.some(s => /数据库筛选/.test(s)));
});

test('S2-21 Windows filename characters are sanitised while full academic titles and Unicode are retained when they fit', async () => {
	const title = 'GNSS PPP-RTK: α/β * "case"? <test> | ' + 'a'.repeat(95);
	const e = await env({ route: url => url.hostname === 'api.openalex.org' ? ok(metadata(A, title)) : ok({}) });
	await e.plugin.createPaperNote(A); const [file] = imported(e), name = file.path.split('/').at(-1);
	assert.ok(!/[\\/:*?"<>|]/.test(name)); assert.match(name, /GNSS PPP-RTK/); assert.match(name, /α_β/); assert.ok(name.includes('a'.repeat(95)));
	assert.equal(e.readFm(file).标题, title);
});

test('S2-22 independent Markdown/PDF naming patterns, reserved names, and concurrent same-title imports remain safe', async () => {
	const e = await env({ settings: { filenameTemplate: '{{year}} - {{title}}', pdfFilenameTemplate: '{{author}} {{year}}' } });
	await Promise.all([e.plugin.createPaperNote(A), e.plugin.createPaperNote(B)]);
	assert.ok(e.files.has(`${root}/2024 - A rigorous paper.md`)); assert.ok(e.files.has(`${root}/2024 - A rigorous paper (2).md`));
	const reserved = await env({ settings: { filenameTemplate: 'CON' } }); await reserved.plugin.createPaperNote(A); assert.ok(reserved.files.has(`${root}/_CON.md`));
});

const pdfRoute = url => url.hostname === 'api.openalex.org' ? ok({ ...metadata(decodeURIComponent(url.pathname.split('/doi:')[1])), best_oa_location: { pdf_url: 'https://pdf.test/document' } }) : url.hostname === 'pdf.test' ? { status: 200, headers: { 'content-type': 'application/pdf' }, arrayBuffer: PDF_BYTES } : ok({});

test('S2-23 auto mode downloads a structurally valid PDF, links Chinese PDF and defaults to no body embed', async () => {
	const e = await env({ settings: { pdfMode: 'auto' }, route: pdfRoute }); await e.plugin.createPaperNote(A);
	const [file] = imported(e), fm = e.readFm(file);
	assert.equal(fm.PDF, `[[${pdfRoot}/A rigorous paper.pdf]]`); assert.ok(!('pdf' in fm));
	assert.ok(e.files.has(`${pdfRoot}/A rigorous paper.pdf`)); assert.doesNotMatch(file.content, /!\[\[/);
});

test('S2-24 never mode makes no PDF or Unpaywall requests and still creates the note', async () => {
	const e = await env({ route: pdfRoute }); await e.plugin.createPaperNote(A);
	assert.equal(imported(e).length, 1); assert.equal(e.calls.length, 1); assert.ok(!('PDF' in e.readFm(imported(e)[0])));
});

test('S2-25 ask mode creates the note first; cancel, close, and accept each have correct download behaviour', async () => {
	for (const action of ['取消', 'close', '确定']) {
		const e = await env({ settings: { pdfMode: 'ask' }, route: pdfRoute }); const pending = e.plugin.createPaperNote(A); await tick();
		assert.equal(imported(e).length, 1); assert.equal(e.calls.length, 1);
		const modal = e.modal.at(-1);
		if (action === 'close') modal.close(); else modal.contentEl.findAll(el => el.text === action)[0].onclick();
		await pending;
		assert.equal('PDF' in e.readFm(imported(e)[0]), action === '确定');
	}
});

test('S2-26 HTTP errors, HTML masquerades, header-only and truncated PDFs are never saved or linked', async () => {
	const buffer = s => new TextEncoder().encode(s).buffer;
	for (const response of [
		{ status: 403, arrayBuffer: PDF_BYTES }, { status: 200, arrayBuffer: buffer('<html>error</html>') },
		{ status: 200, arrayBuffer: buffer('%PDF-1.7\n') }, { status: 200, arrayBuffer: PDF_BYTES.slice(0, 100) },
		{ status: 200, headers: { 'content-type': 'text/html' }, arrayBuffer: PDF_BYTES },
		{ status: 200, arrayBuffer: buffer('%PDF-1.7\n' + 'x'.repeat(80) + '\n%%EOF\n') },
	]) {
		const e = await env({ settings: { pdfMode: 'auto' }, route: url => url.hostname === 'pdf.test' ? response : pdfRoute(url) });
		await e.plugin.createPaperNote(A); assert.equal(imported(e).length, 1); assert.ok(!('PDF' in e.readFm(imported(e)[0])));
		assert.ok(!e.writes.some(([kind]) => kind === 'pdf'));
	}
});

test('S2-27 existing valid and invalid attachment files are never overwritten or deleted on import', async () => {
	for (const content of [PDF_BYTES, new TextEncoder().encode('user content').buffer]) {
		const e = await env({ settings: { pdfMode: 'auto' }, route: pdfRoute }); const existing = e.binary(`${pdfRoot}/A rigorous paper.pdf`, content);
		await e.plugin.createPaperNote(A); assert.equal(existing.content, content);
		assert.ok(e.files.has(`${root}/A rigorous paper (2).md`)); assert.ok(e.files.has(`${pdfRoot}/A rigorous paper (2).pdf`));
	}
});

test('S2-28 downloading later works even in never mode, shares concurrent work, and preserves user content', async () => {
	const e = await env({ route: pdfRoute }); await e.plugin.createPaperNote(A); const [file] = imported(e), body = file.content.split('\n---\n')[1];
	const first = e.plugin.downloadCurrentPdf(file), second = e.plugin.downloadCurrentPdf(file); assert.equal(first, second);
	await first; assert.ok(e.readFm(file).PDF); assert.equal(file.content.split('\n---\n')[1], body);
	const count = e.calls.length; await e.plugin.downloadCurrentPdf(file); assert.equal(e.calls.length, count);
});

test('S2-29 later download failure leaves the entire preexisting note and every attachment byte unchanged', async () => {
	const e = await env({ route: url => url.hostname === 'pdf.test' ? { status: 500 } : pdfRoute(url) });
	const file = e.note(`${root}/failure.md`, { DOI: A, 状态: '已读' }), before = file.content;
	const old = e.binary(`${pdfRoot}/user.pdf`, PDF_BYTES);
	await e.plugin.downloadCurrentPdf(file); assert.equal(file.content, before); assert.equal(old.content, PDF_BYTES);
	assert.deepEqual(e.writes, []);
});

test('S2-30 manual PDF association validates file contents, protects conflicts and needs no network', async () => {
	const e = await env(), file = e.note(`${root}/manual.md`, { DOI: A, 状态: '精读中' });
	const valid = e.binary('附件/valid.pdf', PDF_BYTES), invalid = e.binary('附件/invalid.pdf', new TextEncoder().encode('<html>').buffer);
	assert.equal(await e.plugin.linkLocalPdf(file, invalid), false); assert.deepEqual(e.writes, []);
	assert.equal(await e.plugin.linkLocalPdf(file, valid), true); assert.equal(e.readFm(file).PDF, '[[附件/valid.pdf]]');
	const before = file.content, other = e.binary('附件/other.pdf', PDF_BYTES);
	assert.equal(await e.plugin.linkLocalPdf(file, other), false); assert.equal(file.content, before); assert.deepEqual(e.calls, []);
});

test('S2-31 optional embeds are appended only after successful validation and never duplicated', async () => {
	const e = await env({ settings: { pdfEmbed: true } }), file = e.note(`${root}/embed.md`, { DOI: A });
	const pdf = e.binary('附件/embedded.pdf', PDF_BYTES);
	await e.plugin.linkLocalPdf(file, pdf); await e.plugin.linkLocalPdf(file, pdf);
	assert.equal((file.content.match(/!\[\[附件\/embedded.pdf\]\]/g) ?? []).length, 1);
	assert.match(file.content, /Personal reading notes/);
});

test('S2-32 PDF and note moves update managed links, embeds and indices using actual vault-relative paths', async () => {
	const e = await env({ settings: { pdfEmbed: true } }), file = e.note(`${root}/move.md`, { DOI: A });
	e.plugin.settings.sourceDoiMap[file.path] = A;
	const pdf = e.binary(`${pdfRoot}/before.pdf`, PDF_BYTES); await e.plugin.linkLocalPdf(file, pdf);
	await e.rename(pdf.path, `${pdfRoot}/after.pdf`);
	assert.equal(e.readFm(file).PDF, `[[${pdfRoot}/after.pdf]]`); assert.match(file.content, /after.pdf/); assert.doesNotMatch(file.content, /before.pdf/);
	await e.rename(file.path, `${root}/renamed.md`);
	assert.equal(e.plugin.settings.managedAttachments[file.path], `${pdfRoot}/after.pdf`); assert.equal(e.plugin.settings.sourceDoiMap[file.path], A);
	await e.rename(pdfRoot, 'Library/03文献与资源/文献导引/全文');
	assert.equal(e.readFm(file).PDF, '[[Library/03文献与资源/文献导引/全文/after.pdf]]');
});

test('S2-33 moving an attachment does not overwrite a link manually changed in the meantime', async () => {
	const e = await env(), file = e.note(`${root}/manual-change.md`, { DOI: A });
	const pdf = e.binary(`${pdfRoot}/before.pdf`, PDF_BYTES); await e.plugin.linkLocalPdf(file, pdf);
	file.content = file.content.replace('before.pdf', 'personal.pdf'); const before = file.content;
	await e.rename(pdf.path, `${pdfRoot}/after.pdf`); assert.equal(file.content, before); assert.ok(e.notices.some(s => /已被修改/.test(s)));
});

test('S2-34 DOI edits during PDF download prevent stale attachment association', async () => {
	let finish; const e = await env({ route: url => url.hostname === 'pdf.test' ? new Promise(resolve => { finish = resolve; }) : pdfRoute(url) });
	const file = e.note(`${root}/changed.md`, { DOI: A }); const pending = e.plugin.downloadCurrentPdf(file); await tick();
	file.content = file.content.replace(A, B); finish({ status: 200, arrayBuffer: PDF_BYTES }); await pending;
	assert.equal(e.readFm(file).DOI, B); assert.ok(!('PDF' in e.readFm(file)));
});

test('S2-35 read-only existing Base retains filters, groups and views; new notes satisfy its actual folder and status criteria', async () => {
	const e = await env(), base = e.binary('文献总表.base', existingBase), before = base.content;
	await e.plugin.createPaperNote(A); const [file] = imported(e), fm = e.readFm(file), config = parse(existingBase);
	const filterFolder = /file\.inFolder\("([^"]+)"\)/.exec(config.filters.and[0])[1];
	assert.ok(file.path.startsWith(filterFolder + '/')); assert.equal(fm.状态, '待读'); assert.equal(config.views.length, 6);
	assert.equal(base.content, before); assert.ok(!e.files.has('paper-manager.base'));
	assert.equal(e.plugin.isPaperFile(e.files.get(templatePath)), false);
	assert.equal(e.plugin.isPaperFile(e.binary(`${root}/attachment.pdf`, PDF_BYTES)), false);
	assert.equal(e.plugin.isPaperFile(e.binary('.obsidian/plugins/easy-paper-stage1/config.md', 'config')), false);
});

test('S2-36 registered original table and tree render mixed Chinese/English notes from official metadata cache and open PDF links', async () => {
	const e = await env(), chinese = e.note(`${root}/new.md`, { 标题: '中文新论文', DOI: A, 年份: 2025, 期刊名称: '中文期刊', IF: 8.5, PDF: '[[附件/a.pdf]]' });
	const english = e.note(`${root}/old.md`, { title: 'Old English', doi: B, year: 2020, impact_factor: 2 });
	const template = e.files.get(templatePath), pdf = e.binary(`${root}/exclude.pdf`, PDF_BYTES);
	const entries = [english, chinese, template, pdf].map(file => ({ file })); // BasesEntry has no public frontmatter field.
	for (const id of ['easy-paper-stage1-tree', 'easy-paper-stage1-table']) {
		const container = new e.El(); const view = e.factories.get(id)({ data: { data: entries } }, container);
		view.onDataUpdated(); const labels = container.findAll(() => true).map(x => x.text || x.textContent || '');
		assert.ok(labels.includes('中文新论文')); assert.ok(labels.includes('Old English')); assert.ok(!labels.includes(template.basename));
		const pdfButton = container.findAll(x => x.cls === 'pm-tree-paper-pdf' || x.text === '📄')[0];
		pdfButton.onclick({ preventDefault() {}, stopPropagation() {} }); assert.deepEqual(e.opened.at(-1), { path: '附件/a.pdf', source: chinese.path });
		if (id.endsWith('table')) {
			e.plugin.settings.sortBy = 'year'; e.plugin.settings.sortOrder = 'desc';
			assert.equal(view.sortEntries(entries.slice(0, 2))[0].file, chinese);
			e.plugin.settings.columnVisibility.pdf = false; assert.ok(!view.getVisibleColumns().some(c => c.key === 'pdf'));
		}
	}
});

test('S2-37 setting tab and vault pickers expose all Stage 2 controls without creating paths or files', async () => {
	const e = await env(); e.tabs[0].display();
	const choices = e.tabs[0].containerEl.findAll(el => el.text === '选择'); assert.equal(choices.length, 3);
	choices[0].onclick(); const picker = e.modal.at(-1); assert.ok(picker.getItems().some(f => f.path === root));
	assert.ok(!picker.getItems().some(f => f.path === templatePath)); assert.deepEqual(e.writes, []);
});

test('S2-38 stale PDF directories block creation instead of silently replacing a moved attachment folder', async () => {
	const e = await env({ settings: { pdfFolder: 'deleted-pdfs', pdfMode: 'auto' }, route: pdfRoute });
	await e.plugin.createPaperNote(A); assert.deepEqual(e.writes, []); assert.ok(!e.files.has('deleted-pdfs'));
});

test('S2-39 template list strings, explicit user defaults and quoted numeric fields retain correct YAML types', async () => {
	const template = '---\n标题: "{{title}}"\n年份: "2024"\nIF: "3.25"\n主题: [GNSS, "[[定位]]"]\n相关知识: []\n状态: 精读中\n作者: ["{{authors}}"]\n---\n{{abstract}}';
	const e = await env({ template }); await e.plugin.createPaperNote(A); const fm = e.readFm(imported(e)[0]);
	assert.equal(fm.年份, 2024); assert.equal(fm.IF, 3.25); assert.deepEqual(fm.作者, ['Ada Example', 'Bo Author']);
	assert.deepEqual(fm.主题, ['GNSS', '[[定位]]']); assert.equal(fm.状态, '精读中');
});

test('S2-40 metadata refresh detects property conflicts introduced while the request is in flight', async () => {
	let finish; const e = await env({ route: () => new Promise(resolve => { finish = resolve; }) });
	const file = e.note(`${root}/conflict-flight.md`, { DOI: A, 标题: 'old' }); const pending = e.plugin.refreshNoteMetadata(file);
	file.content = `---\n${stringify({ DOI: A, 标题: 'old', title: 'user edit' })}---\nUser body\n`;
	const before = file.content; finish(ok(metadata())); assert.equal(await pending, 'failed'); assert.equal(file.content, before); assert.deepEqual(e.writes, []);
});

test('S2-41 empty status defaults to unread and empty author lists are populated without resetting an explicit reading status', async () => {
	const e = await env({ template: '---\n状态:\n作者: []\n---\n## 阅读\n' });
	await e.plugin.createPaperNote(A); const fm = e.readFm(imported(e)[0]);
	assert.equal(fm.状态, '待读'); assert.deepEqual(fm.作者, ['Ada Example', 'Bo Author']);
});
