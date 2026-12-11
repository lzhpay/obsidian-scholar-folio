import { normalizeDoi, record, array } from './paper-search';
import { decodeEntities, plainText } from './paper-finder/util';

export function cleanAbstract(raw: unknown): string {
	if (typeof raw !== 'string' || raw.length > 200000) return '';
	const text = plainText(decodeEntities(raw).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')).replace(/^abstract\s*[:—-]?\s*/i, '').trim();
	if (text.length < 40 || text.length > 50000 || (text.match(/\p{L}/gu)?.length ?? 0) < 20 || /(?:\.{3}|…)\s*$/.test(text) || /^(access denied|request rejected|enable javascript|just a moment)/i.test(text)) return '';
	return text;
}

/** Reject conflicting, sparse or invalid indices instead of quietly losing words. */
export function invertedAbstract(raw: unknown): string {
	const words = new Map<number, string>();
	for (const [word, positions] of Object.entries(record(raw))) {
		if (!Array.isArray(positions)) return '';
		for (const pos of positions as unknown[]) {
			if (typeof pos !== 'number' || !Number.isSafeInteger(pos) || pos < 0 || pos > 20000 || words.has(pos) && words.get(pos) !== word) return '';
			words.set(pos, word);
		}
	}
	if (!words.size || Math.max(...words.keys()) !== words.size - 1) return '';
	return plainText(Array.from({ length: words.size }, (_, i) => words.get(i)).join(' '));
}

function attributes(tag: string): Record<string, string> {
	return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [(m[1] ?? '').toLowerCase(), decodeEntities(m[2] ?? m[3] ?? '')]));
}

function sameIdentifier(raw: unknown, doi: string): boolean {
	if (typeof raw === 'string') return normalizeDoi(raw) === doi;
	return array(raw).some(value => sameIdentifier(value, doi)) || !!raw && typeof raw === 'object' && [record(raw).value, record(raw)['@id']].some(value => typeof value === 'string' && normalizeDoi(value) === doi);
}

function innerElement(html: string, start: number, tag: string): string {
	const openingEnd = html.indexOf('>', start), tokens = new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi');
	tokens.lastIndex = openingEnd + 1;
	let depth = 1, token: RegExpExecArray | null;
	while ((token = tokens.exec(html))) {
		depth += token[0].startsWith('</') ? -1 : /\/>$/.test(token[0]) ? 0 : 1;
		if (depth === 0) return html.slice(openingEnd + 1, token.index);
	}
	return '';
}

export function publisherAbstract(html: string, doi: string): { text: string; verified: boolean; method?: string } {
	if (html.length > 6000000) return { text: '', verified: false };
	const meta = [...html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)].map(m => attributes(m[0]));
	let verified = meta.some(m => /^(citation_doi|prism.doi|dc.identifier|doi)$/i.test(m.name ?? m.property ?? '') && sameIdentifier(m.content, doi));
	const structured: Record<string, unknown>[] = [];
	for (const match of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
		try { const value: unknown = JSON.parse(match[1] ?? ''); const roots = Array.isArray(value) ? value : [value];
			for (const root of roots) for (const item of [root, ...array(record(root)['@graph'])]) {
				const obj = record(item);
				if ([obj.identifier, obj.sameAs, obj.url, obj['@id']].some(id => sameIdentifier(id, doi))) { verified = true; structured.push(obj); }
			}
		} catch { /* Never evaluate publisher scripts. */ }
	}
	if (!verified) return { text: '', verified: false };
	// Prefer the full labelled section. Generic description/social snippets are often truncated.
	for (const match of html.matchAll(/<(section|div)\b[^>]*>/gi)) {
		const attr = attributes(match[0]);
		if (!(/^abstract$/i.test(attr['data-title'] ?? '') || /^(abstract|html-abstract|abs1-content)$/i.test(attr.id ?? '') || /(?:^|\s)(?:html-abstract|abstract author)(?:\s|$)/i.test(attr.class ?? ''))) continue;
		const text = cleanAbstract(innerElement(html, match.index ?? 0, match[1] ?? 'div'));
		if (text) return { text, verified: true, method: 'labelled-section' };
	}
	for (const obj of structured) { const text = cleanAbstract(obj.abstract); if (text) return { text, verified: true, method: 'json-ld-abstract' }; }
	for (const m of meta) if (/^(citation_abstract|dc.description)$/i.test(m.name ?? m.property ?? '')) {
		const text = cleanAbstract(m.content); if (text) return { text, verified: true, method: 'abstract-metadata' };
	}
	return { text: '', verified: true };
}

/** Only publisher pages on public, known hosts; never crawl arbitrary metadata URLs. */
export function publicPublisherUrl(value: unknown): string | undefined {
	if (typeof value !== 'string') return;
	try { const url = new URL(value);
		if (url.protocol === 'https:' && !url.username && !url.password && !url.port && ['link.springer.com', 'www.mdpi.com', 'mdpi.com', 'ieeexplore.ieee.org', 'www.sciencedirect.com', 'linkinghub.elsevier.com'].includes(url.hostname)) { url.hash = ''; return url.href; }
	} catch { /* Untrusted location is ignored. */ }
	return;
}
