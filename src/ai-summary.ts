import { Notice, TFile, type Plugin } from 'obsidian';
import { aiEndpoint, cancelled, fingerprint, generateSummary, interruptible } from './ai-client';
import { AI_FIELDS, blank, summaryKeys, validateSummary, type AiCache, type AiSummary } from './ai-schema';
import { DEFAULT_AI_PROMPT, type AiSettings } from './ai-settings';
import { abstractText, pdfText, splitNote } from './ai-source';
import { fillSections, isAbstractHeading, noteSections } from './ai-sections';
import { readProperty, type Frontmatter, type PropertyMap } from './properties';
import { validRelativePath } from './vault-paths';
import { unchangedAi } from './ai-ownership';

export interface AiHost extends Plugin {
	settings: { ai: AiSettings; aiCache: AiCache; propertyMapping: PropertyMap; templatePath: string };
	saveSettings(): Promise<void>;
	canWriteNote(file: TFile): boolean;
	isPaperFile(file: TFile): boolean;
	associatedPdf(file: TFile): Promise<TFile | null>;
}
export type SummaryResult = 'updated' | 'skipped' | 'failed' | 'cancelled';
const RECORD = 'AI总结记录';

export class AiSummarizer {
	private pending = new Map<TFile, Promise<SummaryResult>>();
	private controllers = new Set<AbortController>();
	private requests = new Map<string, Promise<AiSummary>>();
	private busy = false;
	private stopped = false;
	constructor(private host: AiHost) {}
	cancelAll(): void { for (const controller of this.controllers) controller.abort(); }
	dispose(): void { this.stopped = true; this.cancelAll(); }
	auto(file: TFile, abstract: string | null): Promise<SummaryResult> {
		if (!this.host.settings.ai.enabled || !this.host.settings.ai.autoImport || this.stopped) return Promise.resolve('skipped');
		return this.summarize(file, 'abstract', undefined, abstract ?? '');
	}
	summarize(file: TFile, basis: 'abstract' | 'pdf', signal?: AbortSignal, importedAbstract?: string, deepen = false): Promise<SummaryResult> {
		const pending = this.pending.get(file);
		if (pending) return Promise.resolve('skipped');
		const controller = new AbortController();
		const stop = () => controller.abort();
		if (signal?.aborted) controller.abort();
		signal?.addEventListener('abort', stop, { once: true });
		this.controllers.add(controller);
		const work = this.run(file, basis, controller.signal, importedAbstract, deepen && basis === 'pdf').catch((error: unknown) => {
			if (controller.signal.aborted) return 'cancelled' as const;
			new Notice(error instanceof Error ? error.message : 'AI 总结失败，原文献已保留。');
			return 'failed' as const;
		}).finally(() => { this.pending.delete(file); this.controllers.delete(controller); signal?.removeEventListener('abort', stop); });
		this.pending.set(file, work);
		return work;
	}
	async batch(files: TFile[], signal: AbortSignal, progress: (done: number, total: number, counts: Record<SummaryResult, number>) => void): Promise<void> {
		if (this.busy) { new Notice('AI 批量总结正在运行。'); return; }
		this.busy = true;
		const controller = new AbortController(), stop = () => controller.abort();
		if (signal.aborted) controller.abort();
		signal.addEventListener('abort', stop, { once: true }); this.controllers.add(controller);
		const counts = { updated: 0, skipped: 0, failed: 0, cancelled: 0 };
		try {
			for (const [i, file] of files.entries()) {
				if (controller.signal.aborted) break;
				counts[await this.summarize(file, 'abstract', controller.signal)]++;
				progress(i + 1, files.length, { ...counts });
			}
		} finally { this.busy = false; this.controllers.delete(controller); signal.removeEventListener('abort', stop); }
	}
	private async run(file: TFile, basis: 'abstract' | 'pdf', signal: AbortSignal, importedAbstract?: string, deepen = false): Promise<SummaryResult> {
		cancelled(signal);
		const host = this.host, config = { ...host.settings.ai }, mapping = { ...host.settings.propertyMapping };
		if (this.stopped || !config.enabled) throw new Error('请先在设置中启用 AI 文献总结。');
		if (!host.canWriteNote(file)) throw new Error('当前文件不是可写入的文献笔记。');
		const path = file.path;
		const original = splitNote(await host.app.vault.read(file));
		if (original.fm[RECORD] != null && !Array.isArray(original.fm[RECORD])) throw new Error('已有 AI 总结记录类型不匹配，未发起请求。');
		let template: Frontmatter = {};
		if (host.settings.templatePath) {
			const target = host.app.vault.getAbstractFileByPath(host.settings.templatePath);
			if (!(target instanceof TFile) || !validRelativePath(target.path, host.app.vault.configDir)) throw new Error('文献模板路径失效。');
			template = splitNote(await host.app.vault.read(target)).fm;
		}
		const keys = summaryKeys(original.fm, template, mapping);
		if (Object.values(keys).includes(RECORD)) throw new Error('总结记录字段与属性映射冲突。');
		const owned: Awaited<ReturnType<typeof unchangedAi>> = deepen ? await unchangedAi(original.fm, original.body) : { fields: {}, sections: {} };
		const sections = noteSections(original.body).filter(s => !s.content.trim() || owned.sections[s.name]).map(s => s.name);
		if (sections.length > 30) throw new Error('空白章节过多，请缩小当前笔记结构。');
		if (AI_FIELDS.every(field => !blank(original.fm[keys[field]]) && !owned.fields[keys[field]]) && !sections.length) return 'skipped';
		const initialAbstract = abstractText(original.fm, original.body, mapping);
		const pdf = basis === 'pdf' ? await host.associatedPdf(file) : null;
		if (basis === 'pdf' && !pdf) throw new Error('请先关联有效的本地 PDF。');
		const pdfBytes = pdf ? await host.app.vault.readBinary(pdf) : undefined;
		const pdfHash = pdfBytes ? await fingerprint(pdfBytes) : '';
		const source = basis === 'pdf' && pdf ? await pdfText(host.app, pdf, signal, pdfBytes) : importedAbstract ?? initialAbstract;
		if (source.trim().length < 40) throw new Error('缺少可靠摘要或有效全文，未发起 AI 请求；文献笔记已保留。');
		if (source.length > 180000) throw new Error('总结材料过长，未发起 AI 请求。');
		const endpoint = aiEndpoint(config.baseUrl);
		if (!config.model.trim()) throw new Error('请配置 AI Model。');
		const key = config.secretId ? host.app.secretStorage.getSecret(config.secretId) : null;
		if (!key) throw new Error('请在 Obsidian 钥匙串配置并选择 AI API Key。');
		const prompt = config.prompt || DEFAULT_AI_PROMPT;
		const sourceHash = await fingerprint(source);
		// Empty section selection is not part of the key: later partial fills reuse prior output.
		const allSections = noteSections(original.body).map(s => s.name);
		const hash = await fingerprint(JSON.stringify({ version: 1, endpoint, model: config.model, prompt, sourceHash, basis, sections: allSections }));
		const cached = host.settings.aiCache[hash];
		let result: AiSummary;
		let generatedAt = cached?.generatedAt;
		let cacheHit = false;
		try { result = validateSummary(cached?.result); if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))) throw new Error('Invalid cache timestamp'); cacheHit = true; }
		catch {
			let request = this.requests.get(hash);
			if (!request) {
				request = generateSummary({ endpoint, model: config.model, key, prompt, source, basis, sections: allSections }, signal).finally(() => { this.requests.delete(hash); });
				this.requests.set(hash, request);
			}
			result = await interruptible(request, signal, 0);
			// Validate prose before caching or changing any note attributes.
			fillSections(original.body, result.sections, new Set(sections));
			cancelled(signal);
			generatedAt = new Date().toISOString();
			host.settings.aiCache[hash] = { result, generatedAt };
			for (const old of Object.keys(host.settings.aiCache).slice(0, -30)) delete host.settings.aiCache[old];
			await host.saveSettings();
		}
		cancelled(signal);
		const identity = (fm: Frontmatter) => JSON.stringify([readProperty(fm, 'doi', mapping), readProperty(fm, 'title', mapping)]);
		const originalIdentity = identity(original.fm);
		const guard = (fm: Frontmatter) => {
			cancelled(signal);
			if (this.stopped || !host.settings.ai.enabled || file.path !== path || host.app.vault.getAbstractFileByPath(path) !== file || !host.canWriteNote(file) || JSON.stringify(host.settings.propertyMapping) !== JSON.stringify(mapping) || identity(fm) !== originalIdentity || basis === 'abstract' && readProperty(fm, 'abstract', mapping) !== readProperty(original.fm, 'abstract', mapping)) throw new Error('文献或配置已变化，AI 结果未继续写入，请重新总结。');
		};
		const fresh = splitNote(await host.app.vault.read(file));
		guard(fresh.fm);
		if (basis === 'abstract' && abstractText(fresh.fm, fresh.body, mapping) !== initialAbstract) throw new Error('摘要已修改，AI 结果未写入。');
		if (pdf) {
			const associated = await host.associatedPdf(file);
			if (associated !== pdf || await fingerprint(await host.app.vault.readBinary(pdf)) !== pdfHash) throw new Error('PDF 已修改，AI 结果未写入。');
		}
		const related = this.relatedLinks(result.related, file);
		const values = { ...result, related, thoughts: `AI 研究思考（待验证）：${result.thoughts}` };
		const prose = Object.fromEntries(Object.entries(result.sections).map(([name, value]) => [name, !value.trim() ? '' : /思考|不足/.test(name) ? `AI 研究思考（待验证；依据${basis === 'abstract' ? '摘要' : 'PDF全文'}）：\n${value}` : `依据${basis === 'abstract' ? '论文摘要' : 'PDF全文'}生成：\n${value}`]));
		// Preserve imported source abstracts verbatim; don't turn them into model paraphrases.
		if (basis === 'abstract') for (const name of allSections) if (isAbstractHeading(name)) prose[name] = source;
		const shouldWrite = (fm: Frontmatter, key: string, field: typeof AI_FIELDS[number]) => (blank(fm[key]) || JSON.stringify(fm[key]) === owned.fields[key]) && !blank(values[field]) && JSON.stringify(fm[key]) !== JSON.stringify(values[field]);
		const freshKeys = summaryKeys(fresh.fm, template, mapping);
		if (!AI_FIELDS.some(field => shouldWrite(fresh.fm, freshKeys[field], field)) && !fillSections(fresh.body, prose, new Set(sections), owned.sections).filled.length) return 'skipped';
		const valueHashes = Object.fromEntries(await Promise.all(AI_FIELDS.map(async field => [field, await fingerprint(JSON.stringify(values[field]))] as const)));
		const timestamp = new Date().toISOString();
		const writtenProperties: string[] = [], propertyHashes: Record<string, string> = {};
		const record: Frontmatter = { 依据: basis === 'abstract' ? '论文摘要' : 'PDF全文（文本提取，无OCR）', 模型: config.model, 生成时间: generatedAt, 写入时间: timestamp, 请求指纹: hash, 材料指纹: sourceHash, 缓存命中: cacheHit, 属性: writtenProperties, 属性指纹: propertyHashes, 正文: '待写入' };
		let changed = 0;
		await host.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
			guard(fm);
			const latest = summaryKeys(fm, template, mapping);
			if (fm[RECORD] != null && !Array.isArray(fm[RECORD])) throw new Error('已有 AI 总结记录类型不匹配，未覆盖。');
			for (const field of AI_FIELDS) if (shouldWrite(fm, latest[field], field)) {
				fm[latest[field]] = values[field]; writtenProperties.push(latest[field]); propertyHashes[latest[field]] = valueHashes[field] ?? ''; changed++;
			}
			fm[RECORD] = [...(fm[RECORD] as unknown[] ?? []), record].slice(-20);
		});
		let filled: string[] = [];
		let updatedBody = '';
		await host.app.vault.process(file, content => {
			const current = splitNote(content); guard(current.fm);
			if (basis === 'abstract' && abstractText(current.fm, current.body, mapping) !== initialAbstract) throw new Error('摘要已修改，AI 正文未写入。');
			const next = fillSections(current.body, prose, new Set(sections), owned.sections); filled = next.filled; updatedBody = next.body;
			return content.slice(0, current.offset) + next.body;
		});
		const sectionHashes = Object.fromEntries(await Promise.all(noteSections(updatedBody).filter(s => filled.includes(s.name) && !/摘要|abstract/i.test(s.name)).map(async s => [s.name, await fingerprint(s.content.trim())] as const)));
		await host.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
			// Finalise only this job's record, without overwriting any concurrent properties.
			const records = fm[RECORD];
			if (Array.isArray(records)) for (const entry of records as Frontmatter[]) if (entry && entry.请求指纹 === hash && entry.写入时间 === timestamp) {
				entry.正文 = filled; entry.章节指纹 = sectionHashes;
				if (basis === 'pdf') entry.摘要输出 = noteSections(updatedBody).find(s => isAbstractHeading(s.name) && filled.includes(s.name))?.content.trim() ?? '';
			}
		});
		return changed || filled.length ? 'updated' : 'skipped';
	}
	private relatedLinks(names: string[], current: TFile): string[] {
		const files = this.host.app.vault.getMarkdownFiles().filter(f => f !== current && !this.host.isPaperFile(f) && f.path !== this.host.settings.templatePath && validRelativePath(f.path, this.host.app.vault.configDir));
		return [...new Set(names.flatMap(name => {
			const normalized = name.replace(/^\[\[|\]\]$/g, '').replace(/\.md$/, '');
			const matches = files.filter(f => f.path.replace(/\.md$/, '') === normalized || f.basename === normalized);
			return matches.length === 1 && matches[0] ? [`[[${matches[0].path.replace(/\.md$/, '')}]]`] : [];
		}))];
	}
}
