export interface AiSettings {
	enabled: boolean;
	autoImport: boolean;
	baseUrl: string;
	secretId: string;
	model: string;
	prompt: string;
}

export const AI_DEFAULTS: AiSettings = {
	enabled: false, autoImport: false, baseUrl: '', secretId: '', model: '', prompt: '',
};

export function aiSettings(value: unknown): AiSettings {
	const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
	return {
		enabled: input.enabled === true, autoImport: input.autoImport === true,
		...Object.fromEntries((['baseUrl', 'secretId', 'model', 'prompt'] as const).map(key => [key, typeof input[key] === 'string' ? input[key].trim() : ''])),
	} as AiSettings;
}

export const DEFAULT_AI_PROMPT = '用中文总结提供的论文材料。主题用简短关键词；核心发现概括方法与结论；研究思考区分证据、局限与待验证设想。相关知识只列与材料明确相关的知识概念或笔记标题，无法确定则返回空列表。';
