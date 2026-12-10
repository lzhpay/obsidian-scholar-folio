import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './obsidian-stub.mjs';

const secret = 'synthetic-offline-fixture';
const settings = { easyScholarSecretId: 'test-metrics' };
const env = route => harness(route, { settings, secrets: { 'test-metrics': secret } });
const response = (all = { sciif: '4.2', sci: 'Q1', sciUp: '医学2区' }) => ({ status: 200, json: { code: 200, msg: 'SUCCESS', data: { officialRank: { all } } } });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('metrics: typed values and provenance, no invented year, all personal fields and body retained', async () => {
 const e = env(() => response()); await e.plugin.onload();
 const personal = { status: 'reading', topics: ['test'], findings: 'my findings', thoughts: 'my thoughts', read_date: '2026-12-09', related: ['[[knowledge]]'] };
 const f = e.note('论文/a.md', { journal: 'Test Journal', metric_year: 2023, ...personal });
 assert.equal(await e.plugin.refreshJournalMetrics(f), 'updated');
 const fm = e.readFm(f); assert.equal(fm.impact_factor, 4.2); assert.equal(fm.sci_quartile, 'Q1'); assert.equal(fm.cas_quartile, '医学2区'); assert.equal(fm.metric_year, null);
 for (const [key, value] of Object.entries(personal)) assert.deepEqual(fm[key], value);
 assert.match(fm.if_source, /sciif/); assert.match(fm.jcr_source, /JCR/); assert.match(fm.cas_source, /upgraded/); assert.match(f.content, /Personal reading notes/);
});

test('metrics: empty, invalid, rate limited, malformed and rejected requests preserve every byte', async () => {
 for (const route of [() => response({}), () => response({ sciif: 'unknown', sci: 'Q9', sciUp: '0区' }), () => ({ status: 429 }), () => ({ status: 200, json: {} }), () => { throw Error('fixture network failure'); }]) {
  const e = env(route); await e.plugin.onload(); const f = e.note('论文/a.md', { journal: 'Test', impact_factor: 2, metric_year: 2020 }); const before = f.content;
  assert.notEqual(await e.plugin.refreshJournalMetrics(f), 'updated'); assert.equal(f.content, before); assert.equal(e.calls.length, 1);
 }
});

test('metrics: partial results retain missing fields and existing edition year', async () => {
 const e = env(() => response({ sciif: '0' })); await e.plugin.onload();
 const f = e.note('论文/a.md', { journal: 'Test', sci_quartile: 'Q3', metric_year: 2022 });
 assert.equal(await e.plugin.refreshJournalMetrics(f), 'updated'); assert.equal(e.readFm(f).impact_factor, 0); assert.equal(e.readFm(f).sci_quartile, 'Q3'); assert.equal(e.readFm(f).metric_year, 2022);
});

test('metrics: concurrent identical journals merge, imports use cache and forced refresh bypasses it', async () => {
 const e = env(() => response()); await e.plugin.onload();
 const a = e.note('论文/a.md', { journal: 'Test Journal' }), b = e.note('论文/b.md', { journal: ' test   journal ' });
 assert.deepEqual(await Promise.all([e.plugin.refreshJournalMetrics(a), e.plugin.refreshJournalMetrics(b)]), ['updated', 'updated']); assert.equal(e.calls.length, 1);
 await e.plugin.lookupImportMetrics('TEST JOURNAL'); assert.equal(e.calls.length, 1);
 await e.plugin.refreshJournalMetrics(a); assert.equal(e.calls.length, 2);
});

test('metrics: batch coalesces journals, ignores template and PDF folder, and is reentrant safe', async () => {
 const e = env(() => response()); await e.plugin.onload();
 e.note('论文/a.md', { journal: 'Test' }); e.note('论文/b.md', { journal: ' test ' });
 e.note('论文/pdfs/excluded.md', { journal: 'Other' }); e.plugin.settings.templatePath = 'templates/sample.md'; e.note('templates/sample.md', { journal: 'Other' });
 await Promise.all([e.plugin.batchRefreshJournalMetrics(), e.plugin.batchRefreshJournalMetrics()]); assert.equal(e.calls.length, 1); assert.equal(e.writes.filter(x => x[0] === 'properties').length, 2);
});

test('metrics: queued different journals are spaced and a failure does not poison the queue', async () => {
 const starts = []; const e = env(() => { starts.push(Date.now()); return starts.length === 1 ? { status: 429 } : response(); }); await e.plugin.onload();
 const a = e.note('论文/a.md', { journal: 'One' }), b = e.note('论文/b.md', { journal: 'Two' });
 assert.deepEqual(await Promise.all([e.plugin.refreshJournalMetrics(a), e.plugin.refreshJournalMetrics(b)]), ['failed', 'updated']); assert.ok(starts[1] - starts[0] >= 500);
});

test('metrics: edits to journal, DOI, metric or credential while requesting prevent stale writes', async () => {
 for (const mutate of [(e, f) => { f.content = f.content.replace('Test', 'Changed'); }, (e, f) => { f.content = f.content.replace('10.1234/one', '10.1234/two'); }, (e, f) => { f.content = f.content.replace('"impact_factor":1', '"impact_factor":9'); }, e => e.app.secretStorage.setSecret('test-metrics', 'changed-synthetic')]) {
  let finish; const e = env(() => new Promise(resolve => { finish = resolve; })); await e.plugin.onload();
  const f = e.note('论文/a.md', { journal: 'Test', doi: '10.1234/one', impact_factor: 1 }); const work = e.plugin.refreshJournalMetrics(f);
  while (!finish) await tick(); mutate(e, f); const before = f.content; finish(response()); assert.equal(await work, 'skipped'); assert.equal(f.content, before);
 }
});

test('metrics: duplicate aliases reject before requests and unload invalidates in-flight results', async () => {
 const e = env(() => response()); await e.plugin.onload(); const f = e.note('论文/a.md', { journal: 'Test', title: 'A', 标题: 'A' });
 assert.equal(await e.plugin.refreshJournalMetrics(f), 'failed'); assert.equal(e.calls.length, 0);
 let finish; const u = env(() => new Promise(resolve => { finish = resolve; })); await u.plugin.onload(); const note = u.note('论文/b.md', { journal: 'Test' });
 const before = note.content, work = u.plugin.refreshJournalMetrics(note); while (!finish) await tick(); u.plugin.onunload(); finish(response()); assert.equal(await work, 'failed'); assert.equal(note.content, before);
});

test('secrets: migrate legacy values, avoid collisions, retain selected secrets, never persist raw keys', async () => {
 for (const selected of ['', 'selected']) {
  const e = harness(undefined, { settings: { easyScholarKey: secret, easyScholarSecretId: selected }, secrets: { 'easy-paper-easyscholar': 'other-synthetic', selected: 'selected-synthetic' } });
  await e.plugin.onload(); assert.equal(e.app.secretStorage.getSecret('easy-paper-easyscholar'), 'other-synthetic');
  assert.equal(e.app.secretStorage.getSecret(e.plugin.settings.easyScholarSecretId), selected ? 'selected-synthetic' : secret);
  assert.equal(e.saved.length, 1); assert.ok(!JSON.stringify(e.saved).includes(secret)); assert.ok(!('easyScholarKey' in e.saved[0]));
 }
});

test('secrets: storage failure preserves old disk configuration and fails migration visibly', async () => {
 const e = harness(undefined, { settings: { easyScholarKey: secret } }); e.app.secretStorage.setSecret = () => { throw Error('storage unavailable'); };
 await assert.rejects(e.plugin.onload(), /storage unavailable/); assert.equal(e.saved.length, 0);
});

test('library: startup never creates Base, explicit creation preserves existing Base and stale paths do not write', async () => {
 const e = harness(); await e.plugin.onload(); assert.deepEqual(e.writes, []);
 await e.plugin.createLibraryBase(); const file = e.files.get('文献总表.base'); assert.ok(file); const before = file.content;
 await e.plugin.createLibraryBase(); assert.equal(file.content, before); assert.equal(e.writes.filter(x => x[0] === 'note').length, 1);
 const bad = harness(undefined, { settings: { notesFolder: 'missing' } }); await bad.plugin.onload(); await bad.plugin.createLibraryBase(); assert.deepEqual(bad.writes, []); assert.ok(bad.notices.length);
});
