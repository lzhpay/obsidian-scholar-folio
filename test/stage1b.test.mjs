import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { harness } from './obsidian-stub.mjs';

const A = '10.1234/fusion', B = '10.1234/other', C = '10.1234/third';
const title = 'Experimental study of multi source ranking';
const ids = ['openalex', 'arxiv', 'inspire', 'crossref', 'semanticscholar'];
const hosts = ['api.openalex.org', 'export.arxiv.org', 'inspirehep.net', 'api.crossref.org', 'api.semanticscholar.org'];
const all = Object.fromEntries(ids.map(x => [x, true]));
const only = (...active) => Object.fromEntries(ids.map(x => [x, active.includes(x)]));
const ok = json => ({ status: 200, json });
const oa = (doi, name = title) => ({ display_name: name, doi, publication_year: 2024,
	authorships: [{ author: { display_name: 'Ada Example' } }], primary_location: { source: { display_name: 'Test Journal' } },
	abstract_inverted_index: { 'Fixture': [0], 'abstract.': [1] } });
const cr = (doi, name = title) => ({ title: [name], DOI: doi, issued: { 'date-parts': [[2024]] }, 'container-title': ['Test Journal'] });
const atom = `<feed><entry><id>https://arxiv.org/abs/2401.12345v2</id><title>${title}</title><published>2024-01-01</published><arxiv:doi>${A}</arxiv:doi><summary>Fixture abstract.</summary></entry><entry><id>https://arxiv.org/abs/2410.10000</id><title>ArXiv-only fixture</title><summary>Preprint only.</summary></entry></feed>`;
const fixtures = new Map([
	[hosts[0], ok({ results: [oa(B, 'Other paper'), oa(A)] })],
	[hosts[1], { status: 200, text: atom }],
	[hosts[2], ok({ hits: { hits: [{ metadata: { titles: [{ title }], dois: [{ value: A }] } }] } })],
	[hosts[3], ok({ message: { items: [cr(A), cr(C, 'Third paper')] } })],
	[hosts[4], ok({ data: [{ title, externalIds: { DOI: A }, year: 2024 }] })],
]);
const tick = () => new Promise(resolve => setImmediate(resolve));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function ui(env) {
	env.commands.get('search-papers').callback();
	const el = env.modal.at(-1).contentEl;
	const nodes = selector => el.findAll(selector);
	const input = nodes(x => x.tag === 'input')[0];
	return { rows: () => nodes(x => x.cls === 'eps1-candidate'), find: text => nodes(x => x.text === text)[0],
		status: () => nodes(x => x.cls === 'eps1-status')[0]?.text,
		type: (value, isComposing = false) => { input.value = value; input.events.input({ isComposing }); },
		key: (key, extras) => input.events.keydown({ key, preventDefault() {}, ...extras }),
	};
}
const run = async (u, query) => { u.type(query); u.key('Enter'); await tick(); };
const envFor = (route, searchSources, options = {}) => harness(route, { ...options, settings: {
	searchAsYouType: false, searchSources, ...options.settings,
} });

test('same fixed responses run against original Paper Finder 32b68cc and Stage 1B with identical RRF, metadata, and source counts', async () => {
	const reference = fileURLToPath(new URL('./fixtures/paper-finder-32b68cc/', import.meta.url));
	const provenance = JSON.parse(readFileSync(join(reference, 'provenance.json'), 'utf8'));
	assert.equal(provenance.commit, '32b68cc438315840fd7ba242c37bad92917ecb1a');
	for (const [path, hash] of Object.entries(provenance.sha256)) {
		assert.equal(createHash('sha256').update(readFileSync(join(reference, path))).digest('hex'), hash, path);
	}
	const load = async file => {
		const result = await build({ entryPoints: [file], write: false, bundle: true, format: 'esm', platform: 'node' });
		return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
	};
	const http = async url => {
		const fixture = fixtures.get(new URL(url).hostname);
		assert.ok(fixture, url);
		return { status: fixture.status, text: fixture.text ?? JSON.stringify(fixture.json) };
	};
	const baseline = await load(join(reference, 'search.ts'));
	const current = await load(fileURLToPath(new URL('../src/paper-finder/search.ts', import.meta.url)));
	const ctx = { http, limit: 8, mailto: '', openalexKey: '', s2Key: '' };
	const expected = await baseline.findPapers('multi source ranking', ids, ctx);
	const actual = await current.findPapers('multi source ranking', ids, ctx);
	assert.deepEqual(actual, expected);
	assert.deepEqual(actual.papers.map(p => p.doi), [A, B, undefined, C]);
	assert.deepEqual(actual.papers[0].sources, ids);
	assert.deepEqual(actual.status.map(s => s.count), [2, 2, 1, 2, 1]);
});

test('bundled modal combines all five sources, ranks consensus first, and displays counts and abstracts before any writes', async () => {
	const e = envFor(url => fixtures.get(url.hostname), all);
	await e.plugin.onload(); const u = ui(e); await run(u, title);
	assert.deepEqual(e.calls.map(u => u.hostname).sort(), [...hosts].sort());
	assert.equal(u.rows().length, 4);
	assert.equal(u.rows()[0].children[0].text, title);
	assert.equal(u.rows()[0].children[3].text, 'Fixture abstract.');
	assert.match(u.status(), /OpenAlex 2 · arXiv 2 · INSPIRE-HEP 1 · Crossref 2 · Semantic Scholar 1/);
	assert.match(u.rows()[2].children[2].text, /无 DOI，暂不支持 DOI 导入/);
	assert.deepEqual(e.writes, []);
});

test('same title and year with different source DOIs remain two selectable rows', async () => {
	const e = envFor(url => url.hostname === hosts[0] ? ok({ results: [oa(A)] }) : ok({ message: { items: [cr(B)] } }), only('openalex', 'crossref'));
	await e.plugin.onload(); const u = ui(e); await run(u, title);
	assert.equal(u.rows().length, 2);
	assert.ok(u.rows().every(row => !row.disabled));
	assert.match(u.rows()[0].children[2].text, /fusion/);
	assert.match(u.rows()[1].children[2].text, /other/);
});

test('429 and a single-source timeout report independently without discarding a healthy source', async () => {
	const e = envFor(url => url.hostname === hosts[0] ? { status: 429 } : url.hostname === hosts[2] ? new Promise(() => {}) : fixtures.get(hosts[3]),
		only('openalex', 'crossref', 'inspire'), { fastTimeout: true });
	await e.plugin.onload(); const u = ui(e); await run(u, title); await pause(45);
	assert.equal(u.rows().length, 2);
	assert.match(u.status(), /OpenAlex 0（限流 HTTP 429）/);
	assert.match(u.status(), /INSPIRE-HEP 0（超时）/);
	assert.match(u.status(), /Crossref 2/);
	assert.equal(e.calls.length, 3);
	assert.deepEqual(e.writes, []);
});

test('rapid typing debounces to the last query and does not search during IME composition', async () => {
	const e = envFor(() => ok({ results: [oa(A)] }), only('openalex'), { settings: { searchAsYouType: true } });
	await e.plugin.onload(); const u = ui(e);
	u.type('composition draft', true); u.key('Enter', { isComposing: true });
	assert.equal(e.calls.length, 0);
	u.type('量子'); u.type('量子光'); u.type('量子光学');
	assert.equal(e.calls.length, 0);
	await pause(900);
	assert.deepEqual(e.calls.map(url => url.searchParams.get('search.title')), ['量子光学']);
	assert.equal(u.rows().length, 1);
	assert.deepEqual(e.writes, []);
});

test('input immediately clears stale results during the debounce gap and late responses never replace current rows', async () => {
	const pending = new Map();
	const e = envFor(url => new Promise(resolve => pending.set(url.searchParams.get('search.title'), resolve)), only('openalex'), { settings: { searchAsYouType: true } });
	await e.plugin.onload(); const u = ui(e);
	await run(u, 'old query'); u.type('next query');
	pending.get('old query')(ok({ results: [oa(A, 'Old')] })); await tick();
	assert.equal(u.rows().length, 0); assert.equal(e.calls.length, 1);
	await run(u, 'displaced query'); await run(u, 'current query');
	pending.get('current query')(ok({ results: [oa(A, 'Current')] })); await tick();
	pending.get('displaced query')(ok({ results: [oa(B, 'Displaced')] })); await tick();
	assert.equal(u.rows()[0].children[0].text, 'Current');
	assert.deepEqual(e.writes, []);
});

test('Chinese DOI keys and English doi show badges and open existing notes directly without metadata or metric calls', async () => {
	for (const key of ['DOI', 'doi', '数字对象标识符']) {
		const e = envFor(() => ok({ results: [oa(A)] }), only('openalex'));
		await e.plugin.onload();
		const note = e.note('Custom/Existing.md', { [key]: `HTTPS://DOI.ORG/${A.toUpperCase()}`, pdf: '[[keep.pdf]]' });
		note.uncached = true; const before = note.content;
		const u = ui(e); await run(u, title);
		assert.ok(u.find('已入库'));
		u.rows()[0].onclick(); await tick();
		assert.deepEqual(e.opened, [note.path]); assert.equal(note.content, before);
		assert.equal(e.calls.length, 1); assert.deepEqual(e.writes, []);
	}
});

test('arrows wrap, Enter confirms the selected DOI once, and only confirmation triggers metrics', async () => {
	const secretId = 'test-easyscholar';
	const e = envFor(url => {
		if (url.hostname !== hosts[0]) return ok({});
		return url.pathname.endsWith('/works') ? ok({ results: [oa(A, 'First'), oa(B, 'Selected')] }) : ok(oa(B, 'Selected'));
	}, only('openalex'), { settings: { easyScholarSecretId: secretId }, secrets: { [secretId]: 'synthetic-offline-fixture' } });
	await e.plugin.onload(); const u = ui(e); await run(u, title);
	u.key('ArrowUp'); assert.equal(u.rows()[1].attrs['aria-pressed'], 'true');
	u.key('ArrowDown'); assert.equal(u.rows()[0].attrs['aria-pressed'], 'true');
	u.key('ArrowDown'); u.key('Enter', { repeat: true });
	assert.equal(e.calls.length, 1); assert.deepEqual(e.writes, []);
	u.key('Enter'); u.key('Enter');
	// Import includes a queued browser timer; wait for the observable completed import.
	for (let i = 0; i < 100 && !e.calls.some(url => url.hostname.endsWith('easyscholar.cc')); i++) await pause(5);
	assert.ok(e.calls.some(url => url.hostname.endsWith('easyscholar.cc')));
	assert.equal(e.writes.filter(([kind]) => kind === 'note').length, 1);
	assert.equal(e.readFm(e.files.get('论文/Selected.md')).doi, B);
});

test('no DOI is fabricated from arXiv ID; a real DataCite DOI supplied by OpenAlex is retained', async () => {
	const e = envFor(() => ok({ results: [{ ...oa(undefined, 'ID only'), locations: [{ landing_page_url: 'https://arxiv.org/abs/2401.00001' }] }, oa('https://doi.org/10.48550/arxiv.2401.00002', 'Verified DOI')] }), only('openalex'));
	await e.plugin.onload(); const u = ui(e); await run(u, title);
	assert.ok(u.rows()[0].disabled); assert.match(u.rows()[0].children[2].text, /arXiv:2401.00001.*无 DOI/);
	assert.ok(!u.rows()[1].disabled); assert.match(u.rows()[1].children[2].text, /10.48550\/arxiv.2401.00002/);
});

test('disabled source IDs, arbitrary URLs and all sources off make no network requests', async () => {
	const e = envFor(undefined, only('crossref'));
	await e.plugin.onload(); const u = ui(e);
	await run(u, 'https://openalex.org/W12345'); await run(u, 'https://publisher.example/private');
	assert.deepEqual(e.calls, []);
	const off = envFor(undefined, only()); await off.plugin.onload(); const v = ui(off); await run(v, title);
	assert.equal(v.status(), '未启用检索源'); assert.deepEqual(off.calls, []); assert.deepEqual(off.writes, []);
});
