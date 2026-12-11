import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, PDF_BYTES } from './obsidian-stub.mjs';

const ABSTRACT = 'This synthetic research studies GNSS ambiguity fixing, compares two methods using simulated observations, and reports improved reliability with limitations for real-world validation.';
const KEY = 'offline-synthetic-ai-fixture';
const AI = { enabled: true, autoImport: true, baseUrl: 'https://ai.example/v1', model: 'fixture-model', secretId: 'fixture-ai', prompt: '' };
const BODY = `## 摘要\n\n${ABSTRACT}\n\n## 阅读笔记\n\n## 研究背景与问题\n\n## 研究思考\n\n## 方法与数据\n\n## 结果与结论\n\n## 相关文献与知识\n\n`;
const metadata = { doi: '10.1234/ai-fixture', title: 'Synthetic GNSS research', publication_year: 2024, authorships: [{ author: { display_name: 'Fixture Author' } }], primary_location: { source: { display_name: 'Fixture Journal' } }, abstract_inverted_index: Object.fromEntries(ABSTRACT.split(' ').map((word, i) => [word + (word === 'and' ? i : ''), [i]])) };
const isAi = url => url.hostname === 'ai.example';
const userInput = request => JSON.parse(JSON.parse(request.body).messages[1].content);
function response(request, transform = value => value) {
 const input = userInput(request);
 const summary = transform({ topics: ['GNSS', 'ambiguity fixing'], findings: '作者在合成数据中比较了两种固定方法。', thoughts: '需要真实观测验证泛化性。', related: ['GNSS基础', '不存在的知识'], sections: Object.fromEntries(input.sections.map(name => [name, `${name}的详细总结：作者比较方法，实验仅依据合成材料。`])) });
 return { status: 200, json: { choices: [{ message: { content: JSON.stringify(summary) } }] } };
}
async function env(options = {}) {
 const e = harness(options.route ?? ((url, request) => isAi(url) ? response(request) : { status: 200, json: url.hostname.includes('openalex') ? metadata : {} }), {
  ...options, secrets: { 'fixture-ai': KEY, ...options.secrets }, settings: { pdfMode: 'never', ai: AI, ...options.settings },
 });
 await e.plugin.onload(); return e;
}
const requests = e => e.requests.filter(r => isAi(new URL(r.url)));
const paper = (e, fm = {}, body = BODY, path = '论文/sample.md') => e.note(path, { title: 'Fixture paper', doi: '10.1234/fixture', status: 'reading', ...fm }, body);
const summary = (e, f, basis = 'abstract', signal, deepen = false) => e.plugin.ai.summarize(f, basis, signal, undefined, deepen);
const find = (m, text) => m.contentEl.findAll(x => x.text === text)[0];
async function until(check) { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 5)); assert.ok(check()); }

test('AI: defaults are opt-in; disabled import does not call AI or persist secrets', async () => {
 const e = harness(url => ({ status: 200, json: url.hostname.includes('openalex') ? metadata : {} })); await e.plugin.onload();
 assert.equal(e.plugin.settings.ai.enabled, false); await e.plugin.createPaperNote(metadata.doi);
 assert.equal(requests(e).length, 0); assert.ok(!JSON.stringify(e.saved).includes(KEY));
});

test('AI: DOI import automatically fills properties and existing empty sections, never the reading notebook', async () => {
 const e = await env(); e.note('知识/GNSS基础.md', {}, 'PRIVATE UNRELATED KNOWLEDGE'); await e.plugin.createPaperNote(metadata.doi);
 const f = [...e.files.values()].find(f => f.path.startsWith('论文/') && f.extension === 'md');
 assert.equal(requests(e).length, 1); const fm = e.readFm(f);
 assert.deepEqual(fm.topics, ['GNSS', 'ambiguity fixing']); assert.match(fm.findings, /作者/); assert.match(fm.thoughts, /^AI 研究思考/);
 assert.deepEqual(fm.related, ['[[知识/GNSS基础]]']); assert.equal(fm.status, '待读'); assert.equal(fm.doi, metadata.doi);
 for (const name of ['研究背景与问题', '研究思考', '方法与数据', '结果与结论', '相关文献与知识']) assert.match(f.content, new RegExp(`${name}的详细总结`));
 assert.match(f.content, /## 阅读笔记\n\n## 研究背景/); assert.equal((f.content.match(/^## /gm) ?? []).length, 7);
 assert.equal(fm.AI总结记录[0].依据, '论文摘要'); assert.equal(fm.AI总结记录[0].模型, AI.model); assert.match(fm.AI总结记录[0].生成时间, /^\d{4}-/);
 const payload = requests(e)[0].body; assert.ok(!payload.includes('PRIVATE UNRELATED')); assert.ok(!payload.includes('知识/GNSS基础')); assert.ok(!payload.includes('reading'));
 assert.ok(!JSON.stringify(e.saved).includes(KEY)); assert.equal(JSON.parse(requests(e)[0].body).response_format.type, 'json_object');
});

test('AI: title search preview never sends candidates to the AI', async () => {
 const e = await env({ settings: { searchAsYouType: false, searchSources: { openalex: true, arxiv: false, crossref: false, inspire: false, semanticscholar: false } }, route: (url, request) => isAi(url) ? response(request) : { status: 200, json: { results: [metadata] } } });
 e.plugin.openSearch(); const m = e.modal.at(-1), query = m.contentEl.findAll(x => x.tag === 'input')[0]; query.value = 'GNSS'; query.events.keydown({ key: 'Enter', preventDefault() {} });
 await until(() => m.contentEl.findAll(x => x.cls === 'eps1-candidate').length);
 assert.equal(requests(e).length, 0); assert.equal(e.writes.length, 0);
});

test('AI: custom existing note/template names and numeric heading prefixes adapt without new layout or duplicate properties', async () => {
 const e = await env({ settings: { templatePath: 'Templates/current.md' } });
 e.binary('Templates/current.md', '---\n主题: []\n核心发现:\n研究思考:\n相关知识: []\n---\n');
 const f = e.note('论文/custom.md', { 标题: '题名', DOI: '10.1234/custom', 摘要: ABSTRACT }, '## 01 研究背景与问题\n\n## 02 研究内容与方法\n\n## 阅读笔记\n\n');
 assert.equal(await summary(e, f), 'updated'); const fm = e.readFm(f);
 assert.ok(fm.主题.length); assert.ok(fm.核心发现); assert.ok(!('topics' in fm)); assert.match(f.content, /01 研究背景与问题的详细总结/);
 assert.equal((f.content.match(/^## /gm) ?? []).length, 3); assert.match(f.content, /## 阅读笔记\n\n$/);
});

test('AI: custom prompt setting is sent verbatim, note prose and unrelated notes are not sent', async () => {
 const e = await env({ settings: { ai: { ...AI, prompt: '请重点评价实验可复现性。' } } });
 const f = paper(e, { thoughts: 'PRIVATE PROPERTY' }, BODY.replace('## 阅读笔记\n\n', '## 阅读笔记\n\nPRIVATE HANDWRITING\n\n'));
 await summary(e, f); const input = userInput(requests(e)[0]); assert.equal(input.instructions, '请重点评价实验可复现性。');
 assert.ok(!requests(e)[0].body.includes('PRIVATE')); assert.match(f.content, /PRIVATE HANDWRITING/); assert.equal(e.readFm(f).thoughts, 'PRIVATE PROPERTY');
});

test('AI: all manual properties and non-empty body sections are protected byte for byte', async () => {
 const e = await env(); const f = paper(e, { topics: ['manual'], findings: 'my finding', thoughts: 'my thought', related: ['[[manual]]'], authors: ['Ada'], journal: 'Journal', year: 2024, impact_factor: 9, read_date: '2026-12-11' }, BODY.replace('## 方法与数据\n\n', '## 方法与数据\n\nMY METHODS\n\n'));
 const before = e.readFm(f); await summary(e, f); const after = e.readFm(f);
 for (const [key, value] of Object.entries(before)) assert.deepEqual(after[key], value, key);
 assert.match(f.content, /## 方法与数据\n\nMY METHODS\n\n/); assert.match(f.content, /## 阅读笔记\n\n/);
 const crlf = paper(e, {}, BODY.replaceAll('\n', '\r\n'), '论文/crlf.md'); await summary(e, crlf); assert.match(crlf.content, /## 阅读笔记\r\n\r\n## 研究背景/); assert.match(crlf.content, /依据论文摘要生成：\r\n/);
});

test('AI: manual edits made while the network is pending survive both body and frontmatter writes', async () => {
 let finish, request; const e = await env({ route: (_, req) => { request = req; return new Promise(r => { finish = r; }); } });
 const f = paper(e); const work = summary(e, f); await until(() => finish);
 await e.app.fileManager.processFrontMatter(f, fm => { fm.findings = 'NEW MANUAL'; fm.status = 'finished'; });
 await e.app.vault.process(f, s => s.replace('## 方法与数据\n\n', '## 方法与数据\n\nNEW BODY\n\n'));
 finish(response(request)); assert.equal(await work, 'updated'); assert.equal(e.readFm(f).findings, 'NEW MANUAL'); assert.equal(e.readFm(f).status, 'finished'); assert.match(f.content, /NEW BODY/);
});

test('AI: changed source abstract aborts stale output', async () => {
 let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const f = paper(e);
 const work = summary(e, f); await until(() => finish); f.content = f.content.replace(ABSTRACT, ABSTRACT + ' Updated evidence.'); const before = f.content;
 finish(response(req)); assert.equal(await work, 'failed'); assert.equal(f.content, before); assert.ok(e.notices.some(x => /摘要已修改/.test(x)));
});

test('AI: changed DOI rejects asynchronous output without changing original metadata', async () => {
 let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const f = paper(e);
 const work = summary(e, f); await until(() => finish); await e.app.fileManager.processFrontMatter(f, fm => { fm.doi = '10.1234/new'; }); const before = f.content;
 finish(response(req)); assert.equal(await work, 'failed'); assert.equal(f.content, before);
});

test('AI: missing abstract never falls back to title or auto PDF; imported note is still created', async () => {
 const e = await env({ route: () => ({ status: 200, json: { ...metadata, abstract_inverted_index: undefined } }) }); await e.plugin.createPaperNote(metadata.doi);
 assert.equal(requests(e).length, 0); assert.ok([...e.files.values()].some(f => f.extension === 'md')); assert.ok(e.notices.some(x => /缺少可靠摘要/.test(x)));
});

test('AI: repeats and cache survive reloads, and clearing a field reuses the cached result', async () => {
 const e = await env(); const f = paper(e); await summary(e, f); assert.equal(await summary(e, f), 'skipped'); assert.equal(requests(e).length, 1);
 await e.app.fileManager.processFrontMatter(f, fm => { fm.findings = null; }); assert.equal(await summary(e, f), 'updated'); assert.equal(requests(e).length, 1);
 const reload = await env({ settings: { aiCache: JSON.parse(JSON.stringify(e.plugin.settings.aiCache)) } }); const copy = paper(reload);
 await summary(reload, copy); assert.equal(requests(reload).length, 0); assert.equal(reload.readFm(copy).AI总结记录[0].缓存命中, true);
});

test('AI: duplicate pending summaries do not issue a second paid request', async () => {
 let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const f = paper(e);
 const first = summary(e, f); await until(() => finish); assert.equal(await summary(e, f), 'skipped'); assert.equal(requests(e).length, 1); finish(response(req)); await first;
});

test('AI: identical evidence across notes merges pending requests and caches one response', async () => {
 let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const a = paper(e), b = paper(e, {}, BODY, '论文/b.md');
 const first = summary(e, a); await until(() => finish); const second = summary(e, b); await new Promise(r => setTimeout(r, 20)); assert.equal(requests(e).length, 1); finish(response(req));
 assert.deepEqual(await Promise.all([first, second]), ['updated', 'updated']); assert.equal(requests(e).length, 1);
});

test('AI: cancellation discards pending output and prevents retries or writes', async () => {
 let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const f = paper(e), before = f.content, controller = new AbortController();
 const work = summary(e, f, 'abstract', controller.signal); await until(() => finish); controller.abort(); assert.equal(await work, 'cancelled'); finish(response(req));
 await new Promise(r => setTimeout(r, 10)); assert.equal(f.content, before); assert.equal(requests(e).length, 1); assert.equal(Object.keys(e.plugin.settings.aiCache).length, 0);
});

test('AI: disable and plugin unload cancel tasks and prevent late writes', async () => {
 for (const mode of ['disable', 'unload']) {
  let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const f = paper(e), before = f.content;
  const work = summary(e, f); await until(() => finish);
  if (mode === 'unload') e.plugin.onunload(); else { e.plugin.settings.ai.enabled = false; e.plugin.ai.cancelAll(); }
  assert.equal(await work, 'cancelled'); finish(response(req)); assert.equal(f.content, before);
 }
});

test('AI: malformed JSON, wrong fields/types, absent sections and unsafe body are rejected without note writes', async () => {
 const transforms = [x => ({ ...x, topics: 'wrong' }), x => ({ ...x, findings: '' }), x => ({ ...x, related: [3] }), x => ({ ...x, status: 'read' }), x => ({ ...x, sections: {} }), x => ({ ...x, sections: Object.fromEntries(Object.keys(x.sections).map(k => [k, '# INJECTED HEADING'])) })];
 for (const transform of transforms) {
  const e = await env({ route: (_, req) => response(req, transform) }); const f = paper(e), before = f.content;
  assert.equal(await summary(e, f), 'failed'); assert.equal(f.content, before); assert.equal(Object.keys(e.plugin.settings.aiCache).length, 0);
 }
 const e = await env({ route: () => ({ status: 200, json: { choices: [{ message: { content: '```json\n{}\n```' } }] } }) }); const f = paper(e), before = f.content;
 assert.equal(await summary(e, f), 'failed'); assert.equal(f.content, before);
});

test('AI: 401, 400, network failure and timeouts preserve import and never echo credentials', async () => {
 for (const mode of ['401', '400', 'network', 'timeout']) {
  const e = await env({ fastTimeout: true, route: (url, req) => {
   if (!isAi(url)) return { status: 200, json: url.hostname.includes('openalex') ? metadata : {} };
   if (mode === 'network') throw new Error(`Private Authorization ${KEY}`);
   if (mode === 'timeout') return new Promise(() => {});
   return { status: Number(mode), json: { error: KEY } };
  } });
  await e.plugin.createPaperNote(metadata.doi); assert.ok([...e.files.values()].some(f => f.extension === 'md')); assert.equal(requests(e).length, 1); assert.ok(!JSON.stringify(e.notices).includes(KEY));
 }
});

test('AI: retries bounded 429/5xx responses, recovers, and stops after three attempts', async () => {
 for (const succeeds of [true, false]) {
  let n = 0; const e = await env({ fastTimeout: true, route: (_, req) => ++n < 3 || !succeeds ? { status: n === 1 ? 429 : 503 } : response(req) }); const f = paper(e);
  assert.equal(await summary(e, f), succeeds ? 'updated' : 'failed'); assert.equal(n, 3);
 }
});

test('AI: PDF manual summary uses only associated local text and records full-text provenance', async () => {
 const full = 'Synthetic complete PDF evidence: the method estimates ambiguities with conditional constraints and evaluates performance on a controlled dataset.';
 const e = await env({ pdfPages: [full, full + ' Second page.'] }); const f = paper(e, { pdf: '[[论文/pdfs/fixture.pdf]]' }, BODY.replace(ABSTRACT, '')); e.binary('论文/pdfs/fixture.pdf', PDF_BYTES);
 assert.equal(await summary(e, f, 'pdf'), 'updated'); const input = userInput(requests(e)[0]); assert.match(input.material, /第 1 页/); assert.match(input.material, /Second page/); assert.match(input.evidence, /全文/);
 assert.equal(e.readFm(f).AI总结记录[0].依据, 'PDF全文（文本提取，无OCR）'); assert.match(f.content, /依据PDF全文生成/);
});

test('AI: absent, scanned, mixed blank pages, oversized text and extraction errors never send title-only requests', async () => {
 for (const variant of ['absent', 'blank', 'mixed', 'long', 'error']) {
  const e = await env({ pdfPages: variant === 'mixed' ? [ABSTRACT, ''] : variant === 'long' ? ['x'.repeat(180001)] : variant === 'error' ? [ABSTRACT] : [''], pdfError: variant === 'error' });
  const f = paper(e, { pdf: '[[论文/pdfs/fixture.pdf]]' }); if (variant !== 'absent') e.binary('论文/pdfs/fixture.pdf', PDF_BYTES); const before = f.content;
  assert.equal(await summary(e, f, 'pdf'), 'failed', variant); assert.equal(requests(e).length, 0); assert.equal(f.content, before);
 }
});

test('AI: explicit PDF deepening replaces only untouched generated content; all human edits remain', async () => {
 const e = await env({ pdfPages: [ABSTRACT + ' Full-text evidence.'] }); const f = paper(e, { pdf: '[[论文/pdfs/fixture.pdf]]' }); e.binary('论文/pdfs/fixture.pdf', PDF_BYTES);
 await summary(e, f); await e.app.fileManager.processFrontMatter(f, fm => { fm.findings = 'HUMAN FINDING'; }); await e.app.vault.process(f, s => s.replace(/依据论文摘要生成：\n方法与数据的详细总结：[^\n]+/, 'HUMAN METHODS'));
 assert.equal(await summary(e, f, 'pdf', undefined, true), 'updated'); assert.equal(requests(e).length, 2); assert.equal(e.readFm(f).findings, 'HUMAN FINDING'); assert.match(f.content, /HUMAN METHODS/); assert.match(f.content, /依据PDF全文生成/); assert.match(f.content, new RegExp(ABSTRACT));
 await summary(e, f, 'pdf', undefined, true); assert.equal(requests(e).length, 2);
});

test('AI: batch summarizes sequentially, isolates missing sources and reuses identical cache', async () => {
 const e = await env(); const a = paper(e), b = paper(e, {}, BODY, '论文/b.md'), c = paper(e, {}, '## 阅读笔记\n\n', '论文/c.md');
 const progress = []; await e.plugin.ai.batch([a, c, b], new AbortController().signal, (...v) => progress.push(v));
 assert.equal(requests(e).length, 1); assert.deepEqual(structuredClone(progress.at(-1)[2]), { updated: 2, skipped: 0, failed: 1, cancelled: 0 }); assert.equal(e.readFm(c).findings, undefined);
});

test('AI: batch cancel stops queued notes after the first pending call', async () => {
 for (const mode of ['window', 'global']) {
  let finish, req; const e = await env({ route: (_, r) => { req = r; return new Promise(resolve => { finish = resolve; }); } }); const a = paper(e), b = paper(e, {}, BODY, '论文/b.md'), controller = new AbortController();
  const work = e.plugin.ai.batch([a, b], controller.signal, () => {}); await until(() => finish); if (mode === 'window') controller.abort(); else e.plugin.ai.cancelAll(); await work; finish(response(req)); assert.equal(requests(e).length, 1); assert.equal(e.readFm(b).findings, undefined);
 }
});

test('AI: ambiguous knowledge names and nonexistent knowledge do not create links or notes', async () => {
 const e = await env(); e.note('知识/a/GNSS基础.md', {}, 'Private'); e.note('知识/b/GNSS基础.md', {}, 'Private'); const f = paper(e), count = e.files.size;
 await summary(e, f); assert.equal(e.files.size, count); assert.equal(e.readFm(f).related, undefined);
});

test('AI: missing credential, invalid URL, HTTP outside localhost and alias conflicts fail before network', async () => {
 for (const ai of [{ ...AI, secretId: '' }, { ...AI, model: '' }, { ...AI, baseUrl: 'http://remote.example/v1' }, { ...AI, baseUrl: 'https://secret@ai.example/v1' }, { ...AI, baseUrl: 'https://ai.example/v1?key=private' }]) {
  const e = await env({ settings: { ai } }); const f = paper(e), before = f.content; assert.equal(await summary(e, f), 'failed'); assert.equal(requests(e).length, 0); assert.equal(f.content, before);
 }
 const e = await env(), f = paper(e, { findings: '', 核心发现: '' }), before = f.content; assert.equal(await summary(e, f), 'failed'); assert.equal(f.content, before); assert.equal(requests(e).length, 0);
 const invalid = await env({ settings: { propertyMapping: { findings: 'doi' } } }), protectedNote = paper(invalid), original = protectedNote.content;
 assert.equal(await summary(invalid, protectedNote), 'failed'); assert.equal(protectedNote.content, original); assert.equal(requests(invalid).length, 0);
});

test('AI: source/provider/prompt changes bypass stale cache and secret response is rejected', async () => {
 const e = await env(); const f = paper(e); await summary(e, f);
 await e.app.fileManager.processFrontMatter(f, fm => { fm.findings = null; }); e.plugin.settings.ai.prompt = 'new prompt'; await summary(e, f); assert.equal(requests(e).length, 2);
 const bad = await env({ route: (_, req) => response(req, x => ({ ...x, findings: KEY })) }), b = paper(bad), before = b.content; assert.equal(await summary(bad, b), 'failed'); assert.equal(b.content, before); assert.ok(!JSON.stringify(bad.saved).includes(KEY));
});

test('AI: command/modal confirmation, source choice, progress and settings work without immediate network', async () => {
 const e = await env(); const f = paper(e); e.app.activeFile = f; e.tabs[0].display(); assert.equal(requests(e).length, 0);
 assert.ok(e.tabs[0].containerEl.findAll(x => x.text === '取消任务').length); e.commands.get('ai-summarize-current').checkCallback(false); const m = e.modal.at(-1);
 assert.equal(requests(e).length, 0); assert.ok(find(m, '确认总结')); await find(m, '确认总结').onclick(); assert.equal(requests(e).length, 1); assert.ok(find(m, '总结完成。'));
 e.commands.get('ai-summarize-batch').checkCallback(false); assert.equal(requests(e).length, 1); find(e.modal.at(-1), '取消').onclick(); assert.equal(requests(e).length, 1);
});

test('AI: absent evidence chapters stay blank and no headings are created from model content', async () => {
 const e = await env({ route: (_, req) => response(req, x => ({ ...x, sections: Object.fromEntries(Object.keys(x.sections).map(k => [k, ''])) })) }); const f = paper(e);
 await summary(e, f); assert.match(f.content, /## 研究背景与问题\n\n## 研究思考/); assert.equal((f.content.match(/^## /gm) ?? []).length, 7);
});

test('AI: nested reading-note sections, code fences and repeated headings are preserved', async () => {
 const e = await env(); const protectedBody = '## 阅读笔记\n\n### 我的研究思考\n\n### 方法与数据\n\n';
 const body = `## 摘要\n\n${ABSTRACT}\n\n${protectedBody}## 结果与结论\n\n\x60\x60\x60md\n## 研究背景与问题\n\x60\x60\x60\n\n## 研究思考\n\n## 研究思考\n\n`;
 const f = paper(e, {}, body); await summary(e, f); assert.ok(f.content.includes(protectedBody)); assert.ok(f.content.includes('```md\n## 研究背景与问题\n```')); assert.match(f.content, /## 研究思考\n\n## 研究思考\n\n$/);
 const input = userInput(requests(e)[0]); assert.ok(!input.sections.includes('我的研究思考')); assert.ok(!input.sections.includes('方法与数据')); assert.ok(!input.sections.includes('研究背景与问题'));
});

test('AI: original-abstract headings in the existing vault template are reusable and PDF-generated abstracts are not relabelled', async () => {
 const e = await env(); const f = paper(e, {}, BODY.replace('## 摘要', '## 原文摘要')); assert.equal(await summary(e, f), 'updated'); assert.equal(requests(e).length, 1);
 const pdf = await env({ pdfPages: [ABSTRACT] }); const g = paper(pdf, { pdf: '[[论文/pdfs/fixture.pdf]]' }, BODY.replace(ABSTRACT, '')); pdf.binary('论文/pdfs/fixture.pdf', PDF_BYTES);
 await summary(pdf, g, 'pdf'); await pdf.app.fileManager.processFrontMatter(g, fm => { fm.findings = null; });
 assert.equal(await summary(pdf, g, 'abstract'), 'failed'); assert.equal(requests(pdf).length, 1);
});
