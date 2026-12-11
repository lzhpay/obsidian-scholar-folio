import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { harness } from '../test/obsidian-stub.mjs';

const replay = process.argv.includes('--replay');
assert.ok(replay || process.argv.includes('--live'), 'Use --live for public requests or --replay for saved responses; neither calls a real AI service');
const root = resolve(import.meta.dirname, '..');
mkdirSync(resolve(root, 'dist'), { recursive: true });
const bundle = resolve(root, 'dist/current-abstract-probe.mjs');
await build({ entryPoints: [resolve(root, 'src/abstract-resolver.ts')], outfile: bundle, bundle: true, platform: 'browser', format: 'esm' });
globalThis.window = globalThis;
const { AbstractResolver } = await import(pathToFileURL(bundle).href);
const papers = JSON.parse(readFileSync(resolve(root, 'test/fixtures/abstracts/live-sample.json'), 'utf8')).papers;
const checkpoint = resolve(root, 'reports/current-abstract-live.json');
const output = existsSync(checkpoint) ? JSON.parse(readFileSync(checkpoint, 'utf8')) : { started: new Date().toISOString(), rows: [], requests: 0 };
const last = new Map(), denied = new Map();
const hash = s => createHash('sha256').update(s).digest('hex');
async function get(url) {
 const host = new URL(url).hostname;
 if ((denied.get(host) ?? 0) > Date.now()) return { status: 429, text: '', deferred: true, reason: 'host cooldown after access denial/rate limit' };
 await new Promise(r => setTimeout(r, Math.max(0, (last.get(host) ?? 0) + 1200 - Date.now()))); last.set(host, Date.now()); output.requests++;
 try {
  const response = await fetch(url, { signal: AbortSignal.timeout(22000), headers: { 'User-Agent': 'Scholar-Folio-abstract-validation/1.3.2' } });
  const text = await response.text(), headers = Object.fromEntries(['content-type', 'retry-after'].map(k => [k, response.headers.get(k) ?? '']));
  if ([401, 403, 429].includes(response.status)) denied.set(host, Date.now() + Math.max(60, Number(headers['retry-after']) || 900) * 1000);
  return { status: response.status, text, headers, fetchedAt: new Date().toISOString(), finalUrl: response.url };
 } catch (error) { return { status: 0, text: '', error: error.name, fetchedAt: new Date().toISOString() }; }
}
const json = r => { try { return JSON.parse(r.text); } catch { return {}; } };
function sourceOf(url) { return url.includes('api.openalex.org') ? 'OpenAlex' : url.includes('api.crossref.org') ? 'Crossref' : url.includes('api.semanticscholar.org') ? 'Semantic Scholar' : 'Publisher'; }
for (const paper of papers) {
 const storedIndex = output.rows.findIndex(row => row.doi === paper.doi);
 if (!replay && storedIndex >= 0) continue;
 assert.ok(!replay || storedIndex >= 0, 'Replay requires all saved responses');
 const doi = paper.doi, responses = replay ? output.rows[storedIndex].responses : {};
 const urls = {
  OpenAlex: `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}`,
  Crossref: `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
  'Semantic Scholar': `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=title,abstract,externalIds,url`,
  Publisher: paper.url,
 };
 // Independent diagnostics intentionally inspect all sources, unlike the production short-circuit path.
 if (!replay) for (const [source, url] of Object.entries(urls)) responses[source] = { url, ...await get(url) };
 const sourceResults = {};
 for (const source of Object.keys(responses)) {
  const resolver = new AbstractResolver(async url => responses[sourceOf(url)]);
  const all = ['OpenAlex', 'Crossref', 'Semantic Scholar', 'Publisher'];
  const result = await resolver.resolve(doi, { publisherUrl: paper.url, attempts: all.filter(s => s !== source).map(s => ({ source: s, status: 'diagnostic-skip' })) });
  sourceResults[source] = { success: !!result.text, length: result.text.length, sha256: hash(result.text), attempts: result.attempts, text: result.text };
 }
 const productionCalls = [];
 const combined = await new AbstractResolver(async url => { productionCalls.push(sourceOf(url)); return responses[sourceOf(url)]; }).resolve(doi, { publisherUrl: paper.url });
 let aiCalls = 0;
 const e = harness((url, request) => {
  if (url.hostname === 'synthetic-ai.invalid') {
   aiCalls++; const sections = JSON.parse(JSON.parse(request.body).messages[1].content).sections;
   return { status: 200, json: { choices: [{ message: { content: JSON.stringify({ topics: ['GNSS'], findings: '离线模拟的总结结果，验证摘要交接。', thoughts: '应结合论文原文人工核对。', related: [], sections: Object.fromEntries(sections.map(s => [s, ''])) }) } }] } };
  }
  const response = responses[sourceOf(url.href)]; return { ...response, json: json(response) };
 }, { settings: { pdfMode: 'never', ai: { enabled: true, autoImport: true, baseUrl: 'https://synthetic-ai.invalid/v1', model: 'offline-summary-handoff', secretId: 'synthetic-key' } }, secrets: { 'synthetic-key': 'offline-only-key' }, fastTimeout: true });
 await e.plugin.onload(); await e.plugin.createPaperNote(doi);
 const imported = e.app.vault.getMarkdownFiles().find(f => f.path.startsWith('论文/'));
 const row = { ...paper, responses, sourceResults, combined: { ...combined, sha256: hash(combined.text) }, productionCalls, importCreated: !!imported, aiTriggeredWithMock: aiCalls === 1, actualAiRequests: 0, importedProvenance: imported ? e.readFm(imported).摘要获取记录 : null };
 e.plugin.onunload();
 if (storedIndex >= 0) output.rows[storedIndex] = row; else output.rows.push(row);
 writeFileSync(checkpoint, JSON.stringify(output, null, 2));
 console.log(`${output.rows.length}/${papers.length} ${doi}: ${combined.source ?? 'missing'}, ${combined.text.length} chars; mocked AI ${aiCalls}`);
}
output.completed = new Date().toISOString();
if (replay) output.replayedWithLatestBuild = output.completed;
output.statistics = {
 sampleSize: output.rows.length, actualDiagnosticRequests: output.requests,
 sources: Object.fromEntries(['OpenAlex', 'Crossref', 'Semantic Scholar', 'Publisher'].map(s => [s, {
  success: output.rows.filter(r => r.sourceResults[s].success).length,
  requested: output.rows.filter(r => !r.responses[s].deferred).length,
  deferred: output.rows.filter(r => r.responses[s].deferred).length,
 }])),
 combined: output.rows.filter(r => !!r.combined.text).length,
 baselineOpenAlex: output.rows.filter(r => r.sourceResults.OpenAlex.success).length,
 recoveredOverBaseline: output.rows.filter(r => !r.sourceResults.OpenAlex.success && r.combined.text).length,
 productionShortCircuitRequests: output.rows.reduce((n, r) => n + r.productionCalls.length, 0),
 mockAiTriggered: output.rows.filter(r => r.aiTriggeredWithMock).length,
 actualAiRequests: 0,
};
writeFileSync(checkpoint, JSON.stringify(output, null, 2)); console.log(JSON.stringify(output.statistics, null, 2));
