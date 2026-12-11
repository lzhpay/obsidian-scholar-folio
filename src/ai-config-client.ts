import { requestUrl, type RequestUrlParam } from 'obsidian';
import { aiEndpoint, interruptible } from './ai-client';

export interface AiCredentials { endpoint: string; key: string; }

export function modelsEndpoint(base: string): string {
	const url = new URL(aiEndpoint(base));
	url.pathname = url.pathname.replace(/\/chat\/completions$/, '/models');
	return url.href;
}

/** Configuration probes never send literature, retry paid requests, or echo remote errors. */
async function probe(input: AiCredentials, request: RequestUrlParam, signal: AbortSignal): Promise<unknown> {
	let response;
	try {
		response = await interruptible(requestUrl({ ...request, headers: { Authorization: `Bearer ${input.key}`, 'Content-Type': 'application/json' }, throw: false }), signal);
	} catch {
		if (signal.aborted) throw new Error('配置已变化或操作已取消。');
		throw new Error('网络异常或请求超时，请检查地址与网络；未自动重试。');
	}
	if (response.status < 200 || response.status >= 300) {
		const reason = ({ 400: '请求参数不受支持，请检查模型及 JSON 模式兼容性', 401: '密钥无效或已过期', 403: '无权访问此接口或模型', 404: '接口路径或模型不存在', 429: '服务限流或额度不足' } as Record<number, string>)[response.status] ?? (response.status >= 500 ? '服务商暂不可用' : '请求被服务商拒绝');
		throw new Error(`HTTP ${response.status}：${reason}。`);
	}
	try { return response.json as unknown; } catch { throw new Error('服务未返回有效 JSON 响应。'); }
}

export async function fetchAiModels(input: AiCredentials, signal: AbortSignal): Promise<string[]> {
	const payload = await probe(input, { url: modelsEndpoint(input.endpoint), method: 'GET' }, signal);
	const data = payload && typeof payload === 'object' ? (payload as { data?: unknown }).data : undefined;
	if (!Array.isArray(data)) throw new Error('模型列表格式无效，仍可手动填写模型名称。');
	const models = [...new Set(data.flatMap((entry: unknown) => {
		const id: unknown = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined;
		return typeof id === 'string' && id.trim() && !id.includes(input.key) ? [id.trim()] : [];
	}))].sort();
	if (!models.length) throw new Error('服务未返回可选模型，仍可手动填写模型名称。');
	return models;
}

export async function testAiConnection(input: AiCredentials, model: string, signal: AbortSignal): Promise<void> {
	const payload = await probe(input, { url: input.endpoint, method: 'POST', body: JSON.stringify({
		model, response_format: { type: 'json_object' }, max_tokens: 32,
		messages: [{ role: 'user', content: 'Return only this JSON object: {"ok":true}' }],
	}) }, signal);
	const content: unknown = (payload as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
	if (typeof content !== 'string' || content.includes(input.key)) throw new Error('连接成功，但模型未返回有效 JSON 文本。');
	let parsed: unknown;
	try { parsed = JSON.parse(content); } catch { throw new Error('连接成功，但返回内容无法解析为 JSON，请检查 JSON 模式支持。'); }
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('连接成功，但返回内容不是 JSON 对象。');
}
