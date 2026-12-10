/** Internal IDs stay English; only the on-disk property names are configurable. */
export const FIELDS = {
	title: ['标题', 'title'], status: ['状态', 'status'], topics: ['主题', 'topics'],
	journal: ['期刊名称', 'journal', 'venue'], authors: ['作者', 'authors'], year: ['年份', 'year'],
	impact_factor: ['IF', 'impact_factor'], cas_quartile: ['中科院分区', 'cas_quartile'],
	sci_quartile: ['JCR', 'sci_quartile'], if_source: ['IF来源', 'if_source'],
	jcr_source: ['JCR来源', 'jcr_source'], cas_source: ['中科院分区来源', 'cas_source'], metric_year: ['指标年份', 'metric_year'],
	findings: ['核心发现', 'findings'], thoughts: ['研究思考', 'thoughts'],
	doi: ['DOI', 'doi', '数字对象标识符'], read_date: ['阅读日期', 'read_date'],
	related: ['相关知识', 'related'], url: ['原文链接', 'url', 'oa_url'], pdf: ['PDF', 'pdf'],
	abstract: ['摘要', 'abstract'],
} as const;
export type Field = keyof typeof FIELDS;
export type PropertyMap = Record<Field, string>;
export type Frontmatter = Record<string, unknown>;
export const CHINESE_MAP = Object.fromEntries(Object.entries(FIELDS).map(([k, a]) => [k, a[0]])) as PropertyMap;
export const ENGLISH_MAP = Object.fromEntries(Object.entries(FIELDS).map(([k]) => [k, k])) as PropertyMap;
const NUMBERS = new Set<Field>(['year', 'impact_factor', 'metric_year']);
const LISTS = new Set<Field>(['topics', 'related']);
export const USER_FIELDS = new Set<Field>(['status', 'topics', 'findings', 'thoughts', 'read_date', 'related']);

export class PropertyConflict extends Error {}

export function validateMapping(mapping: PropertyMap): void {
	const claimed = new Map<string, string>();
	for (const field of Object.keys(FIELDS) as Field[]) {
		const key = mapping[field];
		if (typeof key !== 'string' || !key.trim() || key !== key.trim() || /[\n\r:#[\]{}]/.test(key) || ['__proto__', 'constructor', 'prototype', 'tags', 'arxiv_id', 'type', 'pdf_url'].includes(key)) {
			throw new PropertyConflict(`属性映射无效：${field}`);
		}
		for (const alias of new Set<string>([key, ...FIELDS[field]])) {
			const owner = claimed.get(alias);
			if (owner && owner !== field) throw new PropertyConflict(`属性映射冲突：${alias}`);
			claimed.set(alias, field);
		}
	}
}

export function propertyKey(fm: Frontmatter, field: Field, mapping: PropertyMap): string {
	const existing = [...new Set<string>([mapping[field], ...FIELDS[field]])].filter(k => Object.prototype.hasOwnProperty.call(fm, k));
	if (existing.length > 1) throw new PropertyConflict(`属性冲突：${existing.join(' / ')}。请保留一套字段后重试，原笔记未覆盖。`);
	return existing[0] ?? mapping[field];
}

export function assertProperties(fm: Frontmatter, mapping: PropertyMap): void {
	validateMapping(mapping);
	for (const field of Object.keys(FIELDS) as Field[]) propertyKey(fm, field, mapping);
}

export function readProperty(fm: Frontmatter, field: Field, mapping: PropertyMap): unknown {
	return fm[propertyKey(fm, field, mapping)];
}

export function writeProperty(fm: Frontmatter, field: Field, value: unknown, mapping: PropertyMap): void {
	const key = propertyKey(fm, field, mapping);
	if (value === undefined || value === null || value === '') return;
	if (NUMBERS.has(field)) {
		if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new PropertyConflict(`属性 ${key} 必须是有效数字`);
	}
	// Existing author strings (e.g. authorsShort) remain strings when refreshed.
	fm[key] = field === 'authors' && typeof fm[key] === 'string' && Array.isArray(value) ? value.join('; ') : value;
}

/** Only normalise a newly rendered template. Historical notes are never migrated. */
export function normalizeNewProperties(fm: Frontmatter, mapping: PropertyMap): void {
	assertProperties(fm, mapping);
	for (const field of Object.keys(FIELDS) as Field[]) {
		const key = propertyKey(fm, field, mapping);
		if (!Object.prototype.hasOwnProperty.call(fm, key)) continue;
		let value = fm[key];
		if (NUMBERS.has(field)) {
			if (value === '' || value === null) { fm[key] = null; continue; }
			if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
			if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (field !== 'impact_factor' && !Number.isInteger(value))) throw new PropertyConflict(`${key} 必须是数字或留空`);
			fm[key] = value;
		} else if (LISTS.has(field)) {
			if (!Array.isArray(value) || !value.every(x => typeof x === 'string')) throw new PropertyConflict(`${key} 必须是文本列表`);
		} else if (field === 'authors') {
			if (value !== null && typeof value !== 'string' && !(Array.isArray(value) && value.every(x => typeof x === 'string'))) throw new PropertyConflict(`${key} 必须是文本或作者列表`);
		} else if (value !== null && typeof value !== 'string') throw new PropertyConflict(`${key} 必须是文本或留空`);
		if (field === 'read_date' && value && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value)) throw new PropertyConflict(`${key} 必须为 YYYY-MM-DD 日期`);
	}
}

/** A read-only projection for the original table and tree, preserving their English column IDs. */
export function internalProperties(fm: Frontmatter, mapping: PropertyMap): Frontmatter {
	const result = { ...fm };
	for (const field of Object.keys(FIELDS) as Field[]) {
		try { result[field] = readProperty(fm, field, mapping); }
		catch { result[field] = undefined; }
	}
	return result;
}

export interface ViewProperties {
	title?: string; authors?: string | string[]; year?: number; journal?: string;
	doi?: string; pdf?: unknown; impact_factor?: number; sci_quartile?: string;
	cas_quartile?: string; venue_short?: string; publisher?: string; type?: string; cited_by?: number;
}

/** Tolerate legacy numeric strings for display, without changing their on-disk representation. */
export function viewProperties(fm: Frontmatter, mapping: PropertyMap): ViewProperties {
	const source = internalProperties(fm, mapping), out: Record<string, unknown> = {};
	for (const [key, chinese] of [['publisher', '出版社'], ['type', '论文类型'], ['cited_by', '引用次数']] as const) source[key] ??= source[chinese];
	for (const key of ['title', 'journal', 'doi', 'sci_quartile', 'cas_quartile', 'venue_short', 'publisher', 'type']) if (typeof source[key] === 'string') out[key] = source[key];
	for (const key of ['year', 'impact_factor', 'cited_by']) {
		const value = source[key];
		if ((typeof value === 'number' || typeof value === 'string' && value.trim()) && Number.isFinite(Number(value))) out[key] = Number(value);
	}
	const authors = source.authors;
	if (typeof authors === 'string' || Array.isArray(authors) && authors.every(a => typeof a === 'string')) out.authors = authors;
	out.pdf = source.pdf;
	return out;
}
