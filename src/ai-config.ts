import { aiEndpoint } from './ai-client';
import { fetchAiModels, testAiConnection, type AiCredentials } from './ai-config-client';
import type { AiHost } from './ai-summary';

interface Snapshot extends AiCredentials { secretId: string; baseUrl: string; }
export interface AiConfigState { models: string[]; loading: boolean; testing: boolean; listMessage: string; testMessage: string; }

/** Session-only configuration state, never written to plugin settings or summary caches. */
export class AiConfiguration {
	readonly state: AiConfigState = { models: [], loading: false, testing: false, listMessage: '', testMessage: '' };
	private snapshot?: Snapshot;
	private listJob?: AbortController;
	private testJob?: AbortController;
	private timer?: number;
	private attempted = false;
	private notify = () => {};
	constructor(private host: AiHost) {}
	attach(notify: () => void): () => void {
		this.notify = notify; this.changed();
		return () => { this.notify = () => {}; this.cancel(); };
	}
	private credentials(): Snapshot {
		const config = this.host.settings.ai;
		const endpoint = aiEndpoint(config.baseUrl);
		const key = config.secretId ? this.host.app.secretStorage.getSecret(config.secretId) : null;
		if (!key) throw new Error('请在钥匙串中配置并选择 API key。');
		return { endpoint, key, secretId: config.secretId, baseUrl: config.baseUrl };
	}
	private current(snapshot: Snapshot): boolean {
		try { const next = this.credentials(); return next.baseUrl === snapshot.baseUrl && next.endpoint === snapshot.endpoint && next.key === snapshot.key && next.secretId === snapshot.secretId; }
		catch { return false; }
	}
	private sync(): Snapshot | undefined {
		let next: Snapshot | undefined;
		try { next = this.credentials(); } catch { /* Incomplete inputs must not trigger requests. */ }
		if (!this.snapshot || !next || !this.current(this.snapshot)) {
			this.cancel(); this.snapshot = next; this.attempted = false;
			this.state.models = []; this.state.listMessage = ''; this.state.testMessage = '';
		}
		return next;
	}
	changed(): void {
		const next = this.sync();
		if (this.timer !== undefined) window.clearTimeout(this.timer);
		if (next && !this.attempted) this.timer = window.setTimeout(() => { this.timer = undefined; void this.loadModels(); }, 600);
		this.notify();
	}
	modelChanged(): void {
		this.testJob?.abort(); this.testJob = undefined; this.state.testing = false; this.state.testMessage = ''; this.notify();
	}
	suggestions(query: string): string[] {
		this.sync();
		return this.state.models.filter(id => id.toLowerCase().includes(query.toLowerCase().trim()));
	}
	async loadModels(): Promise<void> {
		const input = this.sync();
		if (this.state.loading) return;
		if (!input) {
			try { this.credentials(); } catch (error) { this.state.listMessage = (error as Error).message; }
			this.notify(); return;
		}
		if (this.timer !== undefined) { window.clearTimeout(this.timer); this.timer = undefined; }
		this.attempted = true;
		const job = new AbortController(); this.listJob = job;
		this.state.loading = true; this.state.listMessage = '正在获取模型列表…'; this.notify();
		try {
			const models = await fetchAiModels(input, job.signal);
			if (job.signal.aborted || !this.current(input)) return;
			this.state.models = models; this.state.listMessage = `已获取 ${models.length} 个模型，可搜索选择或手动填写。`;
		} catch (error) {
			if (!job.signal.aborted && this.current(input)) this.state.listMessage = `${(error as Error).message} 现有模型不变，可手动填写。`;
		} finally {
			if (this.listJob === job) { this.listJob = undefined; this.state.loading = false; this.notify(); }
		}
	}
	async test(): Promise<void> {
		const input = this.sync(), model = this.host.settings.ai.model.trim();
		if (this.state.testing) return;
		if (!input || !model) {
			this.state.testMessage = '请先完成 Base URL、API key 和模型配置。'; this.notify(); return;
		}
		const job = new AbortController(); this.testJob = job;
		this.state.testing = true; this.state.testMessage = '正在测试连接…'; this.notify();
		try {
			await testAiConnection(input, model, job.signal);
			if (!job.signal.aborted && this.current(input) && this.host.settings.ai.model.trim() === model) this.state.testMessage = '测试通过：模型可调用，JSON 模式请求成功，返回 JSON 对象可解析。';
		} catch (error) {
			if (!job.signal.aborted && this.current(input) && this.host.settings.ai.model.trim() === model) this.state.testMessage = `测试失败：${(error as Error).message}`;
		} finally {
			if (this.testJob === job) { this.testJob = undefined; this.state.testing = false; this.notify(); }
		}
	}
	cancel(): void {
		if (this.timer !== undefined) window.clearTimeout(this.timer);
		this.timer = undefined;
		if (this.listJob) { this.attempted = false; this.state.listMessage = ''; }
		if (this.testJob) this.state.testMessage = '';
		this.listJob?.abort(); this.testJob?.abort(); this.listJob = undefined; this.testJob = undefined;
		this.state.loading = false; this.state.testing = false;
	}
}

const sessions = new WeakMap<AiHost, AiConfiguration>();
export function aiConfiguration(host: AiHost): AiConfiguration {
	let config = sessions.get(host);
	if (!config) { config = new AiConfiguration(host); sessions.set(host, config); }
	return config;
}
export function disposeAiConfiguration(host: AiHost): void { sessions.get(host)?.cancel(); sessions.delete(host); }
