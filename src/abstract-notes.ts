import { Notice, requestUrl, TFile } from 'obsidian';
import { type AiHost, AiSummarizer } from './ai-summary';
import { abstractText, splitNote } from './ai-source';
import { isAbstractHeading, noteSections, fillSections } from './ai-sections';
import { fingerprint } from './ai-client';
import { normalizeDoi, withTimeout } from './paper-search';
import { propertyKey, readProperty, validateMapping, type Frontmatter } from './properties';
import { cleanAbstract } from './abstract-text';
import { AbstractResolver, type AbstractResult, type AbstractSeed } from './abstract-resolver';
import { originalPdfAbstract } from './abstract-pdf';

interface Host extends AiHost { ai: AiSummarizer; }
export class AbstractNotes {
	readonly resolver = new AbstractResolver(async url => {
		const response = await withTimeout(requestUrl({ url, method: 'GET', throw: false }), 12000);
		return { status: response.status, text: response.text, headers: response.headers };
	});
	private pending = new Map<TFile, Promise<'updated' | 'skipped' | 'failed'>>();
	private stopped = false;
	constructor(private host: Host) {}
	dispose(): void { this.stopped = true; this.resolver.dispose(); }
	async needs(file: TFile): Promise<boolean> {
		try { const note = splitNote(await this.host.app.vault.read(file)); return !abstractText(note.fm, note.body, this.host.settings.propertyMapping).trim(); }
		catch { return true; }
	}
	refresh(file: TFile, options: { seed?: AbstractSeed; pasted?: string; summarize?: boolean; automatic?: boolean } = {}): Promise<'updated' | 'skipped' | 'failed'> {
		const pending = this.pending.get(file); if (pending) return pending;
		const task = this.run(file, options).catch(() => { new Notice('摘要获取未完成；已有文献和人工内容保留。'); return 'failed' as const; }).finally(() => this.pending.delete(file));
		this.pending.set(file, task); return task;
	}
	private async run(file: TFile, options: { seed?: AbstractSeed; pasted?: string; summarize?: boolean; automatic?: boolean }): Promise<'updated' | 'skipped' | 'failed'> {
		const host = this.host, mapping = { ...host.settings.propertyMapping }, path = file.path;
		validateMapping(mapping);
		if (Object.values(mapping).includes('摘要获取记录')) throw new Error('摘要来源记录与属性映射冲突。');
		const initial = splitNote(await host.app.vault.read(file));
		const currentDoi = (fm: Frontmatter) => { const value = readProperty(fm, 'doi', mapping); return typeof value === 'string' ? normalizeDoi(value) : undefined; };
		const doi = currentDoi(initial.fm);
		if (!doi || !host.canWriteNote(file) || this.stopped) return 'skipped';
		const guard = (fm: Frontmatter) => {
			if (this.stopped || file.path !== path || host.app.vault.getAbstractFileByPath(path) !== file || !host.canWriteNote(file) || JSON.stringify(host.settings.propertyMapping) !== JSON.stringify(mapping) || currentDoi(fm) !== doi) throw new Error('文献已变化，摘要未继续写入。');
		};
		if (initial.fm.摘要获取记录 != null && !Array.isArray(initial.fm.摘要获取记录)) throw new Error('摘要获取记录类型无效。');
		const initialProperty = readProperty(initial.fm, 'abstract', mapping);
		if (initialProperty != null && typeof initialProperty !== 'string') throw new Error('原始摘要属性类型无效。');
		const existing = abstractText(initial.fm, initial.body, mapping);
		if (existing.trim()) {
			if (options.automatic && options.seed?.source && cleanAbstract(options.seed.text) === cleanAbstract(existing)) {
				const hash = await fingerprint(existing);
				await host.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => { guard(fm); if (fm.摘要获取记录 == null) fm.摘要获取记录 = [{ DOI: doi, 状态: '已获取原始摘要', 来源: options.seed?.source, 地址: options.seed?.url ?? '', 时间: new Date().toISOString(), 内容指纹: hash, 尝试: options.seed?.attempts ?? [] }]; });
			}
			if (options.automatic) await host.ai.auto(file, existing);
			else if (options.summarize && host.settings.ai.enabled) await host.ai.summarize(file, 'abstract');
			return 'skipped';
		}
		let result: AbstractResult;
		if (options.pasted !== undefined) {
			const text = cleanAbstract(options.pasted); if (!text) { new Notice('请粘贴完整的原始摘要，不能使用标题、截断片段或 AI 生成内容。'); return 'failed'; }
			result = { text, source: '用户粘贴', status: 'ok', attempts: [{ source: '用户粘贴', status: 'user-confirmed-doi' }] };
		} else result = await this.resolver.resolve(doi, options.seed);
		let pdfSnapshot: { file: TFile; hash: string } | undefined;
		if (!result.text && options.pasted === undefined && !options.automatic) {
			const pdf = await host.associatedPdf(file);
			if (pdf) try {
				const bytes = await host.app.vault.readBinary(pdf), hash = await fingerprint(bytes), text = await withTimeout(originalPdfAbstract(bytes, doi), 15000);
				result.attempts.push({ source: '关联PDF', status: text ? 'ok' : 'no-doi-verified-original-abstract', url: pdf.path });
				if (text) { result = { ...result, text, status: 'ok', source: '关联PDF', url: pdf.path }; pdfSnapshot = { file: pdf, hash }; }
			} catch { result.attempts.push({ source: '关联PDF', status: 'unavailable-or-unextractable' }); }
		}
		if (pdfSnapshot && (await host.associatedPdf(file) !== pdfSnapshot.file || await fingerprint(await host.app.vault.readBinary(pdfSnapshot.file)) !== pdfSnapshot.hash)) return 'skipped';
		let written = false;
		await host.app.vault.process(file, content => {
			const current = splitNote(content); guard(current.fm);
			if (abstractText(current.fm, current.body, mapping).trim()) return content;
			const sections = noteSections(current.body).filter(s => isAbstractHeading(s.name));
			const section = sections.find(s => !s.content.trim());
			if (!result.text || !section) return content;
			const next = fillSections(current.body, { [section.name]: result.text }, new Set([section.name]));
			written = !!next.filled.length;
			return content.slice(0, current.offset) + next.body;
		});
		const latest = splitNote(await host.app.vault.read(file)); guard(latest.fm);
		const currentAbstract = abstractText(latest.fm, latest.body, mapping);
		if (currentAbstract.trim() && !written) return 'skipped';
		const hash = result.text ? await fingerprint(result.text) : '';
		await host.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
			guard(fm);
			if (fm.摘要获取记录 != null && !Array.isArray(fm.摘要获取记录)) throw new Error('摘要获取记录类型已变化。');
			const key = propertyKey(fm, 'abstract', mapping);
			if (!written && result.text) {
				if (fm[key] != null && (typeof fm[key] !== 'string' || fm[key].trim())) return;
				fm[key] = result.text; written = true;
			}
			fm.摘要获取记录 = [...(fm.摘要获取记录 as unknown[] ?? []), { DOI: doi, 状态: result.status === 'ok' ? '已获取原始摘要' : '未获取', 来源: result.source ?? '', 地址: result.url ?? '', 时间: new Date().toISOString(), 内容指纹: hash, 尝试: result.attempts }].slice(-10);
		});
		if (!result.text) {
			new Notice(`缺少可靠摘要或有效全文，未发起 AI 请求。摘要来源状态：${result.attempts.map(a => `${a.source} ${a.status}`).join('；')}`);
			return 'failed';
		}
		const evidence = splitNote(await host.app.vault.read(file)); guard(evidence.fm);
		if (cleanAbstract(abstractText(evidence.fm, evidence.body, mapping)) !== result.text) return written ? 'updated' : 'skipped';
		if (options.automatic) await host.ai.auto(file, result.text);
		else if (options.summarize && host.settings.ai.enabled) await host.ai.summarize(file, 'abstract');
		return written ? 'updated' : 'skipped';
	}
}
