import { requestUrl } from 'obsidian';
import { withTimeout } from './paper-search';
import { ALL_SOURCES, findPapers } from './paper-finder/search';
import type { HttpGet, SourceId } from './paper-finder/types';

export const SOURCE_IDS = Object.keys(ALL_SOURCES) as SourceId[];
export const DEFAULT_SOURCES: Record<SourceId, boolean> = {
	openalex: true, arxiv: true, inspire: true, crossref: true, semanticscholar: false,
};

export function searchCandidates(query: string, textMode: 'title' | 'keywords', sources: Record<SourceId, boolean>, signal: AbortSignal) {
	const http: HttpGet = async (url, headers) => {
		if (signal.aborted) throw new Error('已取消');
		// requestUrl has no AbortSignal. Release the pending UI immediately; never start follow-up work.
		let abort: () => void = () => {};
		const cancelled = new Promise<never>((_, reject) => {
			abort = () => reject(new Error('已取消'));
			signal.addEventListener('abort', abort, { once: true });
		});
		try {
			return await withTimeout(Promise.race([
				requestUrl({ url, headers, throw: false }).then(r => ({ status: r.status, text: r.text }), () => {
					throw new Error('网络错误');
				}), cancelled,
			]));
		} finally { signal.removeEventListener('abort', abort); }
	};
	return findPapers(query, SOURCE_IDS.filter(id => sources[id]), {
		http, mailto: '', openalexKey: '', s2Key: '', limit: 8, textMode, isCancelled: () => signal.aborted,
	});
}
