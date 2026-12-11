import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { harness } from '../test/obsidian-stub.mjs';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// Existing authorised isolated vault only. This is disk integration with mocked APIs,
// not a claim that an actual model or the desktop PDF.js runtime has been exercised.
const selectedVault = process.env.SCHOLAR_FOLIO_TEST_VAULT;
assert.ok(selectedVault, 'Set SCHOLAR_FOLIO_TEST_VAULT to an existing disposable test vault');
const vault = resolve(selectedVault);
assert.ok(existsSync(join(vault, '.scholar-folio-test-vault')), 'Disposable vault marker is required');
assert.ok(existsSync(vault), 'The existing isolated vault is required');
const sourceTemplate = '知识库/98模板/文献自动导入模板.md';
const basePath = '知识库/03文献与资源/文献导引/文献总表.base';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const protectedFiles = [sourceTemplate, basePath, '.obsidian/community-plugins.json', '.obsidian/plugins/scholar-folio/data.json'];
const before = Object.fromEntries(protectedFiles.filter(p => existsSync(join(vault, p))).map(p => [p, digest(readFileSync(join(vault, p)))]));
const support = join(vault, '_Stage3验证'); mkdirSync(support, { recursive: true });
const root = mkdtempSync(join(support, 'AI离线-'));
const rel = path => relative(vault, path).replaceAll('\\', '/');
const notes = rel(join(root, '文献')), pdfs = rel(join(root, 'PDF'));
mkdirSync(join(vault, notes)); mkdirSync(join(vault, pdfs));
const abstract = 'Synthetic offline paper abstract. This fixture compares ambiguity estimation methods on simulated satellite observations, with limited evidence for real-world generalisation.';
const fullText = 'Synthetic offline full text. The authors describe a constrained estimator and evaluate error rates using a controlled dataset. Limitations include small sample size and simulated observations.';
const ai = { enabled: true, autoImport: true, baseUrl: 'https://offline-ai.invalid/v1', model: 'offline-fixture-model', secretId: 'offline-ai', prompt: '请强调方法假设与验证局限。' };
let aiCalls = 0, failing = false, configCalls = 0;
const e = harness((url, request) => {
 if (url.hostname === 'offline-ai.invalid') {
  if (request.method === 'GET') { configCalls++; assert.equal(url.pathname, '/v1/models'); return { status: 200, json: { data: [{ id: 'offline-fixture-model' }, { id: 'offline-other-model' }] } }; }
  if (JSON.parse(request.body).max_tokens === 32) { configCalls++; return { status: 200, json: { choices: [{ message: { content: '{"ok":true}' } }] } }; }
  aiCalls++;
  if (failing) return { status: 401 };
  const input = JSON.parse(JSON.parse(request.body).messages[1].content);
  assert.equal(input.instructions, ai.prompt);
  const result = { topics: ['GNSS'], findings: '作者基于合成数据比较估计方法。', thoughts: '需要真实数据进一步检验。', related: [], sections: Object.fromEntries(input.sections.map(k => [k, `${k}：离线合成材料支持的方法比较与局限。`])) };
  return { status: 200, json: { choices: [{ message: { content: JSON.stringify(result) } }] } };
 }
 if (url.hostname === 'api.openalex.org') return { status: 200, json: {
  doi: decodeURIComponent(url.pathname.split('/doi:')[1]), title: url.pathname.includes('no-abstract') ? 'Offline without abstract' : 'Offline AI integration', publication_year: 2024,
  authorships: [{ author: { display_name: 'Synthetic Author' } }], primary_location: { source: { display_name: 'Synthetic Journal' } },
  abstract_inverted_index: url.pathname.includes('no-abstract') ? undefined : { [abstract]: [0] },
 } };
 if (url.hostname === 'api.crossref.org' && url.pathname.includes('no-abstract-recover')) return { status: 200, json: { message: {
  DOI: '10.1234/no-abstract-recover', abstract: `<jats:p>${abstract} This recovered-source fixture independently evaluates integrity thresholds.</jats:p>`,
 } } };
 return { status: 200, json: {} };
}, { storageRoot: vault, folders: [notes, pdfs], settings: { notesFolder: notes, pdfFolder: pdfs, templatePath: sourceTemplate, pdfMode: 'never', ai }, secrets: { 'offline-ai': 'synthetic-offline-credential' }, pdfPages: [fullText] });
// Load the existing template into the mock index; binary() never modifies its disk file.
e.binary(sourceTemplate, readFileSync(join(vault, sourceTemplate), 'utf8'));
await e.plugin.onload();
const checks = [];
await e.plugin.createPaperNote('10.1234/ai-disk');
const imported = e.files.get(e.opened.at(-1)); assert.ok(imported);
assert.ok(e.readFm(imported).核心发现); assert.equal(e.readFm(imported).状态, '待读');
assert.match(readFileSync(join(vault, imported.path), 'utf8'), /01 研究背景与问题：离线合成材料/);
checks.push('DOI import automatically summarises the existing template on real disk');
const originalCalls = aiCalls;
await e.plugin.ai.summarize(imported, 'abstract'); assert.equal(aiCalls, originalCalls);
checks.push('Repeat summary reuses cache with no extra AI request');
await e.app.fileManager.processFrontMatter(imported, fm => { fm.核心发现 = '人工结论：请保留'; });
await e.app.vault.process(imported, s => s.replace(/## 02 研究内容与方法\n[\s\S]*?(?=##)/, '## 02 研究内容与方法\n\n人工方法正文：请保留。\n\n'));
const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica);
document.addPage([595, 842]).drawText(fullText, { x: 40, y: 780, size: 11, lineHeight: 15, maxWidth: 510, font });
const pdfData = await document.save();
const pdf = await e.app.vault.createBinary(`${pdfs}/合成全文.pdf`, pdfData.buffer.slice(pdfData.byteOffset, pdfData.byteOffset + pdfData.byteLength)); await e.plugin.linkLocalPdf(imported, pdf);
assert.equal(await e.plugin.ai.summarize(imported, 'pdf', undefined, undefined, true), 'updated');
assert.equal(e.readFm(imported).核心发现, '人工结论：请保留'); assert.match(readFileSync(join(vault, imported.path), 'utf8'), /人工方法正文：请保留。/);
checks.push('Manual associated-PDF path and deep summary preserve human properties and prose (PDF.js mocked)');
const missing = await e.app.vault.create(`${notes}/缺摘要合成文献.md`, '---\n标题: 缺少摘要\nDOI: 10.1234/missing\n---\n## 阅读笔记\n\n');
const batchProgress = []; await e.plugin.ai.batch([imported, missing], new AbortController().signal, (...v) => batchProgress.push(v));
assert.equal(batchProgress.at(-1)[2].failed, 1); assert.equal(e.readFm(missing).核心发现, undefined);
checks.push('Batch continues across missing sources without title-only generation');
const existing = await e.app.vault.create(`${notes}/已有待补充文献.md`, `---\n标题: 已有文献\nDOI: 10.1234/existing\n主题: []\n---\n## 原文摘要\n\n${abstract}\n\n## 研究背景与问题\n\n## 阅读笔记\n\n`);
await e.plugin.ai.batch([existing], new AbortController().signal, () => {}); assert.ok(e.readFm(existing).findings || e.readFm(existing).核心发现);
checks.push('Existing blank properties and chapters are supplemented with template aliases');
const beforeMissing = aiCalls; await e.plugin.createPaperNote('10.1234/no-abstract'); assert.equal(aiCalls, beforeMissing); assert.ok(e.files.get(e.opened.at(-1)));
checks.push('Missing abstract preserves imported note without AI calls');
const beforeRecovery = aiCalls;
await e.plugin.createPaperNote('10.1234/no-abstract-recover');
const recovered = e.files.get(e.opened.at(-1));
assert.equal(aiCalls, beforeRecovery + 1);
assert.equal(e.readFm(recovered).摘要获取记录[0].来源, 'Crossref');
assert.match(readFileSync(join(vault, recovered.path), 'utf8'), /Synthetic offline paper abstract/);
checks.push('Missing import abstract falls back to Crossref JATS, records provenance and triggers existing automatic AI');
const pasted = await e.app.vault.create(`${notes}/手动原始摘要.md`, '---\nDOI: 10.1234/pasted\n---\n## 摘要\n\n## 阅读笔记\n\n人工阅读记录。\n');
assert.equal(await e.plugin.abstracts.refresh(pasted, { pasted: abstract, summarize: true }), 'updated');
assert.equal(e.readFm(pasted).摘要获取记录[0].来源, '用户粘贴');
assert.match(readFileSync(join(vault, pasted.path), 'utf8'), /人工阅读记录。/);
checks.push('Pasted original abstract optionally triggers AI without changing human reading notes');
const existingBlank = await e.app.vault.create(`${notes}/待批量补摘要.md`, '---\nDOI: 10.1234/existing-abstract\n---\n## 摘要\n\n## 阅读笔记\n\n');
const missingSources = [];
for (const file of [existingBlank, pasted]) if (await e.plugin.abstracts.needs(file)) missingSources.push(file);
assert.deepEqual(missingSources.map(file => file.path), [existingBlank.path]);
for (const file of missingSources) assert.equal(await e.plugin.abstracts.refresh(file, { summarize: true }), 'updated');
const protectedOriginal = readFileSync(join(vault, pasted.path), 'utf8');
assert.equal(await e.plugin.abstracts.refresh(pasted, { pasted: abstract + ' Additional material.' }), 'skipped');
assert.equal(readFileSync(join(vault, pasted.path), 'utf8'), protectedOriginal);
checks.push('Batch missing-source filtering supplements existing notes and leaves nonempty original abstracts unchanged');
failing = true; e.plugin.settings.aiCache = {}; const previous = aiCalls;
await e.plugin.createPaperNote('10.1234/ai-service-error'); assert.ok(e.files.get(e.opened.at(-1))); assert.equal(aiCalls, previous + 1);
checks.push('AI authentication error does not block note creation');
const noteHashes = Object.fromEntries(e.app.vault.getMarkdownFiles().map(file => [file.path, digest(readFileSync(join(vault, file.path)))]));
const summaryCache = JSON.stringify(e.plugin.settings.aiCache);
e.tabs[0].display();
const configSetting = name => e.tabs[0].containerEl.findAll(el => el.name === name)[0];
const configButton = label => e.tabs[0].containerEl.findAll(el => el.tag === 'button' && el.text === label)[0];
await configButton('获取模型列表').onclick();
const modelInput = configSetting('Model').findAll(el => el.tag === 'input')[0];
const suggest = e.suggests.findLast(s => s.input === modelInput);
assert.deepEqual([...suggest.getSuggestions('OTHER')], ['offline-other-model']);
await modelInput.onchange('offline-other-model'); await configButton('测试连接').onclick();
assert.ok(e.tabs[0].containerEl.findAll(el => /测试通过/.test(el.text)).length);
assert.equal(configCalls, 2); assert.equal(JSON.stringify(e.plugin.settings.aiCache), summaryCache);
checks.push('Models fetch/search/manual selection and JSON connection probe use synthetic requests in the existing vault');
assert.deepEqual(Object.fromEntries(Object.keys(noteHashes).map(p => [p, digest(readFileSync(join(vault, p)))])), noteHashes);
e.tabs[0].hide(); e.plugin.onunload();
checks.push('Configuration probes leave all synthetic literature notes and summary cache unchanged');
assert.deepEqual(Object.fromEntries(Object.keys(before).map(p => [p, digest(readFileSync(join(vault, p)))])), before);
assert.ok(!JSON.stringify(e.saved).includes('synthetic-offline-credential'));
checks.push('Existing template, Base and plugin enablement hashes unchanged; credentials absent from saved settings');
const result = { kind: 'real-filesystem-with-mocked-Obsidian-network-and-PDFjs', runDirectory: root, checks, aiRequestsMocked: aiCalls, configRequestsMocked: configCalls, actualNetworkRequests: 0, desktopValidated: false, realModelValidated: false, realPdfJsValidated: false };
mkdirSync('reports', { recursive: true }); writeFileSync('reports/current-ai-vault.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
