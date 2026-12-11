import { Modal, Notice, Setting, type TFile } from 'obsidian';
import { type AiHost } from './ai-summary';
import { type AbstractNotes } from './abstract-notes';

export class AbstractPasteModal extends Modal {
	private text = '';
	private summarize = false;
	constructor(private host: AiHost & { abstracts: AbstractNotes }, private file: TFile) { super(host.app); }
	onOpen(): void {
		this.setTitle('粘贴原始摘要');
		new Setting(this.contentEl).setName('原始摘要').setDesc('请确认摘要属于当前文献；仅粘贴论文原文，不使用 AI 生成摘要。已有摘要与阅读笔记不会覆盖。').addTextArea(input => input.onChange(value => { this.text = value; }));
		new Setting(this.contentEl).setName('保存后进行 AI 总结').setDesc('使用已有 AI 配置，可能产生费用。').addToggle(toggle => toggle.setValue(false).onChange(value => { this.summarize = value; }));
		new Setting(this.contentEl).addButton(button => button.setButtonText('取消').onClick(() => this.close())).addButton(button => button.setButtonText('确认保存').setCta().onClick(async () => {
			button.setDisabled(true);
			try { const result = await this.host.abstracts.refresh(this.file, { pasted: this.text, summarize: this.summarize }); new Notice(result === 'updated' ? '原始摘要已保存。' : '未写入：摘要已有内容、无效或文献已变化。'); if (result === 'updated') this.close(); }
			finally { button.setDisabled(false); }
		}));
	}
	onClose(): void { this.contentEl.empty(); }
}
