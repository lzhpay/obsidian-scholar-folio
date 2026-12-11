import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, PDF_BYTES } from './obsidian-stub.mjs';

const DOI = '10.1007/s10291-023-01572-9';
const OTHER = '10.1007/s10291-023-00000-0';
const ABSTRACT = 'This synthetic original abstract evaluates partial ambiguity resolution and wrong-fix integrity monitoring using simulated GNSS observations. The authors report bounded positioning errors and discuss validation limits.';
const HUMAN = 'Human original abstract. This is a manually entered source and must remain unchanged during delayed requests and subsequent updates.';
const BODY = '## 原文摘要\n\n## 研究背景与问题\n\n## 阅读笔记\n\nMY PRIVATE NOTES\n';
const index = s => Object.fromEntries([...new Set(s.split(' '))].map(word => [word, s.split(' ').flatMap((x, i) => x === word ? [i] : [])]));
const oa = (doi = DOI, abstract = null) => ({ doi: `https://doi.org/${doi}`, display_name: 'Synthetic ambiguity integrity research', publication_year: 2024, authorships: [], primary_location: { source: { display_name: 'Fixture journal' }, landing_page_url: `https://link.springer.com/article/${doi}` }, abstract_inverted_index: abstract == null ? null : index(abstract) });
const cr = (doi = DOI, abstract) => ({ message: { DOI: doi, title: ['Synthetic ambiguity integrity research'], abstract, resource: { primary: { URL: `https://link.springer.com/article/${doi}` } } } });
const html = (doi = DOI, abstract = ABSTRACT) => `<meta name="citation_doi" content="${doi}"><meta name="description" content="Truncated unrelated snippet..."><section data-title="Abstract"><div><h2>Abstract</h2><div><p>${abstract}</p></div></div></section><section><h2>Introduction</h2>NOT THE ABSTRACT</section>`;
const ok = json => ({ status: 200, json });
const isAi = u => u.hostname === 'synthetic-summary.invalid';
function route(url, request) {
 if (isAi(url)) { const sections = JSON.parse(JSON.parse(request.body).messages[1].content).sections; return ok({ choices: [{ message: { content: JSON.stringify({ topics: ['GNSS'], findings: '作者在合成材料中测试方法。', thoughts: '需要进一步验证。', related: [], sections: Object.fromEntries(sections.map(name => [name, ''])) }) } }] }); }
 if (url.hostname === 'api.openalex.org') return ok(oa());
 if (url.hostname === 'api.crossref.org') return ok(cr());
 if (url.hostname === 'api.semanticscholar.org') return ok({ externalIds: { DOI }, abstract: null });
 return { status: 200, text: html() };
}
async function env(t, custom = route, settings = {}) {
 const e = harness(custom, { fastTimeout: true, settings: { pdfMode: 'never', ...settings }, secrets: { 'fixture-summary': 'synthetic-summary-key' } });
 await e.plugin.onload(); t.after(() => e.plugin.onunload()); return e;
}
const note = (e, fm = {}, body = BODY, path = '论文/original.md') => e.note(path, { doi: DOI, title: 'Synthetic paper', status: 'reading', ...fm }, body);
const ai = { enabled: true, autoImport: true, baseUrl: 'https://synthetic-summary.invalid/v1', secretId: 'fixture-summary', model: 'offline-fixture' };
async function until(check) { for (let i = 0; i < 250 && !check(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(check()); }
const find = (m, label) => m.contentEl.findAll(x => x.text === label)[0];

test('abstract: original failure DOI falls through three empty APIs to DOI-verified publisher and triggers existing AI', async t => {
 const e = await env(t, route, { ai }); await e.plugin.createPaperNote(DOI);
 const f = e.app.vault.getMarkdownFiles()[0]; assert.ok(f); assert.match(f.content, /This synthetic original abstract/);
 assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Publisher'); assert.equal(e.readFm(f).摘要获取记录[0].DOI, DOI);
 assert.equal(e.calls.filter(isAi).length, 1); assert.equal(e.calls.filter(u => u.hostname === 'api.openalex.org').length, 1);
 assert.equal(e.calls.filter(u => u.hostname === 'api.crossref.org').length, 1); assert.equal(e.calls.filter(u => u.hostname === 'api.semanticscholar.org').length, 1);
 assert.ok(!f.content.includes('NOT THE ABSTRACT')); assert.ok(e.readFm(f).findings); assert.equal(e.readFm(f).status, '待读');
});

test('abstract: OpenAlex repeated-word index reconstructs original order and stops all follow-ups', async t => {
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? ok(oa(DOI, ABSTRACT)) : assert.fail('unnecessary fallback'));
 await e.plugin.createPaperNote(DOI); assert.equal(e.calls.length, 1); assert.ok(e.app.vault.getMarkdownFiles()[0].content.includes(ABSTRACT));
 assert.equal(e.readFm(e.app.vault.getMarkdownFiles()[0]).摘要获取记录[0].来源, 'OpenAlex');
});

test('abstract: Crossref JATS/XML entities are cleaned after empty OpenAlex, with no S2 or publisher query', async t => {
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? ok(oa()) : u.hostname === 'api.crossref.org' ? ok(cr(DOI, `<jats:abstract><jats:title>Abstract</jats:title><jats:p>${ABSTRACT} A &amp; B.</jats:p></jats:abstract>`)) : assert.fail('late fallback'));
 await e.plugin.createPaperNote(DOI); const f = e.app.vault.getMarkdownFiles()[0]; assert.match(f.content, /A & B\./); assert.ok(!f.content.includes('jats:')); assert.equal(e.calls.length, 2);
});

test('abstract: exact Crossref metadata fallback no longer throws away its abstract', async t => {
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? { status: 503 } : u.hostname === 'api.crossref.org' ? ok(cr(DOI, ABSTRACT)) : assert.fail('late query'));
 await e.plugin.createPaperNote(DOI); const f = e.app.vault.getMarkdownFiles()[0]; assert.ok(f.content.includes(ABSTRACT)); assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Crossref'); assert.equal(e.calls.length, 2);
});

test('abstract: Semantic Scholar abstract is accepted only with the returned exact DOI', async t => {
 const e = await env(t, u => u.hostname === 'api.semanticscholar.org' ? ok({ externalIds: { DOI: DOI.toUpperCase() }, abstract: ABSTRACT }) : route(u));
 const f = note(e); assert.equal(await e.plugin.abstracts.refresh(f), 'updated'); assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Semantic Scholar'); assert.equal(e.calls.length, 3);
});

test('abstract: mismatched API and publisher DOIs cannot write a different paper abstract', async t => {
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? ok(oa(OTHER, ABSTRACT)) : u.hostname === 'api.crossref.org' ? ok(cr(OTHER, ABSTRACT)) : u.hostname === 'api.semanticscholar.org' ? ok({ externalIds: { DOI: OTHER }, abstract: ABSTRACT }) : { status: 200, text: html(OTHER) });
 const f = note(e); assert.equal(await e.plugin.abstracts.refresh(f), 'failed'); assert.ok(!f.content.includes(ABSTRACT)); assert.match(f.content, /MY PRIVATE NOTES/); assert.equal(e.readFm(f).摘要获取记录[0].状态, '未获取');
});

test('abstract: candidate DOI-confirmed summary survives confirmation without querying every preview', async t => {
 const e = await env(t, (u, req) => isAi(u) ? route(u, req) : u.hostname === 'api.openalex.org' ? ok(oa()) : assert.fail('candidate should prevent fallback'), { ai });
 await e.plugin.createPaperNote(DOI, undefined, { doi: DOI, title: 'Confirmed', abstract: ABSTRACT, sources: ['crossref'], authors: [] });
 assert.equal(e.calls.filter(u => !isAi(u)).length, 1); assert.equal(e.calls.filter(isAi).length, 1); const f = e.app.vault.getMarkdownFiles()[0]; assert.equal(e.readFm(f).摘要获取记录[0].来源, '检索候选');
});

test('abstract: candidate belonging to another DOI is never reused', async t => {
 const e = await env(t); await e.plugin.createPaperNote(DOI, undefined, { doi: OTHER, abstract: HUMAN, sources: ['openalex'] });
 const f = e.app.vault.getMarkdownFiles()[0]; assert.ok(!f.content.includes(HUMAN)); assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Publisher');
});

test('abstract: existing manual property or original body is byte-identical and causes no network', async t => {
 const e = await env(t, () => assert.fail('manual source must not be queried'));
 for (const [fm, body] of [[{ abstract: HUMAN }, BODY], [{}, BODY.replace('## 原文摘要\n\n', `## 原文摘要\n\n${HUMAN}\n\n`)]]) {
  const f = note(e, fm, body); const before = f.content; assert.equal(await e.plugin.abstracts.refresh(f, { pasted: ABSTRACT }), 'skipped'); assert.equal(f.content, before);
 }
 assert.equal(e.writes.length, 0);
});

test('abstract: fills only an existing blank original section, preserving personal body and existing headings', async t => {
 const e = await env(t); const f = note(e); const before = f.content.split('## 研究背景')[1]; await e.plugin.abstracts.refresh(f);
 assert.equal(f.content.split('## 研究背景')[1], before); assert.equal((f.content.match(/^## /gm) ?? []).length, 3); assert.ok(!('abstract' in e.readFm(f)));
});

test('abstract: templates without abstract headings use the mapped property, with original layout unchanged', async t => {
 const e = await env(t, route, { propertyMapping: { abstract: '原始摘要文本' } }); const body = '## 阅读笔记\n\n手写内容\n'; const f = note(e, {}, body);
 await e.plugin.abstracts.refresh(f); assert.equal(e.readFm(f).原始摘要文本, ABSTRACT); assert.ok(f.content.endsWith(body)); assert.ok(!('abstract' in e.readFm(f)));
});

test('abstract: async manual edits protect new original abstract and do not start stale AI work', async t => {
 let finish; const e = await env(t, () => new Promise(resolve => { finish = resolve; }), { ai }); const f = note(e);
 const work = e.plugin.abstracts.refresh(f, { summarize: true }); await until(() => finish);
 await e.app.fileManager.processFrontMatter(f, fm => { fm.abstract = HUMAN; fm.findings = 'HUMAN FINDINGS'; }); const before = f.content;
 finish(ok(oa(DOI, ABSTRACT))); assert.equal(await work, 'skipped'); assert.equal(f.content, before); assert.equal(e.calls.filter(isAi).length, 0);
});

test('abstract: DOI edits, note moves, mapping changes and unload reject delayed writes', async t => {
 for (const mode of ['doi', 'path', 'mapping', 'unload']) {
  let finish; const e = await env(t, () => new Promise(resolve => { finish = resolve; })); const f = note(e); const work = e.plugin.abstracts.refresh(f); await until(() => finish);
  if (mode === 'doi') await e.app.fileManager.processFrontMatter(f, fm => { fm.doi = OTHER; });
  if (mode === 'path') await e.rename(f.path, '论文/moved.md');
  if (mode === 'mapping') e.plugin.settings.propertyMapping.abstract = 'differentAbstract';
  if (mode === 'unload') e.plugin.onunload();
  const before = f.content; finish(ok(oa(DOI, ABSTRACT))); await work; assert.equal(f.content, before);
 }
});

test('abstract: missing EasyScholar key and invalid PDF directory never block independent existing-note recovery', async t => {
 const e = await env(t, route, { pdfFolder: 'moved-and-missing', easyScholarSecretId: '' }); const f = note(e);
 assert.equal(await e.plugin.abstracts.refresh(f), 'updated'); assert.ok(f.content.includes(ABSTRACT)); assert.equal(e.calls.filter(u => u.hostname.includes('easyscholar')).length, 0);
});

test('abstract: DOI-verified original abstract in associated PDF is a fallback, not the entire PDF or generated prose', async t => {
 const e = harness(() => ({ status: 404 }), { fastTimeout: true, settings: { pdfMode: 'never' }, pdfPages: [`DOI: ${DOI}\nTitle\nAbstract ${ABSTRACT}\nKeywords GNSS\nIntroduction NOT THE ABSTRACT`] }); await e.plugin.onload(); t.after(() => e.plugin.onunload());
 const f = note(e, { pdf: '[[论文/pdfs/original.pdf]]' }); e.binary('论文/pdfs/original.pdf', PDF_BYTES);
 assert.equal(await e.plugin.abstracts.refresh(f), 'updated'); assert.ok(f.content.includes(ABSTRACT)); assert.ok(!f.content.includes('NOT THE ABSTRACT')); assert.equal(e.readFm(f).摘要获取记录[0].来源, '关联PDF');
});

test('abstract: unrelated or unbounded PDF text is not accepted as the original abstract', async t => {
 for (const material of [`DOI: ${OTHER} Abstract ${ABSTRACT} Keywords GNSS`, `DOI: ${DOI} ${ABSTRACT}`, `DOI: ${DOI} Abstract ${ABSTRACT}`]) {
  const e = harness(() => ({ status: 404 }), { fastTimeout: true, settings: { pdfMode: 'never' }, pdfPages: [material] }); await e.plugin.onload(); t.after(() => e.plugin.onunload());
  const f = note(e, { pdf: '[[论文/pdfs/test.pdf]]' }); e.binary('论文/pdfs/test.pdf', PDF_BYTES); assert.equal(await e.plugin.abstracts.refresh(f), 'failed'); assert.ok(!f.content.includes(ABSTRACT));
 }
});

test('abstract: generated PDF summary is retained and never relabelled as an original paper abstract', async t => {
 const generated = 'AI generated PDF abstract must remain a summary, not original evidence.';
 const e = await env(t); const f = note(e, { AI总结记录: [{ 摘要输出: generated }] }, BODY.replace('## 原文摘要\n\n', `## 原文摘要\n\n${generated}\n\n`));
 await e.plugin.abstracts.refresh(f); assert.ok(f.content.includes(generated)); assert.equal(e.readFm(f).abstract, ABSTRACT); assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Publisher');
});

test('abstract: manual paste records user-confirmed provenance and optional AI summary without remote retrieval', async t => {
 const e = await env(t, (u, req) => isAi(u) ? route(u, req) : assert.fail('paste should not fetch'), { ai }); const f = note(e);
 assert.equal(await e.plugin.abstracts.refresh(f, { pasted: ABSTRACT, summarize: true }), 'updated'); assert.equal(e.readFm(f).摘要获取记录[0].来源, '用户粘贴'); assert.equal(e.calls.filter(isAi).length, 1);
 assert.equal(await e.plugin.abstracts.refresh(note(e, {}, BODY, '论文/short.md'), { pasted: 'Just a title...' }), 'failed'); assert.equal(e.calls.filter(isAi).length, 1);
});

test('abstract: current and batch operations use existing commands, count missing sources and preserve complete notes', async t => {
 const e = await env(t); const missing = note(e), full = note(e, { abstract: HUMAN }, BODY, '论文/full.md'); const fullBefore = full.content;
 e.commands.get('batch-refresh-all').callback(); const m = e.modal.at(-1); m.selection = { metadata: false, metrics: false, missing: true, abstract: true };
 assert.deepEqual((await m.selectedFiles()).map(f => f.path), [missing.path]); await m.execute(); assert.equal(full.content, fullBefore); assert.ok(missing.content.includes(ABSTRACT));
 assert.ok(find(m, '完成：更新 1，跳过 0，失败或部分失败 0'));
 e.app.activeFile = missing; e.commands.get('refresh-current-note').checkCallback(false); assert.ok(find(e.modal.at(-1), '粘贴原始摘要'));
 find(e.modal.at(-1), '粘贴原始摘要').onclick(); assert.equal(e.modal.at(-1).title, '粘贴原始摘要'); assert.equal(e.commands.size, 7);
});

test('abstract: same DOI requests coalesce, positive cache is reused, and explicit force refresh bypasses cache', async t => {
 let finish; const e = await env(t, () => new Promise(resolve => { finish = resolve; })); const a = note(e), b = note(e, {}, BODY, '论文/duplicate.md');
 const x = e.plugin.abstracts.refresh(a), y = e.plugin.abstracts.refresh(b); await until(() => finish); assert.equal(e.calls.length, 1); finish(ok(oa(DOI, ABSTRACT)));
 await Promise.all([x, y]); assert.ok(a.content.includes(ABSTRACT)); assert.ok(b.content.includes(ABSTRACT)); const c = note(e, {}, BODY, '论文/third.md'); await e.plugin.abstracts.refresh(c); assert.equal(e.calls.length, 1);
 const forced = e.plugin.abstracts.resolver.resolve(DOI, {}, true); await until(() => e.calls.length === 2); finish(ok(oa(DOI, ABSTRACT))); assert.equal((await forced).text, ABSTRACT);
});

test('abstract: rate limits honor cooldown, failures are not permanently cached, and network errors stay isolated', async t => {
 let recover = false; const e = await env(t, u => recover && u.hostname === 'api.openalex.org' ? ok(oa(DOI, ABSTRACT)) : u.hostname === 'api.semanticscholar.org' ? { status: 429, headers: { 'retry-after': '120' } } : { status: 404 });
 const a = note(e); assert.equal(await e.plugin.abstracts.refresh(a), 'failed'); recover = true; assert.equal(await e.plugin.abstracts.refresh(a), 'updated');
 const b = note(e, { doi: OTHER }, BODY, '论文/other.md'); await e.plugin.abstracts.refresh(b);
 assert.equal(e.calls.filter(u => u.hostname === 'api.semanticscholar.org').length, 1); assert.ok(e.readFm(b).摘要获取记录[0].尝试.some(x => x.status === 'cooldown'));
});

test('abstract: sparse, conflicting and invalid inverted indices never create corrupted evidence', async t => {
 for (const bad of [{ 'First': [0], 'gap': [100] }, { 'wrong': [-1] }, { 'same': [0], 'different': [0] }, { 'word': [0.5] }]) {
  const e = await env(t, u => u.hostname === 'api.openalex.org' ? ok({ ...oa(), abstract_inverted_index: bad }) : route(u)); const f = note(e); await e.plugin.abstracts.refresh(f); assert.equal(e.readFm(f).摘要获取记录[0].来源, 'Publisher');
 }
});

test('abstract: unsafe URL, snippet-only publisher HTML and unverified reference DOIs are rejected', async t => {
 for (const page of [`<meta name="citation_doi" content="${DOI}"><meta name="description" content="${ABSTRACT}">`, `<meta name="citation_doi" content="${OTHER}"><p>Reference ${DOI}</p><section data-title="Abstract">${ABSTRACT}</section>`]) {
  const e = await env(t, u => u.hostname === 'link.springer.com' ? { status: 200, text: page } : { status: 404 }); const f = note(e); assert.equal(await e.plugin.abstracts.refresh(f), 'failed'); assert.ok(!f.content.includes(ABSTRACT));
 }
 const e = await env(t, () => ({ status: 404 })); const result = await e.plugin.abstracts.resolver.resolve('10.1234/private', { publisherUrl: 'http://127.0.0.1/private' }); assert.equal(result.text, ''); assert.ok(!e.calls.some(u => u.hostname === '127.0.0.1'));
});

test('abstract: JSON-LD and dedicated full abstract metadata require DOI identity', async t => {
 for (const page of [`<script type="application/ld+json">${JSON.stringify({ '@type': 'ScholarlyArticle', identifier: DOI, abstract: ABSTRACT })}</script>`, `<meta name="citation_doi" content="${DOI}"><meta name="citation_abstract" content="${ABSTRACT}">`]) {
  const e = await env(t, u => u.hostname === 'link.springer.com' ? { status: 200, text: page } : { status: 404 }); const f = note(e); assert.equal(await e.plugin.abstracts.refresh(f), 'updated'); assert.ok(f.content.includes(ABSTRACT));
 }
});

test('abstract: invalid mappings and non-text existing abstracts fail before any network request', async t => {
 const e = await env(t, () => assert.fail('invalid properties must stop before network')); const f = note(e, { abstract: ['not text'] }); assert.equal(await e.plugin.abstracts.refresh(f), 'failed');
 e.plugin.settings.propertyMapping.abstract = 'doi'; assert.equal(await e.plugin.abstracts.refresh(note(e)), 'failed'); assert.equal(e.calls.length, 0);
});

test('abstract: concurrent different DOIs queue requests to the same host instead of bursting', async t => {
 const pending = []; const e = await env(t, u => new Promise(resolve => pending.push({ u, resolve })));
 const first = e.plugin.abstracts.resolver.resolve(DOI), second = e.plugin.abstracts.resolver.resolve(OTHER);
 await until(() => pending.length === 1); assert.equal(e.calls.length, 1);
 pending[0].resolve(ok(oa(DOI, ABSTRACT))); await first; await until(() => pending.length === 2);
 pending[1].resolve(ok(oa(OTHER, ABSTRACT))); assert.equal((await second).text, ABSTRACT); assert.equal(e.calls.length, 2);
});

test('abstract: network/auth failures retain the note, do not echo response bodies and do not retry blocked hosts', async t => {
 const PRIVATE = 'synthetic-sensitive-error-body';
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? Promise.reject(Error(PRIVATE)) : { status: 403, text: PRIVATE });
 const f = note(e); assert.equal(await e.plugin.abstracts.refresh(f), 'failed');
 assert.ok(!JSON.stringify(e.readFm(f)).includes(PRIVATE)); assert.ok(!e.notices.join(' ').includes(PRIVATE));
 const count = e.calls.filter(u => u.hostname === 'api.crossref.org').length; await e.plugin.abstracts.refresh(f);
 assert.equal(e.calls.filter(u => u.hostname === 'api.crossref.org').length, count); assert.match(f.content, /MY PRIVATE NOTES/);
});

test('abstract: ordinary metadata refresh also preserves an existing manually entered original abstract', async t => {
 const e = await env(t, u => u.hostname === 'api.openalex.org' ? ok(oa(DOI, ABSTRACT)) : assert.fail('no fallback needed'));
 const f = note(e, { abstract: HUMAN }); const body = f.content.slice(f.content.indexOf('## 原文摘要'));
 assert.equal(await e.plugin.refreshNoteMetadata(f, true, true), 'updated'); assert.equal(e.readFm(f).abstract, HUMAN); assert.ok(f.content.endsWith(body));
});
