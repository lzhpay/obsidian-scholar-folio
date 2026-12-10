import { App, Notice, Setting } from 'obsidian';
import { CHINESE_MAP, ENGLISH_MAP, FIELDS, validateMapping, type Field } from './properties';
import { filenameStem, VARIABLE_NAMES } from './note-template';
import { STAGE2_DEFAULTS, type Stage2Settings } from './stage2-settings';
import { VaultPathPicker } from './vault-paths';

interface Host {
	app: App;
	settings: Stage2Settings & { notesFolder: string; pdfFolder: string };
	saveSettings(): Promise<void>;
	notifyViews(): void;
	validateConfiguredPaths(): boolean;
}

export function renderStage2Settings(container: HTMLElement, host: Host, redraw: () => void): void {
	new Setting(container).setName('论文保存与命名').setHeading();
	for (const [key, name, kind] of [['notesFolder', '论文保存目录', 'folder'], ['pdfFolder', 'PDF 保存目录', 'folder'], ['templatePath', '文献模板', 'md']] as const) {
		if (key === 'templatePath') new Setting(container).setName('文献模板').setHeading();
		const setting = new Setting(container).setName(name)
			.setDesc(key === 'templatePath' ? '每次导入读取最新 Markdown。留空使用简洁阅读模板；不更新历史正文。模板请放在论文目录外。' : '选择已有库内目录。路径失效时停止写入，请先在文件管理器创建目录再选择。')
			.addText(text => { text.setValue(host.settings[key] || '（内置简洁模板）'); text.inputEl.readOnly = true; })
			.addButton(button => button.setButtonText('选择').onClick(() => {
				new VaultPathPicker(host.app, kind, path => {
					host.settings[key] = path;
					void host.saveSettings().then(() => { host.validateConfiguredPaths(); host.notifyViews(); redraw(); });
				}).open();
			}));
		if (key === 'templatePath') setting.addButton(button => button.setButtonText('使用内置').onClick(async () => { host.settings.templatePath = ''; await host.saveSettings(); redraw(); }));
	}
	new Setting(container).setName('模板变量').setDesc(VARIABLE_NAMES.map(key => `{{${key}}}`).join('、'));
	for (const [key, title] of [['filenameTemplate', 'Markdown 文件命名规则'], ['pdfFilenameTemplate', 'PDF 文件命名规则']] as const) {
		new Setting(container).setName(title).setDesc('默认 {{title}}，无需扩展名。完整保留题名，非法字符安全替换；超长路径截断，同名自动加后缀。')
			.addText(text => text.setValue(host.settings[key]).setPlaceholder(STAGE2_DEFAULTS[key]).onChange(async value => {
				try {
					filenameStem(value, Object.fromEntries(VARIABLE_NAMES.map(k => [k, '示例'])), '论文', '.pdf');
					host.settings[key] = value; await host.saveSettings();
				} catch (error) { new Notice(error instanceof Error ? error.message : '命名规则无效'); }
			}));
	}
	new Setting(container).setName('属性映射').setHeading();
	new Setting(container).setName('新字段默认命名').setDesc('已有中文或英文别名沿用原键；修改映射只影响后续写入，不迁移历史文件。模板中的已有键优先。重复别名必须先人工消除。')
		.addDropdown(drop => drop.addOption('custom', '当前配置').addOption('zh', '中文').addOption('en', '英文').setValue('custom').onChange(async value => {
			if (value === 'custom') return;
			host.settings.propertyMapping = { ...(value === 'zh' ? CHINESE_MAP : ENGLISH_MAP) };
			await host.saveSettings(); host.notifyViews(); redraw();
		}));
	for (const field of Object.keys(FIELDS) as Field[]) {
		new Setting(container).setName(`${FIELDS[field][0]}（${field}）`).addText(text => text.setValue(host.settings.propertyMapping[field]).onChange(async value => {
			const mapping = { ...host.settings.propertyMapping, [field]: value };
			try { validateMapping(mapping); host.settings.propertyMapping = mapping; await host.saveSettings(); host.notifyViews(); }
			catch (error) { new Notice(error instanceof Error ? error.message : '属性映射无效'); }
		}));
	}
	new Setting(container).setName('PDF 管理').setHeading();
	new Setting(container).setName('导入时下载 PDF').setDesc('仅访问开放获取渠道。失败保留笔记；可从命令面板稍后下载或关联本地 PDF。')
		.addDropdown(drop => drop.addOption('auto', '自动下载（默认）').addOption('ask', '询问后下载').addOption('never', '不下载').setValue(host.settings.pdfMode).onChange(async value => {
			host.settings.pdfMode = value as Stage2Settings['pdfMode']; await host.saveSettings();
		}));
	new Setting(container).setName('正文嵌入 PDF').setDesc('默认关闭。启用后，仅在附件验证成功后追加 Obsidian 原生嵌入，可用于 PDF++ 阅读批注。')
		.addToggle(toggle => toggle.setValue(host.settings.pdfEmbed).onChange(async value => { host.settings.pdfEmbed = value; await host.saveSettings(); }));
	new Setting(container).setName('文献总表').setDesc('可以在命令面板创建文献总表，或在已有 .base 添加论文表格和树形视图。论文目录移动后，请检查数据库筛选条件。');
}
