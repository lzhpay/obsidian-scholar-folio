import { parseDocument } from 'yaml';
import { authorsShort, citationKey, lastName } from './paper-finder/util';
import type { Frontmatter } from './properties';

export interface TemplateMetadata {
	title: string; authors: string[]; year: number | null; journal: string | null; doi: string;
	arxivId: string | null; oaUrl: string | null; abstract: string | null;
	impactFactor: number | null; sciQuartile: string | null; casQuartile: string | null;
}
export type Variables = Record<string, string | string[] | number | null>;
export const VARIABLE_NAMES = ['title', 'authors', 'author', 'firstAuthor', 'authorsShort', 'year', 'venue', 'journal', 'doi', 'arxiv', 'url', 'citekey', 'abstract', 'date', 'time', 'IF', 'impactFactor', 'impact_factor', 'JCR', 'sciQuartile', 'sci_quartile', 'casQuartile', 'cas_quartile', 'metricYear', 'metric_year'];
const PH = /\{\{\s*([^{}]+?)\s*\}\}/g;
const PREFIX = 'EASYPAPERVARIABLE';
const pad = (x: number) => String(x).padStart(2, '0');

export function templateVariables(meta: TemplateMetadata, now = new Date()): Variables {
	return {
		title: meta.title, authors: meta.authors, author: meta.authors[0] ? lastName(meta.authors[0]) : 'Anonymous',
		firstAuthor: meta.authors[0] ?? '', authorsShort: authorsShort(meta.authors), year: meta.year,
		venue: meta.journal, journal: meta.journal, doi: meta.doi, arxiv: meta.arxivId,
		url: meta.oaUrl ?? `https://doi.org/${meta.doi}`, citekey: citationKey(meta.authors, meta.year?.toString()),
		abstract: meta.abstract, date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
		time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
		IF: meta.impactFactor, impactFactor: meta.impactFactor, impact_factor: meta.impactFactor,
		JCR: meta.sciQuartile, sciQuartile: meta.sciQuartile, sci_quartile: meta.sciQuartile,
		casQuartile: meta.casQuartile, cas_quartile: meta.casQuartile, metricYear: null, metric_year: null,
	};
}

export function substitute(input: string, vars: Variables, body = false): string {
	if (/\{\{|\}\}/.test(input.replace(PH, ''))) throw new Error('模板变量括号不完整');
	return input.replace(PH, (_, key: string) => {
		if (!Object.prototype.hasOwnProperty.call(vars, key)) throw new Error(`未知模板变量：{{${key}}}`);
		const value = vars[key];
		const rendered = (Array.isArray(value) ? value.join('; ') : String(value ?? '')).replace(/[\r\n]+/g, ' ');
		return body ? rendered.replace(/<(?=[A-Za-z/!?])/g, '\\<') : rendered;
	});
}

/** Parse the structure first, then replace scalar values; API text can never inject YAML. */
export function renderTemplate(template: string, vars: Variables): { fm: Frontmatter; body: string } {
	const input = template.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
	if (!input.trim()) throw new Error('文献模板为空，请选择有效 Markdown 模板');
	if (input.includes(PREFIX) || /<%|%>/.test(input)) throw new Error('模板包含不支持的脚本语法或保留字');
	const starts = /^---(?:\n|$)/.test(input);
	const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(input);
	if (starts && !match) throw new Error('模板 YAML 缺少结束分隔符');
	// Validate placeholders in the body as well, before creating any files.
	substitute(input, vars);
	const body = match ? input.slice(match[0].length) : input;
	if (!match) return { fm: {}, body: substitute(body, vars, true) };
	const tokens = new Map<string, string>();
	const source = (match[1] ?? '').replace(PH, (_, key: string) => {
		const token = `${PREFIX}${tokens.size}END`;
		tokens.set(token, key); return token;
	});
	const doc = parseDocument(source, { uniqueKeys: true, schema: 'core' });
	if (doc.errors.length) throw new Error('模板 YAML 格式错误，请修正后重试');
	const parsed: unknown = doc.toJS({ maxAliasCount: 20 });
	if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) throw new Error('模板 YAML 顶层必须是属性映射');
	const walk = (value: unknown, inList = false): unknown => {
		if (typeof value === 'string') {
			const key = tokens.get(value);
			if (key) {
				const raw = vars[key];
				// Paper Finder authors in a list expand into one scalar per author.
				return key === 'authors' && !inList ? (raw as string[]).join('; ') : raw;
			}
			let result = value;
			for (const [token, name] of tokens) result = result.replaceAll(token, substitute(`{{${name}}}`, vars));
			return result;
		}
		if (Array.isArray(value)) return (value as unknown[]).flatMap(v => { const item = walk(v, true); return Array.isArray(item) ? item as unknown[] : [item]; });
		if (value && typeof value === 'object') {
			return Object.fromEntries(Object.entries(value).map(([key, v]) => {
				if (key.includes(PREFIX) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('模板属性名无效');
				return [key, walk(v)];
			}));
		}
		return value;
	};
	return { fm: walk(parsed ?? {}) as Frontmatter, body: substitute(body, vars, true) };
}

export function filenameStem(pattern: string, vars: Variables, folder: string, extension: string): string {
	if (!pattern.trim() || /[/\\]/.test(pattern)) throw new Error('命名规则只能包含文件名和模板变量');
	let stem = substitute(pattern, vars).replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, '_').trim().replace(/^[. ]+|[. ]+$/g, '') || 'Paper';
	if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = `_${stem}`;
	// Retain the complete title where possible; reserve space for Windows' legacy path limit and suffixes.
	const limit = Math.min(230, 240 - folder.length - extension.length);
	if (limit < 20) throw new Error('保存目录过长，请选择更短的目录');
	while (stem.length > limit || new TextEncoder().encode(stem).length > 230) stem = Array.from(stem).slice(0, -1).join('');
	return stem.replace(/[. ]+$/g, '') || 'Paper';
}
