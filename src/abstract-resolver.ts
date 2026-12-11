import { normalizeDoi, record } from './paper-search';
import { cleanAbstract, invertedAbstract, publicPublisherUrl, publisherAbstract } from './abstract-text';

export type AbstractSource = 'OpenAlex' | 'Crossref' | 'Semantic Scholar' | 'Publisher' | '检索候选' | 'arXiv' | '用户粘贴' | '关联PDF';
export interface AbstractAttempt { source: AbstractSource; status: string; url?: string; http?: number; }
export interface AbstractResult { text: string; source?: AbstractSource; url?: string; status: 'ok' | 'missing'; attempts: AbstractAttempt[]; }
export interface AbstractSeed { text?: string | null; source?: AbstractSource; url?: string; publisherUrl?: string; attempts?: AbstractAttempt[]; }
export interface AbstractResponse { status: number; text: string; headers?: Record<string, string>; }
export type AbstractHttp = (url: string, signal: AbortSignal) => Promise<AbstractResponse>;

export class AbstractResolver {
	private pending = new Map<string, Promise<AbstractResult>>();
	private cache = new Map<string, { result: AbstractResult; time: number }>();
	private last = new Map<string, number>();
	private cooldown = new Map<string, number>();
	private controllers = new Set<AbortController>();
	private gates = new Map<string, Promise<void>>();
	constructor(private http: AbstractHttp) {}
	dispose(): void { for (const controller of this.controllers) controller.abort(); this.cache.clear(); }
	resolve(input: string, seed: AbstractSeed = {}, force = false): Promise<AbstractResult> {
		const doi = normalizeDoi(input);
		if (!doi) return Promise.reject(new Error('缺少有效 DOI，未获取摘要。'));
		const text = cleanAbstract(seed.text);
		if (text && seed.source) return Promise.resolve({ text, source: seed.source, url: seed.url, status: 'ok', attempts: seed.attempts ?? [] });
		const existing = this.pending.get(doi); if (existing) return existing;
		const cached = this.cache.get(doi); if (!force && cached && Date.now() - cached.time < 6 * 3600000) return Promise.resolve(cached.result);
		const controller = new AbortController(); this.controllers.add(controller);
		const task = this.run(doi, seed, controller.signal).then(result => {
			if (result.text && !controller.signal.aborted) { this.cache.set(doi, { result, time: Date.now() }); if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value ?? ''); }
			return result;
		}).finally(() => { this.pending.delete(doi); this.controllers.delete(controller); });
		this.pending.set(doi, task); return task;
	}
	private async run(doi: string, seed: AbstractSeed, signal: AbortSignal): Promise<AbstractResult> {
		const attempts: AbstractAttempt[] = [...seed.attempts ?? []];
		let publisher = publicPublisherUrl(seed.publisherUrl);
		if (!publisher && doi.startsWith('10.1007/')) publisher = `https://link.springer.com/article/${doi}`;
		for (const source of ['OpenAlex', 'Crossref', 'Semantic Scholar', 'Publisher'] as const) {
			if (signal.aborted) throw new Error('摘要获取已取消。');
			if (attempts.some(a => a.source === source)) continue;
			const url = source === 'OpenAlex' ? `https://api.openalex.org/works/doi:${encodeURIComponent(doi)}`
				: source === 'Crossref' ? `https://api.crossref.org/works/${encodeURIComponent(doi)}`
				: source === 'Semantic Scholar' ? `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=title,abstract,externalIds,url` : publisher;
			if (!url) { attempts.push({ source, status: 'no-public-url' }); continue; }
			const host = new URL(url).hostname;
			const previous = this.gates.get(host) ?? Promise.resolve();
			let release: () => void = () => {};
			const gate = new Promise<void>(resolve => { release = resolve; }); this.gates.set(host, gate);
			await previous;
			try {
				if ((this.cooldown.get(host) ?? 0) > Date.now()) { attempts.push({ source, status: 'cooldown', url }); continue; }
				const wait = Math.max(0, (this.last.get(host) ?? 0) + 1100 - Date.now());
				if (wait) await new Promise<void>(resolve => window.setTimeout(resolve, wait));
				if (signal.aborted) throw new Error('摘要获取已取消。');
				this.last.set(host, Date.now());
				const response = await this.http(url, signal);
				if (signal.aborted) throw new Error('摘要获取已取消。');
				if (response.status < 200 || response.status >= 300) {
					attempts.push({ source, status: `HTTP ${response.status}`, http: response.status, url });
					if (response.status === 401 || response.status === 403) this.cooldown.set(host, Date.now() + 15 * 60000);
					if (response.status === 429) {
						const raw = response.headers?.['retry-after'] ?? response.headers?.['Retry-After'];
						const seconds = Number(raw), deadline = raw && !Number.isFinite(seconds) ? Date.parse(raw) : Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
						this.cooldown.set(host, Number.isFinite(deadline) ? Math.max(Date.now() + 1100, deadline) : Date.now() + 60000);
					}
					continue;
				}
				let text = '', verified = false;
				if (source === 'Publisher') {
					const parsed = publisherAbstract(response.text, doi); text = parsed.text; verified = parsed.verified;
				} else {
					const payload = record(JSON.parse(response.text)), row = source === 'Crossref' ? record(payload.message) : payload;
					const id = source === 'Crossref' ? row.DOI : source === 'OpenAlex' ? row.doi : record(row.externalIds).DOI;
					verified = typeof id === 'string' && normalizeDoi(id) === doi;
					if (verified) {
						text = source === 'OpenAlex' ? cleanAbstract(invertedAbstract(row.abstract_inverted_index)) : cleanAbstract(row.abstract);
						if (source === 'OpenAlex') publisher ||= publicPublisherUrl(record(row.primary_location).landing_page_url);
						if (source === 'Crossref') publisher = publicPublisherUrl(record(record(row.resource).primary).URL) ?? publisher ?? publicPublisherUrl(row.URL);
					}
				}
				attempts.push({ source, status: !verified ? 'doi-mismatch-or-unverified' : text ? 'ok' : 'no-usable-abstract', http: response.status, url });
				if (text && verified) return { text, source, url, status: 'ok', attempts };
			} catch {
				if (signal.aborted) throw new Error('摘要获取已取消。');
				attempts.push({ source, status: 'network-timeout-or-invalid-response', url });
			} finally { release(); if (this.gates.get(host) === gate) this.gates.delete(host); }
		}
		return { text: '', status: 'missing', attempts };
	}
}
