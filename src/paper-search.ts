export interface Candidate {
	title: string;
	authors: string[];
	year?: number;
	journal?: string;
	doi?: string;
	source: 'OpenAlex' | 'Crossref';
	abstract?: string;
	publisherUrl?: string;
}

export type JsonGet = (url: string) => Promise<unknown>;

export function normalizeDoi(input: string): string | undefined {
	let value = input.trim().replace(/^doi:\s*/i, '');
	if (/^https?:\/\//i.test(value)) {
		try {
			const url = new URL(value);
			if (!/^(dx\.)?doi\.org$/.test(url.hostname) || url.username || url.password || url.port) return;
			value = decodeURIComponent(url.pathname.slice(1));
		} catch { return; }
	}
	return /^10\.\d{4,}\/[\x21-\x7e]+$/i.test(value) ? value.toLowerCase() : undefined;
}

export function withTimeout<T>(work: Promise<T>, ms = 8000): Promise<T> {
	let timer: ReturnType<typeof setTimeout>;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error('Request timed out')), ms);
	});
	return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export function record(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? value as Record<string, unknown> : {};
}

export function array(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }

export function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim().replace(/\s+/g, ' ') : undefined;
}

export function integer(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function fromOpenAlex(value: unknown): Candidate | undefined {
	const row = record(value);
	const title = text(row.title) ?? text(row.display_name);
	if (!title) return;
	return {
		title,
		authors: array(row.authorships).flatMap(item => text(record(record(item).author).display_name) ?? []),
		year: integer(row.publication_year),
		journal: text(record(record(row.primary_location).source).display_name),
		doi: normalizeDoi(text(row.doi) ?? ''),
		source: 'OpenAlex',
	};
}

export function fromCrossref(value: unknown): Candidate | undefined {
	const row = record(value);
	const title = text(array(row.title)[0]);
	if (!title) return;
	return {
		title,
		authors: array(row.author).flatMap(item => {
			const author = record(item);
			return text([text(author.given), text(author.family)].filter(Boolean).join(' ')) ?? text(author.name) ?? [];
		}),
		year: integer(array(array(record(row.issued)['date-parts'])[0])[0]),
		journal: text(array(row['container-title'])[0]),
		doi: normalizeDoi(text(row.DOI) ?? ''),
		source: 'Crossref',
		abstract: typeof row.abstract === 'string' ? row.abstract : undefined,
		publisherUrl: text(record(record(row.resource).primary).URL) ?? text(row.URL),
	};
}

const CROSSREF = 'https://api.crossref.org/works';

export async function crossrefDoi(doi: string, get: JsonGet): Promise<Candidate | undefined> {
	const row = fromCrossref(record(await get(`${CROSSREF}/${encodeURIComponent(doi)}`)).message);
	return row?.doi === doi ? row : undefined;
}
