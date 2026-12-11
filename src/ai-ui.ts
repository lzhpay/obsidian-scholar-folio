import { Modal, Notice, Setting, TFile } from 'obsidian';
import { renderAiServiceSettings } from './ai-config-ui';
import { DEFAULT_AI_PROMPT } from './ai-settings';
import { type AiHost, AiSummarizer } from './ai-summary';

interface Host extends AiHost { ai: AiSummarizer; }

export function renderAiSettings(container: HTMLElement, host: Host): () => void {
	new Setting(container).setName('AI 文献总结').setHeading();
	new Setting(container).setName('启用 AI 文献总结').setDesc('默认关闭。启用后手动确认或开启自动总结，才会将当前论文摘要或主动选择的 PDF 文本发送至配置的服务。提示词和当前章节标题也会发送；其他笔记正文不会发送。')
		.addToggle(toggle => toggle.setValue(host.settings.ai.enabled).onChange(async value => { host.settings.ai.enabled = value; if (!value) host.ai.cancelAll(); await host.saveSettings(); }));
	new Setting(container).setName('导入后自动总结摘要').setDesc('仅在创建新文献后触发；不在检索预览时调用，不自动总结 PDF。')
		.addToggle(toggle => toggle.setValue(host.settings.ai.autoImport).onChange(async value => { host.settings.ai.autoImport = value; await host.saveSettings(); }));
	const dispose = renderAiServiceSettings(container, host);
	new Setting(container).setName('总结提示词').setDesc('留空使用内置提示词。直接适配当前笔记已有章节；不需要额外的 Markdown 提示词模板。')
		.addTextArea(text => text.setValue(host.settings.ai.prompt).setPlaceholder(DEFAULT_AI_PROMPT).onChange(async value => { host.settings.ai.prompt = value; await host.saveSettings(); }));
	new Setting(container).setName('AI 任务与缓存').setDesc('缓存仅保存在本库插件配置中（最近 30 份结果，不保存源材料）。取消会停止后续请求和写入；已发送的请求可能仍由服务商处理或计费。')
		.addButton(button => button.setButtonText('取消任务').onClick(() => { host.ai.cancelAll(); new Notice('已取消 AI 任务。'); }))
		.addButton(button => button.setButtonText('清空缓存').onClick(async () => { host.settings.aiCache = {}; await host.saveSettings(); new Notice('已清空 AI 缓存，已有总结不变。'); }));
	return dispose;
}

export class AiSummaryModal extends Modal {
	private basis: 'abstract' | 'pdf' = 'abstract';
	private controller = new AbortController();
	private running = false;
	private deepen = false;
	constructor(private host: Host, private file?: TFile) { super(host.app); }
	onOpen(): void {
		this.setTitle(this.file ? 'AI 总结当前文献' : 'AI 批量总结文献');
		const files = this.file ? [this.file] : this.host.app.vault.getMarkdownFiles().filter(f => this.host.isPaperFile(f));
		this.contentEl.createEl('p', { text: `范围：${files.length} 篇文献。仅补充空白属性和已有空白章节；阅读笔记保留手写。` });
		this.contentEl.createEl('p', { text: '确认后向已配置的 AI 服务发送论文材料、提示词与章节标题。PDF 全文仅在主动选择后发送。' });
		if (this.file) new Setting(this.contentEl).setName('总结依据').addDropdown(drop => drop.addOption('abstract', '摘要（默认）').addOption('pdf', '已关联 PDF 全文（深度总结）').onChange(value => { this.basis = value === 'pdf' ? 'pdf' : 'abstract'; }));
		if (this.file) new Setting(this.contentEl).setName('深化未被修改的 AI 内容').setDesc('默认只补空白。仅 PDF 总结时生效，允许更新指纹一致的 AI 输出，人工填写或修改的内容仍保留。').addToggle(toggle => toggle.setValue(false).onChange(value => { this.deepen = value; }));
		const progress = this.contentEl.createDiv();
		new Setting(this.contentEl).addButton(button => button.setButtonText('取消').onClick(() => this.close()))
			.addButton(button => button.setButtonText('确认总结').setCta().onClick(async () => {
				if (this.running) return;
				this.running = true; button.setDisabled(true); progress.setText('正在总结…');
				try {
					if (this.file) {
						const result = await this.host.ai.summarize(this.file, this.basis, this.controller.signal, undefined, this.deepen);
						progress.setText(({ updated: '总结完成。', skipped: '已跳过：无需补充或当前文献正在总结。', failed: '总结失败，详见提示；已有内容保留。', cancelled: '已取消。' })[result]);
					} else {
						let status = '没有可总结的文献。';
						await this.host.ai.batch(files, this.controller.signal, (done, total, counts) => { status = `${done}/${total} · 更新 ${counts.updated}，跳过 ${counts.skipped}，失败 ${counts.failed}，取消 ${counts.cancelled}`; progress.setText(status); });
						if (this.controller.signal.aborted) progress.setText('已取消后续总结。');
						else progress.setText(`完成 · ${status}`);
					}
				} finally { this.running = false; }
			}));
	}
	onClose(): void { this.controller.abort(); this.contentEl.empty(); }
}

export function registerAiCommands(host: Host): void {
	host.addCommand({ id: 'ai-summarize-current', name: 'AI 总结当前文献', checkCallback: checking => {
		const file = host.app.workspace.getActiveFile();
		if (!host.settings.ai.enabled || !(file instanceof TFile) || !host.canWriteNote(file)) return false;
		if (!checking) new AiSummaryModal(host, file).open(); return true;
	} });
	host.addCommand({ id: 'ai-summarize-batch', name: 'AI 批量总结文献', checkCallback: checking => {
		if (!host.settings.ai.enabled) return false;
		if (!checking) new AiSummaryModal(host).open(); return true;
	} });
}
