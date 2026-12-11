import { loadPdfJs } from 'obsidian';
import { normalizeDoi } from './paper-search';
import { cleanAbstract } from './abstract-text';

interface PdfDocument {
	numPages: number;
	getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>; cleanup(): void }>;
}
interface PdfLoader { getDocument(options: { data: Uint8Array; isEvalSupported: boolean; useSystemFonts: boolean }): { promise: Promise<PdfDocument>; destroy(): Promise<void> }; }

/** Only the first three pages of the explicitly associated PDF, bounded by an abstract heading. */
export async function originalPdfAbstract(bytes: ArrayBuffer, doi: string): Promise<string> {
	if (bytes.byteLength > 40 * 1024 * 1024) return '';
	const pdfjs = await (loadPdfJs() as Promise<PdfLoader>);
	const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true });
	try {
		const doc = await task.promise;
		let material = '';
		for (let n = 1; n <= Math.min(doc.numPages, 3); n++) {
			const page = await doc.getPage(n);
			try { const content = await page.getTextContent();
				material += '\n' + content.items.map((item: { str?: string; hasEOL?: boolean }) => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
			} finally { page.cleanup(); }
			if (material.length > 60000) return '';
		}
		const ids = [...material.matchAll(/(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*)?(10\.\d{4,}\/[^\s<>"']+)/gi)].map(m => normalizeDoi((m[1] ?? '').replace(/[.,;)]+$/, '')));
		if (!ids.includes(doi)) return '';
		const section = /\babstract\b\s*[:—-]?\s*([\s\S]+?)(?=\b(?:key\s*words|index terms|introduction)\b)/i.exec(material)?.[1];
		return cleanAbstract(section);
	} finally { await task.destroy(); }
}
