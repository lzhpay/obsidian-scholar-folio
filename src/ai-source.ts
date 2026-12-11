import { getFrontMatterInfo, loadPdfJs, parseYaml, TFile, type App } from 'obsidian';
import { readProperty, type Frontmatter, type PropertyMap } from './properties';
import { isAbstractHeading, noteSections } from './ai-sections';
import { cancelled, interruptible } from './ai-client';

export function splitNote(content: string): { fm: Frontmatter; body: string; offset: number } {
	const info = getFrontMatterInfo(content);
	const parsed: unknown = info.exists ? parseYaml(info.frontmatter) : {};
	if (parsed != null && (typeof parsed !== 'object' || Array.isArray(parsed))) throw new Error('文献属性不是有效映射。');
	const offset = info.exists ? info.contentStart : 0;
	return { fm: (parsed ?? {}) as Frontmatter, body: content.slice(offset), offset };
}

export function abstractText(fm: Frontmatter, body: string, mapping: PropertyMap): string {
	const property = readProperty(fm, 'abstract', mapping);
	if (typeof property === 'string' && property.trim()) return property.trim();
	const section = noteSections(body).find(s => isAbstractHeading(s.name));
	if (!section) return '';
	// A generated PDF abstract is not the original paper abstract. Keep its evidence label honest.
	if (Array.isArray(fm.AI总结记录) && fm.AI总结记录.some((entry: unknown) => entry && typeof entry === 'object' && (entry as Frontmatter).摘要输出 === section.content.trim())) return '';
	return section.content.trim();
}

interface PdfDocument {
	numPages: number;
	getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>; cleanup(): void }>;
}
interface PdfLoader { getDocument(options: { data: Uint8Array; isEvalSupported: boolean; useSystemFonts: boolean }): { promise: Promise<PdfDocument>; destroy(): Promise<void> }; }

/** Read just the explicitly associated local PDF; never fetch remote URLs or other notes. */
export async function pdfText(app: App, file: TFile, signal: AbortSignal, snapshot?: ArrayBuffer): Promise<string> {
	cancelled(signal);
	const bytes = snapshot ?? await app.vault.readBinary(file);
	if (bytes.byteLength > 40 * 1024 * 1024) throw new Error('PDF 超过 40 MB，请使用摘要总结。');
	const pdfjs = await interruptible(loadPdfJs() as Promise<PdfLoader>, signal);
	const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
	try {
		const doc = await interruptible(task.promise, signal);
		if (doc.numPages > 400) throw new Error('PDF 超过 400 页，请使用摘要总结。');
		let result = '';
		for (let n = 1; n <= doc.numPages; n++) {
			cancelled(signal);
			const page = await interruptible(doc.getPage(n), signal);
			try {
				const content = await interruptible(page.getTextContent(), signal);
				const text = content.items.map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
				if (!text) throw new Error('PDF 含无文字页面，无法保证全文依据完整；请使用摘要总结或先完成 OCR。');
				result += `\n[第 ${n} 页]\n${text}\n`;
				if (result.length > 180000) throw new Error('PDF 全文过长，未截断发送；请使用摘要总结。');
			} finally { page.cleanup(); }
		}
		if (result.trim().length < 40) throw new Error('PDF 可提取文字不足；未发起 AI 请求。');
		return result.trim();
	} finally { await task.destroy(); }
}
