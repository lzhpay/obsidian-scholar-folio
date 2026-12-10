import { PDFDocument } from 'pdf-lib';

/** Reject HTML, truncated responses, and files that cannot yield an actual page tree. */
export async function validPdf(bytes: ArrayBuffer, contentType = ''): Promise<boolean> {
	if (!bytes || bytes.byteLength < 40 || bytes.byteLength > 100 * 1024 * 1024 || /html|json|xml|text\//i.test(contentType)) return false;
	const data = new Uint8Array(bytes);
	const header = String.fromCharCode(...data.subarray(0, 8));
	const tail = String.fromCharCode(...data.subarray(Math.max(0, data.length - 2048)));
	if (!/^%PDF-\d\.\d/.test(header) || !/%%EOF\s*$/.test(tail)) return false;
	try {
		const doc = await PDFDocument.load(data, { ignoreEncryption: true, throwOnInvalidObject: true, updateMetadata: false });
		return doc.getPageCount() > 0;
	} catch { return false; }
}

export function pdfLinkPath(value: unknown): string | undefined {
	const single: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
	if (typeof single !== 'string') return;
	return /^!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/.exec(single)?.[1];
}
