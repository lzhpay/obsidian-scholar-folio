import { requestUrl } from 'obsidian';
import { record, withTimeout } from './paper-search';

type Metric = { value: number | string; source: string };
export type JournalMetrics = Partial<Record<'impact_factor' | 'sci_quartile' | 'cas_quartile', Metric>>;
export type JournalResult = { status: 'ok'; metrics: JournalMetrics } | { status: 'unconfigured' } | { status: 'failed'; reason?: 'rate-limit' | 'credential' | 'network' | 'response' };

const CACHE_LIFETIME = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 512;
const REQUEST_SPACING = 550;

export function journalKey(journal: string): string {
	return journal.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function parseJournalMetrics(payload: unknown): JournalResult {
	const response = record(payload);
	const all = record(record(response.data).officialRank).all;
	if (Number(response.code) !== 200) return { status: 'failed', reason: Number(response.code) === 429 ? 'rate-limit' : [401, 403].includes(Number(response.code)) ? 'credential' : 'response' };
	// Success is determined by the API code and data shape, not an optional localized message.
	if (all == null && response.data && typeof response.data === 'object') return { status: 'ok', metrics: {} };
	if (!all || typeof all !== 'object' || Array.isArray(all)) return { status: 'failed', reason: 'response' };

	// The documented fields carry values, with no edition years or JCR category identifiers.
	const rank = record(all);
	const metrics: JournalMetrics = {};
	const raw = rank.sciif;
	const impact = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN;
	if (Number.isFinite(impact) && impact >= 0) metrics.impact_factor = { value: impact, source: 'EasyScholar · JCR (sciif)' };

	for (const field of ['sci', 'ssci'] as const) {
		const quartile = rank[field];
		if (typeof quartile === 'string' && /^Q[1-4]$/.test(quartile.trim())) {
			metrics.sci_quartile = { value: quartile.trim(), source: `EasyScholar · JCR (${field})` };
			break;
		}
	}
	for (const field of ['sciUp', 'sciBase'] as const) {
		const quartile = rank[field];
		if (typeof quartile === 'string' && /^[^\r\n]*[1-4]区$/.test(quartile.trim())) {
			const edition = field === 'sciUp' ? 'CAS upgraded edition' : 'CAS basic edition';
			metrics.cas_quartile = { value: quartile.trim(), source: `EasyScholar · ${edition} (${field})` };
			break;
		}
	}
	return { status: 'ok', metrics };
}

export class JournalMetricClient {
	private cache = new Map<string, { time: number; result: JournalResult }>();
	private pending = new Map<string, Promise<JournalResult>>();
	private queue: Promise<unknown> = Promise.resolve();
	private nextStart = 0;
	private credential = '';

	query(journal: string, secret: string, force = false): Promise<JournalResult> {
		const key = journalKey(journal);
		if (!secret || !key) return Promise.resolve({ status: 'unconfigured' });
		if (secret !== this.credential) {
			this.credential = secret;
			this.cache.clear();
			this.pending.clear();
		}
		const existing = this.pending.get(key);
		if (existing) return existing;
		const stored = this.cache.get(key);
		if (!force && stored && Date.now() - stored.time < CACHE_LIFETIME) return Promise.resolve(stored.result);

		const work = this.queue.then(async (): Promise<JournalResult> => {
			await new Promise<void>(resolve => window.setTimeout(resolve, Math.max(0, this.nextStart - Date.now())));
			if (this.pending.get(key) !== work) return { status: 'unconfigured' };
			this.nextStart = Date.now() + REQUEST_SPACING;
			const params = new URLSearchParams({ publicationName: journal.trim(), secretKey: secret });
			try {
				const response = await withTimeout(requestUrl({ url: `https://www.easyscholar.cc/open/getPublicationRank?${params}`, throw: false }));
				if (response.status !== 200) return { status: 'failed', reason: response.status === 429 ? 'rate-limit' : [401, 403].includes(response.status) ? 'credential' : 'network' };
				const result = parseJournalMetrics(response.json);
				if (this.pending.get(key) !== work) return { status: 'unconfigured' };
				if (result.status === 'ok' && this.pending.get(key) === work) {
					this.cache.delete(key);
					this.cache.set(key, { time: Date.now(), result });
					if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value!);
				}
				return result;
			} catch {
				return { status: 'failed' };
			}
		}).finally(() => { if (this.pending.get(key) === work) this.pending.delete(key); });
		this.pending.set(key, work);
		this.queue = work;
		return work;
	}

	clear(): void {
		this.credential = '';
		this.cache.clear();
		this.pending.clear();
	}
}
