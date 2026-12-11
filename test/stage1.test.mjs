import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness as makeHarness, PDF_BYTES } from './obsidian-stub.mjs';
const harness = (route, options) => makeHarness(route, { ...options, settings: {
	searchAsYouType: false, searchSources: { arxiv: false, inspire: false, semanticscholar: false },
} });

const A = '10.1234/paper-a', B = '10.1234/paper-b';
const ok = json => ({ status: 200, json });
const oa = (doi = A, title = 'Test paper') => ({ title, doi: `https://doi.org/${doi}`, publication_year: 2024,
	authorships: [{ author: { display_name: 'First Author' } }], primary_location: { source: { display_name: 'Test Journal' } }, cited_by_count: 0 });
const cr = (DOI = A) => ({ DOI, title: ['Crossref paper'], author: [{ given: 'First', family: 'Author' }],
	issued: { 'date-parts': [[2024]] }, 'container-title': ['Test Journal'] });
const flush = () => new Promise(resolve => setImmediate(resolve));
const search = env => {
	env.commands.get('search-papers').callback();
	const m = env.modal.at(-1), ui = m.contentEl;
	return { m, ui, query: ui.findAll(el => el.tag === 'input')[0],
		find: text => ui.findAll(el => el.text === text)[0], rows: () => ui.findAll(el => el.cls === 'eps1-candidate') };
};
const run = async (s, query) => {
	s.query.value = query;
	s.query.events.keydown({ key: 'Enter', preventDefault() {} });
	await flush();
};
const metadataRoute = url => url.hostname === 'api.openalex.org' ? ok(oa(decodeURIComponent(url.pathname.split('/doi:')[1]))) : ok({});

test('startup isolates plugin, commands and custom views without writes or external requests', async () => {
	const env = harness();
	const config = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
	assert.equal(config.id, 'scholar-folio');
	const base = env.binary('paper-manager.base', '# Existing base');
	await env.plugin.onload();
	assert.equal(base.content, '# Existing base');
	assert.deepEqual(env.views, ['easy-paper-stage1-tree', 'easy-paper-stage1-table', 'paper-tree-view', 'paper-manager-view']);
	assert.equal(env.commands.size, 7);
	assert.equal(env.commands.get('ai-summarize-batch').checkCallback(true), false);
	assert.ok(env.commands.has('search-papers') && env.commands.has('download-current-pdf'));
	assert.deepEqual(env.writes, []);
	assert.deepEqual(env.calls, []);
});

test('title and keywords use different parameters; candidates include metadata and normalized DOI', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? ok({ results: [oa(A.toUpperCase())] }) : ok({ message: { items: [cr()] } }));
	await env.plugin.onload(); const s = search(env);
	await run(s, '完整 标题');
	assert.equal(env.calls[0].searchParams.get('search.title'), '完整 标题');
	assert.equal(env.calls[1].searchParams.get('query.title'), '完整 标题');
	assert.equal(s.rows().length, 1);
	assert.deepEqual(s.rows()[0].children.map(el => el.text), ['Crossref paper', 'Author · Test Journal · 2024', `${A} · OpenAlex、Crossref`]);
	assert.equal(s.rows()[0].children[1].attrs.title, 'First Author');
	s.ui.findAll(el => el.tag === 'select')[0].onchange('keywords');
	await run(s, 'signal processing');
	assert.equal(env.calls[2].searchParams.get('search'), 'signal processing');
	assert.equal(env.calls[3].searchParams.get('query.bibliographic'), 'signal processing');
	assert.deepEqual(env.writes, []);
});

test('Crossref supplements a failed OpenAlex search and imports by exact DOI after confirmation', async () => {
	const env = harness(url => {
		if (url.hostname === 'api.openalex.org') return { status: 503 };
		if (url.hostname === 'api.crossref.org') return url.pathname === '/works' ? ok({ message: { items: [cr()] } }) : ok({ message: cr() });
		return ok({});
	});
	await env.plugin.onload(); const s = search(env);
	await run(s, 'Test paper');
	assert.equal(s.rows()[0].children[0].text, 'Crossref paper');
	s.rows()[0].onclick();
	assert.deepEqual(env.writes, []);
	const button = s.find('导入选中论文');
	button.onclick(); button.onclick();
	await flush();
	assert.equal(env.writes.filter(([kind]) => kind === 'note').length, 1);
	assert.equal(env.readFm(env.files.get('论文/Crossref paper.md')).doi, A);
	assert.ok(env.calls.some(url => url.hostname === 'api.crossref.org' && decodeURIComponent(url.pathname) === `/works/${A}`));
});

test('cancel after selecting a candidate does not write or start DOI import', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? ok({ results: [oa()] }) : ok({ message: { items: [] } }));
	await env.plugin.onload(); const s = search(env);
	await run(s, 'Test paper'); s.rows()[0].onclick(); s.find('取消').onclick(); await flush();
	assert.deepEqual(env.writes, []);
	assert.equal(env.calls.length, 2);
});

test('no DOI candidate is displayed but cannot be imported; edited input invalidates selection', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? ok({ results: [{ ...oa(), doi: null }, oa(B)] }) : ok({ message: { items: [] } }));
	await env.plugin.onload(); const s = search(env); await run(s, 'Test paper');
	assert.ok(s.rows()[0].disabled && s.find('导入选中论文').disabled);
	s.rows()[1].onclick();
	assert.equal(s.find('导入选中论文').disabled, false);
	s.query.value = 'new query'; s.query.events.input({ isComposing: false });
	s.find('导入选中论文').onclick();
	assert.deepEqual(env.writes, []);
});

test('close during pending search ignores both results and issues no further requests', async () => {
	const pending = [];
	const env = harness(() => new Promise(r => { pending.push(r); }));
	await env.plugin.onload(); const s = search(env); await run(s, 'Delayed paper');
	s.find('取消').onclick(); pending[0](ok({ results: [oa()] })); pending[1](ok({ message: { items: [cr()] } })); await flush();
	assert.equal(env.calls.length, 2);
	assert.deepEqual(env.writes, []);
	assert.equal(s.rows().length, 0);
});

test('DOI search handles case, resolver URLs and escaped slash without accepting a different DOI', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? ok(oa(B)) : ok({ message: cr() }));
	await env.plugin.onload(); const s = search(env);
	await run(s, ' HTTPS://DX.DOI.ORG/10.1234%2FPAPER-A?tracking=1#page ');
	assert.equal(decodeURIComponent(env.calls[0].pathname), `/works/doi:${A}`);
	assert.equal(decodeURIComponent(env.calls[1].pathname), `/works/${A}`);
	assert.equal(s.rows().length, 1);
	assert.match(s.rows()[0].children[2].text, /paper-a/);
	assert.deepEqual(env.writes, []);
});

test('query timeout and malformed responses fail safely without writes', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? new Promise(() => {}) : ok({ wrong: [] }), { fastTimeout: true });
	await env.plugin.onload(); const s = search(env); await run(s, 'Test paper');
	await new Promise(resolve => setTimeout(resolve, 50));
	assert.ok(s.find('未找到候选 · OpenAlex 0（超时） · Crossref 0（查询失败）'));
	await env.plugin.createPaperNote(A);
	assert.deepEqual(env.writes, []);
});

test('existing DOI, including uppercase property and unindexed note, is opened without a write or a lookup', async () => {
	const env = harness(); await env.plugin.onload();
	const file = env.note('Other folder/Reference.md', { DOI: `https://doi.org/${A.toUpperCase()}`, pdf: '[[old.pdf]]' });
	file.uncached = true;
	const before = file.content;
	await env.plugin.createPaperNote(A.toUpperCase());
	assert.equal(file.content, before);
	assert.deepEqual(env.opened, [file.path]);
	assert.deepEqual(env.writes, []);
	assert.deepEqual(env.calls, []);
});

test('same title with distinct DOIs creates separate files and preserves unrelated attachment', async () => {
	const env = harness(metadataRoute); await env.plugin.onload();
	const old = env.note('论文/test paper.md', { doi: A, pdf: '[[original.pdf]]' });
	const attachment = env.binary('论文/pdfs/Test paper (2).pdf', 'original bytes');
	const before = old.content;
	await env.plugin.createPaperNote(B);
	assert.ok(env.files.has('论文/Test paper (3).md'));
	assert.equal(env.readFm(env.files.get('论文/Test paper (3).md')).doi, B);
	assert.equal(old.content, before);
	assert.equal(attachment.content, 'original bytes');
});

test('concurrent equivalent DOI submissions share one operation; distinct DOIs reserve unique paths', async () => {
	const env = harness(metadataRoute); await env.plugin.onload();
	const first = env.plugin.createPaperNote(A);
	const second = env.plugin.createPaperNote(`https://doi.org/${A.toUpperCase()}`);
	assert.equal(first, second);
	await Promise.all([first, second, env.plugin.createPaperNote(B)]);
	assert.equal(env.writes.filter(([kind]) => kind === 'note').length, 2);
	assert.equal(env.calls.filter(url => url.hostname === 'api.openalex.org').length, 2);
	assert.ok(env.files.has('论文/Test paper.md') && env.files.has('论文/Test paper (2).md'));
});

test('retained DOI importer imports, retains explicitly requested numeric metadata, links actual PDF, and does not link a failed PDF', async () => {
	const env = harness(url => {
		if (url.hostname === 'api.openalex.org') {
			const doi = decodeURIComponent(url.pathname.split('/doi:')[1]);
			return ok({ ...oa(doi, doi === A ? 'First PDF' : 'Missing PDF'), best_oa_location: { pdf_url: `https://example.test/${doi === A ? 'ok' : 'no'}` } });
		}
		if (url.hostname === 'example.test') return { status: 200, arrayBuffer: url.pathname === '/ok' ? PDF_BYTES : new TextEncoder().encode('<html>').buffer };
		return ok({});
	});
	await env.plugin.onload();
	// The legacy business module remains; its command shortcut migrates to unified search.
	env.plugin.settings.templatePath = 'template.md';
	env.binary('template.md', '---\ncited_by:\n---\n{{abstract}}');
	env.plugin.promptForDOI();
	const el = env.modal.at(-1).contentEl;
	el.findAll(x => x.tag === 'input')[0].value = `https://doi.org/${A.toUpperCase()}`;
	el.findAll(x => x.text === '创建笔记')[0].onclick(); await flush();
	const fm = env.readFm(env.files.get('论文/First PDF.md'));
	assert.equal(fm.year, 2024); assert.equal(fm.cited_by, 0);
	assert.equal(fm.pdf, '[[论文/pdfs/First PDF.pdf]]');
	await env.plugin.createPaperNote(B);
	assert.ok(!('pdf' in env.readFm(env.files.get('论文/Missing PDF.md'))));
});

test('failed refresh is byte-identical; partial refresh preserves old metrics, link and body', async () => {
	let valid = false;
	const env = harness(url => valid && url.hostname === 'api.openalex.org'
		? ok({ ...oa(), cited_by_count: null, best_oa_location: { pdf_url: 'https://example.test/new' } }) : { status: 500 });
	await env.plugin.onload();
	const file = env.note('论文/Old.md', { doi: A, impact_factor: 3.4, sci_quartile: 'Q2', pdf_url: 'https://example.test/old', pdf: '[[paper.pdf]]', cited_by: 18, reading: 'personal' });
	const before = file.content;
	assert.equal(await env.plugin.refreshNoteMetadata(file), 'failed');
	assert.equal(file.content, before); assert.deepEqual(env.writes, []);
	valid = true;
	assert.equal(await env.plugin.refreshNoteMetadata(file), 'updated');
	const fm = env.readFm(file);
	assert.equal(fm.impact_factor, 3.4); assert.equal(fm.sci_quartile, 'Q2');
	assert.equal(fm.pdf_url, 'https://example.test/old'); assert.equal(fm.pdf, '[[paper.pdf]]');
	assert.equal(fm.cited_by, 18); assert.equal(fm.reading, 'personal');
	assert.ok(file.content.endsWith('Personal reading notes\n'));
});

test('refresh does not write when DOI changed in flight', async () => {
	let resolve;
	const env = harness(() => new Promise(r => { resolve = r; }));
	await env.plugin.onload();
	const file = env.note('论文/Changed.md', { doi: A });
	const pending = env.plugin.refreshNoteMetadata(file);
	file.content = file.content.replace(A, B);
	resolve(ok(oa()));
	assert.equal(await pending, 'skipped');
	assert.deepEqual(env.writes, []);
});

test('mismatched exact records from both providers cannot create a note or attachment', async () => {
	const env = harness(url => url.hostname === 'api.openalex.org' ? ok(oa(B)) : ok({ message: cr(B) }));
	await env.plugin.onload();
	await env.plugin.createPaperNote(A);
	assert.deepEqual(env.writes, []);
	assert.equal(env.calls.length, 2);
});

test('subsequent duplicate import opens the file and does not download again', async () => {
	const env = harness(metadataRoute); await env.plugin.onload();
	await env.plugin.createPaperNote(A);
	const writes = env.writes.length, calls = env.calls.length;
	await env.plugin.createPaperNote(`http://doi.org/${A.toUpperCase()}`);
	assert.equal(env.writes.length, writes);
	assert.equal(env.calls.length, calls);
	assert.deepEqual(env.opened, ['论文/Test paper.md', '论文/Test paper.md']);
});
