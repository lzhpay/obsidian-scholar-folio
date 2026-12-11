import { propertyKey, validateMapping, type Frontmatter, type PropertyMap } from './properties';

export const AI_FIELDS = ['topics', 'findings', 'thoughts', 'related'] as const;
export type AiField = typeof AI_FIELDS[number];
export interface AiSummary { topics: string[]; findings: string; thoughts: string; related: string[]; sections: Record<string, string>; }
export type AiCache = Record<string, { result: AiSummary; generatedAt: string }>;

export function blank(value: unknown): boolean {
	return value == null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length;
}

/** Strict JSON only: model text is data, never executable instructions or YAML. */
export function validateSummary(value: unknown): AiSummary {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI 未返回有效 JSON 对象。');
	const object = value as Record<string, unknown>;
	if (Object.keys(object).length !== 5 || [...AI_FIELDS, 'sections'].some(key => !Object.prototype.hasOwnProperty.call(object, key))) throw new Error('AI JSON 字段不完整或包含额外字段。');
	const list = (key: 'topics' | 'related'): string[] => {
		const input = object[key];
		if (!Array.isArray(input) || input.length > 20 || !input.every((x: unknown) => typeof x === 'string' && !!x.trim() && x.length <= 200 && !/[\r\n]/.test(x))) throw new Error('AI 列表字段类型或内容无效。');
		return [...new Set((input as string[]).map(x => x.trim()))];
	};
	const text = (key: 'findings' | 'thoughts'): string => {
		const input = object[key];
		if (typeof input !== 'string' || !input.trim() || input.length > 6000) throw new Error('AI 文本字段类型或内容无效。');
		return input.trim();
	};
	const sections = object.sections;
	if (!sections || typeof sections !== 'object' || Array.isArray(sections) || Object.keys(sections).length > 30 || Object.entries(sections).some(([k, v]) => k.length > 200 || ['__proto__', 'constructor', 'prototype'].includes(k) || typeof v !== 'string' || v.length > 12000 || /^\s*(?:#{1,6}\s|```|~~~)|!\[|<[!/a-z]/im.test(v))) throw new Error('AI 正文章节格式无效。');
	const result = { topics: list('topics'), findings: text('findings'), thoughts: text('thoughts'), related: list('related'), sections: sections as Record<string, string> };
	if (!result.topics.length) throw new Error('AI 未返回主题。');
	return result;
}

export function parseSummary(content: string): AiSummary {
	if (content.length > 100000) throw new Error('AI 返回内容过长。');
	let value: unknown;
	try { value = JSON.parse(content); } catch { throw new Error('AI 未返回合法 JSON，请检查模型的 JSON 支持。'); }
	return validateSummary(value);
}

/** Current note keys win, then the user's literature template, then configured names. */
export function summaryKeys(fm: Frontmatter, template: Frontmatter, mapping: PropertyMap): Record<AiField, string> {
	validateMapping(mapping);
	return Object.fromEntries(AI_FIELDS.map(field => {
		const current = propertyKey(fm, field, mapping);
		const key = Object.prototype.hasOwnProperty.call(fm, current) ? current : propertyKey(template, field, mapping);
		const type = template[key];
		if (!blank(type) && (field === 'topics' || field === 'related' ? !Array.isArray(type) || !type.every((x: unknown) => typeof x === 'string') : typeof type !== 'string')) throw new Error('文献模板的 AI 属性类型不匹配，请使用文本或文本列表。');
		return [field, key];
	})) as Record<AiField, string>;
}
