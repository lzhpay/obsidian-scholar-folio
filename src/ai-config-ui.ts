import { AbstractInputSuggest, SecretComponent, Setting, type App, type ButtonComponent } from 'obsidian';
import { aiConfiguration, type AiConfiguration } from './ai-config';
import type { AiHost } from './ai-summary';

class ModelSuggest extends AbstractInputSuggest<string> {
	constructor(app: App, input: HTMLInputElement, private config: AiConfiguration, private select: (value: string) => void) { super(app, input); }
	getSuggestions(query: string): string[] { return this.config.suggestions(query); }
	renderSuggestion(model: string, el: HTMLElement): void { el.setText(model); }
	selectSuggestion(model: string): void { this.setValue(model); this.select(model); this.close(); }
}

export function renderAiServiceSettings(container: HTMLElement, host: AiHost): () => void {
	const config = aiConfiguration(host);
	new Setting(container).setName('Base URL').addText(text => text.setValue(host.settings.ai.baseUrl).setPlaceholder('服务商接口地址（含版本路径）').onChange(async value => {
		host.settings.ai.baseUrl = value.trim(); config.changed(); await host.saveSettings();
	}));
	const secret = new Setting(container).setName('API key').setDesc('使用 Obsidian 钥匙串。URL 和密钥就绪后自动获取模型列表，仅向服务商发送认证请求，不发送笔记。');
	new SecretComponent(host.app, secret.controlEl).setValue(host.settings.ai.secretId).onChange(id => {
		host.settings.ai.secretId = id; config.changed(); void host.saveSettings();
	});
	let refresh!: ButtonComponent, test!: ButtonComponent, suggest!: ModelSuggest;
	const selectModel = async (value: string) => { host.settings.ai.model = value.trim(); config.modelChanged(); await host.saveSettings(); };
	new Setting(container).setName('Model').setDesc('输入名称搜索下拉列表，也可直接填写服务商提供的模型名称。')
		.addText(text => { text.setValue(host.settings.ai.model).setPlaceholder('搜索或手动填写模型').onChange(selectModel); suggest = new ModelSuggest(host.app, text.inputEl, config, value => { void selectModel(value); }); })
		.addButton(button => { refresh = button; button.setButtonText('获取模型列表').onClick(() => config.loadModels()); });
	const listStatus = container.createDiv({ attr: { role: 'status', 'aria-live': 'polite' } });
	new Setting(container).setName('测试连接').setDesc('发送简短合成请求验证模型和 JSON 模式，可能产生少量 API 费用；不发送论文内容。')
		.addButton(button => { test = button; button.setButtonText('测试连接').onClick(() => config.test()); });
	const testStatus = container.createDiv({ attr: { role: 'status', 'aria-live': 'polite' } });
	const detach = config.attach(() => {
		if (!config.state.models.length) suggest.close();
		refresh.setDisabled(config.state.loading).setButtonText(config.state.loading ? '正在获取…' : '获取模型列表');
		test.setDisabled(config.state.testing).setButtonText(config.state.testing ? '正在测试…' : '测试连接');
		listStatus.setText(config.state.listMessage); testStatus.setText(config.state.testMessage);
	});
	return () => { suggest.close(); detach(); };
}
