import { App, Modal, Notice, Plugin, PluginSettingTab, Setting, requestUrl, TFile, TFolder, Menu, normalizePath, BasesView, QueryController, AbstractInputSuggest, stringifyYaml, parseYaml, getFrontMatterInfo, SecretComponent, setIcon } from 'obsidian';
import { array, crossrefDoi, fromOpenAlex, integer, normalizeDoi, record, text, withTimeout } from './paper-search';
import { PaperSearchModal } from './search-modal';
import { DEFAULT_SOURCES, SOURCE_IDS } from './finder-search';
import { SOURCE_LABELS, type Paper, type SourceId } from './paper-finder/types';
import { assertProperties, CHINESE_MAP, viewProperties, normalizeNewProperties, PropertyConflict, propertyKey, readProperty, writeProperty, type Field, type Frontmatter, type ViewProperties } from './properties';
import { renderStage2Settings } from './stage2-ui';
import { DEFAULT_BODY, STAGE2_DEFAULTS, type Stage2Settings } from './stage2-settings';
import { filenameStem, renderTemplate, templateVariables } from './note-template';
import { isWithin, renamedPath, validRelativePath, VaultPathPicker } from './vault-paths';
import { pdfLinkPath, validPdf } from './pdf-validation';
import { registerCommands, UpdateModal } from './commands';
import { writeAuxiliary } from './auxiliary-properties';
import { JournalMetricClient, journalKey, type JournalMetrics, type JournalResult } from './journal-metrics';
import { AI_DEFAULTS, aiSettings, type AiSettings } from './ai-settings';
import { type AiCache } from './ai-schema';
import { AiSummarizer } from './ai-summary';
import { registerAiCommands, renderAiSettings } from './ai-ui';
import { disposeAiConfiguration } from './ai-config';
import { AbstractNotes } from './abstract-notes';
import { cleanAbstract, invertedAbstract } from './abstract-text';
import { type AbstractSeed } from './abstract-resolver';

function safeSetIcon(element: HTMLElement, icon: string): void {
	if (typeof setIcon === 'function') setIcon(element, icon);
}

const METRIC_FIELDS = {
	impact_factor: 'if_source', sci_quartile: 'jcr_source', cas_quartile: 'cas_source',
} as const;
const METRIC_KEYS = Object.keys(METRIC_FIELDS) as (keyof typeof METRIC_FIELDS)[];
const STALE_METRICS = new Error('Stale metric refresh');

const TREE_VIEW = 'easy-paper-stage1-tree';
const TABLE_VIEW = 'easy-paper-stage1-table';
const DOI_CHANGED = new Error('DOI changed while refreshing');
interface ViewEntry { file: TFile; frontmatter?: Frontmatter; }

async function getPaperJson(url: string): Promise<unknown> {
	const response = await withTimeout(requestUrl({ url, throw: false }));
	if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
	return response.json;
}

function noteDois(fm: Record<string, unknown> | undefined): string[] {
	return [...new Set([fm?.doi, fm?.DOI, fm?.['数字对象标识符']].flatMap(value =>
		typeof value === 'string' ? normalizeDoi(value) ?? [] : []))];
}

function webUrl(value: unknown): string | undefined {
	if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return;
	try {
		const url = new URL(value);
		if (!url.username && !url.password) return url.href;
	} catch { /* A malformed link is not metadata. */ }
	return;
}

/* ============================================================
 * 类型定义
 * ============================================================ */

interface NumericColorRule {
	threshold: number;
	color: string;
}

interface EnumColorRule {
	value: string;
	color: string;
}

interface PaperManagerSettings extends Stage2Settings {
	ai: AiSettings;
	aiCache: AiCache;
	searchSources: Record<SourceId, boolean>;
	searchAsYouType: boolean;
	notesFolder: string;
	pdfFolder: string;
	unpaywallEmail: string;
	easyScholarSecretId: string;
	paperTag: string;
	sourceDoiMap: Record<string, string>;
	columnVisibility: Record<string, boolean>;
	sortBy: string;
	sortOrder: 'asc' | 'desc';
	numericColors: Record<string, NumericColorRule[]>;
	enumColors: Record<string, EnumColorRule[]>;
	columnWidths: Record<string, number>;
	managedAttachments: Record<string, string>;
}

/* ============================================================
 * 默认配置
 * ============================================================ */

const COLUMN_DEFS: Array<{ key: string; label: string; required?: boolean }> = [
	{ key: 'name', label: '名称', required: true },
	{ key: 'authors', label: '作者' },
	{ key: 'year', label: '年份' },
	{ key: 'venue', label: '期刊/会议' },
	{ key: 'type', label: '类型' },
	{ key: 'doi', label: 'DOI' },
	{ key: 'cited_by', label: '引用数' },
	{ key: 'impact_factor', label: 'IF' },
	{ key: 'sci_quartile', label: 'JCR' },
	{ key: 'cas_quartile', label: '中科院' },
	{ key: 'pdf', label: 'PDF' },
];

const SORT_OPTIONS: Array<{ key: string; label: string }> = [
	{ key: 'ctime', label: '创建时间' },
	{ key: 'mtime', label: '修改时间' },
	{ key: 'name', label: '名称' },
	{ key: 'year', label: '年份' },
	{ key: 'cited_by', label: '引用数' },
	{ key: 'impact_factor', label: '影响因子' },
];

/** 表格视图默认列宽（像素）。name 列不设，自动占满剩余空间 */
const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
	authors: 100,
	year: 55,
	venue: 110,
	type: 90,
	doi: 130,
	cited_by: 60,
	impact_factor: 50,
	sci_quartile: 50,
	cas_quartile: 80,
	pdf: 44,
};

const DEFAULT_SETTINGS: PaperManagerSettings = {
	ai: AI_DEFAULTS,
	aiCache: {},
	...STAGE2_DEFAULTS,
	managedAttachments: {},
	searchSources: DEFAULT_SOURCES,
	searchAsYouType: true,
	notesFolder: '论文',
	pdfFolder: '论文/pdfs',
	unpaywallEmail: '',
	easyScholarSecretId: '',
	paperTag: 'paper',
	sourceDoiMap: {},
	columnVisibility: {
		name: true, authors: true, year: true, venue: true, type: true,
		doi: true, cited_by: true, impact_factor: true, sci_quartile: true,
		cas_quartile: true, pdf: true,
	},
	sortBy: 'ctime',
	columnWidths: {},
	sortOrder: 'desc',
	numericColors: {
		cited_by: [
			{ threshold: 500, color: '#ef4444' },
			{ threshold: 200, color: '#3b82f6' },
			{ threshold: 100, color: '#22c55e' },
		],
		impact_factor: [
			{ threshold: 20, color: '#ef4444' },
			{ threshold: 10, color: '#3b82f6' },
			{ threshold: 5, color: '#22c55e' },
		],
	},
	enumColors: {
		sci_quartile: [
			{ value: 'Q1', color: '#ef4444' },
			{ value: 'Q2', color: '#3b82f6' },
			{ value: 'Q3', color: '#22c55e' },
			{ value: 'Q4', color: '' },
		],
		cas_quartile: [
			{ value: '1区', color: '#ef4444' },
			{ value: '2区', color: '#3b82f6' },
			{ value: '3区', color: '#22c55e' },
			{ value: '4区', color: '' },
		],
	},
};

interface PaperMetadata {
	doi: string;
	arxivId: string | null;
	title: string;
	authors: string[];
	year: number | null;
	journal: string | null;
	venueShort: string | null;
	publisher: string | null;
	type: string | null;
	citedByCount: number | null;
	pdfUrl: string | null;
	oaUrl: string | null;
	abstract: string | null;
	abstractSeed?: AbstractSeed;
	issn: string | null;
	impactFactor: number | null;
	sciQuartile: string | null;
	casQuartile: string | null;
	metrics?: JournalMetrics;
}

const CONFERENCE_MAP: Record<string, string> = {
	'computer vision and pattern recognition': 'CVPR',
	'international conference on computer vision': 'ICCV',
	'european conference on computer vision': 'ECCV',
	'neural information processing systems': 'NeurIPS',
	'advances in neural information processing systems': 'NeurIPS',
	'international conference on machine learning': 'ICML',
	'international conference on learning representations': 'ICLR',
	'aaai conference on artificial intelligence': 'AAAI',
	'international joint conference on artificial intelligence': 'IJCAI',
	'association for computational linguistics': 'ACL',
	'empirical methods in natural language processing': 'EMNLP',
	'north american chapter of the association for computational linguistics': 'NAACL',
	'international conference on acoustics, speech and signal processing': 'ICASSP',
	'international conference on robotics and automation': 'ICRA',
	'knowledge discovery and data mining': 'KDD',
	'the web conference': 'WWW',
	'world wide web conference': 'WWW',
	'special interest group on data communication': 'SIGCOMM',
	'human factors in computing systems': 'CHI',
	'medical image computing and computer assisted intervention': 'MICCAI',
	'computer aided verification': 'CAV',
	'foundations of software engineering': 'FSE',
	'international conference on software engineering': 'ICSE',
	'symposium on operating systems principles': 'SOSP',
	'operating systems design and implementation': 'OSDI',
	'networked systems design and implementation': 'NSDI',
};

type RefreshResult = 'updated' | 'skipped' | 'failed';

/* ============================================================
 * 主插件
 * ============================================================ */

export default class PaperManagerPlugin extends Plugin {
	settings!: PaperManagerSettings;
	ai!: AiSummarizer;
	abstracts!: AbstractNotes;
	private lastArxivRequest = 0;
	private imports = new Map<string, Promise<void>>();
	private reservedPaths = new Set<string>();
	private attachmentJobs = new Map<string, Promise<void>>();
	private renameQueue: Promise<void> = Promise.resolve();

	public currentExplorerPath = '';
	private viewListeners = new Set<() => void>();

	private metrics = new JournalMetricClient();
	private batchMetricsRunning = false;
	private settingsWrites: Promise<void> = Promise.resolve();

	async onload() {
		await this.loadSettings();
		this.ai = new AiSummarizer(this);
		this.abstracts = new AbstractNotes(this);
		this.app.workspace.onLayoutReady(() => { this.validateConfiguredPaths(); });
		registerCommands(this);
		registerAiCommands(this);
		this.addRibbonIcon('search', '检索与导入文献', () => this.openSearch());

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu: Menu, file) => {
				if (file instanceof TFolder) {
					menu.addItem((item) => {
						item.setTitle('检索与导入文献')
							.setIcon('file-plus')
							.onClick(() => this.openSearch(file.path));
					});
				}
				if (file instanceof TFile && this.canWriteNote(file)) {
					const cache = this.app.metadataCache.getFileCache(file);
					if (this.noteDois(cache?.frontmatter).length === 1) {
						menu.addItem((item) => {
							item.setTitle('更新当前文献信息')
								.setIcon('refresh-cw')
								.onClick(() => new UpdateModal(this, file).open());
						});
					}
				}
			})
		);

		this.registerDomEvent(document, 'click', evt => this.followFileExplorer(evt, false));
		this.registerDomEvent(document, 'dblclick', evt => this.followFileExplorer(evt, true));

		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			this.renameQueue = this.renameQueue.then(() => this.handleRename(file.path, oldPath)).catch(() => { new Notice('路径同步失败，请检查设置与附件关联。'); });
			return this.renameQueue;
		}));

		this.registerEvent(this.app.vault.on('delete', async (file) => {
			for (const path of Object.keys(this.settings.sourceDoiMap)) if (isWithin(path, file.path)) delete this.settings.sourceDoiMap[path];
			for (const [note, pdf] of Object.entries(this.settings.managedAttachments)) {
				if (isWithin(note, file.path) || isWithin(pdf, file.path)) delete this.settings.managedAttachments[note];
			}
			await this.saveSettings();
			this.validateConfiguredPaths();
		}));

		this.registerBasesView(TREE_VIEW, {
			name: '论文树形视图',
			icon: 'lucide-folder-tree',
			factory: (controller: QueryController, containerEl: HTMLElement) =>
				new PaperTreeBasesView(controller, containerEl, this),
		});

		this.registerBasesView(TABLE_VIEW, {
			name: '论文表格视图',
			icon: 'lucide-table',
			factory: (controller: QueryController, containerEl: HTMLElement) =>
				new PaperTableBasesView(controller, containerEl, this),
		});
		// Existing Bases keep these original Easy Paper view identifiers unchanged.
		this.registerBasesView('paper-tree-view', { name: '论文树形视图（旧总表）', icon: 'folder-tree', factory: (c, el) => new PaperTreeBasesView(c, el, this) });
		this.registerBasesView('paper-manager-view', { name: '论文表格视图（旧总表）', icon: 'table', factory: (c, el) => new PaperTableBasesView(c, el, this) });

		this.addSettingTab(new PaperManagerSettingTab(this.app, this));
	}

	private noteDois(fm: Frontmatter | undefined): string[] {
		return [...new Set([...noteDois(fm), ...[fm?.[this.settings.propertyMapping.doi]].flatMap(value => typeof value === 'string' ? normalizeDoi(value) ?? [] : [])])];
	}

	onunload(): void { this.metrics.clear(); this.ai?.dispose(); this.abstracts?.dispose(); disposeAiConfiguration(this); }

	canWriteNote(file: TFile): boolean {
		return file.extension === 'md' && file.path !== this.settings.templatePath
			&& !isWithin(file.path, this.settings.pdfFolder) && validRelativePath(file.path, this.app.vault.configDir);
	}

	validateConfiguredPaths(showNotice = true): boolean {
		const errors: string[] = [];
		for (const key of ['notesFolder', 'pdfFolder'] as const) {
			const path = this.settings[key];
			if (!validRelativePath(path, this.app.vault.configDir) || !(this.app.vault.getAbstractFileByPath(path) instanceof TFolder)) errors.push(`${key === 'notesFolder' ? '论文目录' : 'PDF 目录'}：${path}`);
		}
		const template = this.settings.templatePath;
		if (template && (!validRelativePath(template, this.app.vault.configDir) || !(this.app.vault.getAbstractFileByPath(template) instanceof TFile) || !template.toLowerCase().endsWith('.md'))) errors.push(`文献模板：${template}`);
		if (isWithin(this.settings.notesFolder, this.settings.pdfFolder)) errors.push('论文目录不能位于 PDF 目录内');
		if (template && isWithin(template, this.settings.notesFolder)) errors.push('请将文献模板放到论文目录外，避免进入文献总表');
		if (errors.length && showNotice) new Notice(`配置路径失效或不安全，请在设置中重新选择：\n${errors.join('\n')}`, 12000);
		return !errors.length;
	}

	isPaperFile(file: TFile): boolean {
		return this.canWriteNote(file) && isWithin(file.path, this.settings.notesFolder);
	}

	viewProperties(fm: Frontmatter): ViewProperties { return viewProperties(fm, this.settings.propertyMapping); }

	entryProperties(entry: ViewEntry): ViewProperties {
		return this.viewProperties(this.app.metadataCache.getFileCache(entry.file)?.frontmatter ?? entry.frontmatter ?? {});
	}

	private async handleRename(newPath: string, oldPath: string) {
		const previousNotes = this.settings.notesFolder;
		for (const key of ['notesFolder', 'pdfFolder', 'templatePath'] as const) this.settings[key] = renamedPath(this.settings[key], oldPath, newPath);
		this.settings.sourceDoiMap = Object.fromEntries(Object.entries(this.settings.sourceDoiMap).map(([path, doi]) => [renamedPath(path, oldPath, newPath), doi]));
		const attachments = Object.entries(this.settings.managedAttachments);
		this.settings.managedAttachments = Object.fromEntries(attachments.map(([note, pdf]) => [renamedPath(note, oldPath, newPath), renamedPath(pdf, oldPath, newPath)]));
		await this.saveSettings();
		for (const [oldNote, oldPdf] of attachments) {
			const notePath = renamedPath(oldNote, oldPath, newPath), pdfPath = renamedPath(oldPdf, oldPath, newPath);
			if (notePath === oldNote && pdfPath === oldPdf) continue;
			const note = this.app.vault.getAbstractFileByPath(notePath);
			const pdf = this.app.vault.getAbstractFileByPath(pdfPath);
			if (!(note instanceof TFile) || !this.canWriteNote(note) || !(pdf instanceof TFile)) continue;
			try {
				await this.app.fileManager.processFrontMatter(note, (fm: Frontmatter) => {
					assertProperties(fm, this.settings.propertyMapping);
					const link = pdfLinkPath(readProperty(fm, 'pdf', this.settings.propertyMapping));
					const resolved = link ? this.app.metadataCache.getFirstLinkpathDest(link, note.path) : null;
					if (link === oldPdf || link === pdfPath || resolved === pdf) writeProperty(fm, 'pdf', `[[${pdfPath}]]`, this.settings.propertyMapping);
					else throw new PropertyConflict(`附件关联已被修改：${note.path}，请人工检查。`);
				});
				// Only update the exact embed produced by this plugin, leaving all annotations untouched.
				if (oldPdf !== pdfPath) await this.app.vault.process(note, content => content.replaceAll(`![[${oldPdf}]]`, `![[${pdfPath}]]`));
			} catch (error) { new Notice(error instanceof Error ? error.message : '附件路径同步失败，请人工检查。'); }
		}
		if (previousNotes !== this.settings.notesFolder) {
			this.currentExplorerPath = '';
			for (const base of this.app.vault.getAllLoadedFiles()) {
				if (base instanceof TFile && base.extension === 'base' && (await this.app.vault.read(base)).includes(oldPath)) new Notice(`论文目录已变更，请检查数据库筛选条件：${base.path}。已有 .base 未修改。`, 15000);
			}
		}
		this.notifyViews();
	}

	registerViewListener(fn: () => void): () => void {
		this.viewListeners.add(fn);
		return () => this.viewListeners.delete(fn);
	}

	notifyViews() {
		this.viewListeners.forEach(fn => {
			try { fn(); } catch (e) { console.error('[PaperManager] view listener error', e); }
		});
	}

	setExplorerPath(relPath: string) {
		if (this.currentExplorerPath === relPath) return;
		this.currentExplorerPath = relPath;
		this.notifyViews();
	}

	private followFileExplorer(evt: MouseEvent, folder: boolean): void {
		if (evt.button !== 0 || evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey) return;
		const target = evt.target as Element | null;
		if (!target?.closest?.('.workspace-leaf-content[data-type="file-explorer"]')) return;
		const selector = folder ? '.nav-folder-title' : '.nav-file-title';
		const path = target.closest(selector)?.getAttribute('data-path');
		if (!path || !validRelativePath(path, this.app.vault.configDir)) return;
		const entry = this.app.vault.getAbstractFileByPath(path);
		if (folder ? !(entry instanceof TFolder) : !(entry instanceof TFile) || !this.isPaperFile(entry)) return;

		const root = this.settings.notesFolder;
		const parent = folder ? path : path.slice(0, path.lastIndexOf('/'));
		if (isWithin(parent, root) && !isWithin(parent, this.settings.pdfFolder)) {
			this.setExplorerPath(parent === root ? '' : parent.slice(root.length + 1));
		}
	}

	getDefaultFolder(): string { return this.settings.notesFolder; }

	async createDefaultFolders(): Promise<boolean> {
		const notes = DEFAULT_SETTINGS.notesFolder;
		const pdfs = DEFAULT_SETTINGS.pdfFolder;
		if (this.settings.notesFolder !== notes || this.settings.pdfFolder !== pdfs) {
			new Notice('当前使用自定义目录。请选择已有目录，或在文件管理器中创建目录。');
			return false;
		}
		try {
			for (const path of [notes, pdfs]) {
				const entry = this.app.vault.getAbstractFileByPath(path);
				if (entry && !(entry instanceof TFolder)) throw new Error('Folder path occupied');
			}
			for (const path of [notes, pdfs]) {
				if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
			}
			new Notice('默认论文目录已就绪。可以从命令面板检索论文或使用 DOI 导入。');
			return true;
		} catch {
			new Notice('无法创建默认目录，请检查同名文件和目录权限。');
			return false;
		}
	}

	async createLibraryBase(): Promise<void> {
		if (!this.validateConfiguredPaths()) return;
		const path = '文献总表.base';
		try {
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) { await this.app.workspace.getLeaf().openFile(existing); return; }
			if (this.pathExists(path)) { new Notice('文献总表位置已有同名文件或目录。'); return; }
			const base = await this.app.vault.create(path, stringifyYaml({
				filters: { and: [
					'file.ext == "md"',
					'file.inFolder(' + JSON.stringify(this.settings.notesFolder) + ')',
					'!file.inFolder(' + JSON.stringify(this.settings.pdfFolder) + ')',
				] },
				views: [{ type: TABLE_VIEW, name: '论文表格' }, { type: TREE_VIEW, name: '论文目录' }],
			}));
			await this.app.workspace.getLeaf().openFile(base);
		} catch { new Notice('无法创建或打开文献总表，请检查路径及权限。'); }
	}

	validateTargetFolder(path: string): { valid: boolean; error?: string; normalized?: string } {
		if (!path || !path.trim()) return { valid: false, error: '存放位置不能为空' };
		if (!validRelativePath(path, this.app.vault.configDir)) {
			return { valid: false, error: '请输入有效的库内相对路径' };
		}
		const folder = normalizePath(path.trim()).replace(/\/+$/, '');
		const pdfFolder = normalizePath(this.settings.pdfFolder).replace(/\/+$/, '');
		if (folder === pdfFolder || folder.startsWith(pdfFolder + '/')) {
			return { valid: false, error: `不能选择 PDF 附件文件夹「${pdfFolder}」或其子目录` };
		}
		if (!(this.app.vault.getAbstractFileByPath(folder) instanceof TFolder)) return { valid: false, error: '目录不存在，请先创建并在设置中重新选择' };
		return { valid: true, normalized: folder };
	}

	promptForDOI(defaultFolder?: string) {
		new DOIInputModal(this.app, this, defaultFolder).open();
	}

	openSearch(folder?: string): void {
		new PaperSearchModal(this.app, {
			sources: { ...this.settings.searchSources }, live: this.settings.searchAsYouType,
			findExisting: (papers, signal) => this.findSearchNotes(papers, signal),
			importDoi: (doi, paper) => this.createPaperNote(doi, folder, paper),
		}).open();
	}

	async associatedPdf(file: TFile): Promise<TFile | null> {
		try {
			const fm = record(parseYaml(getFrontMatterInfo(await this.app.vault.read(file)).frontmatter));
			const path = pdfLinkPath(readProperty(fm, 'pdf', this.settings.propertyMapping));
			const pdf = path ? this.app.metadataCache.getFirstLinkpathDest(path, file.path) : null;
			return pdf && await this.isValidLocalPdf(pdf) ? pdf : null;
		} catch { return null; }
	}

	async refreshNoteMetadata(file: TFile, silent = false, force = false): Promise<RefreshResult> {
		if (!this.canWriteNote(file)) return 'skipped';
		const cache = this.app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter;
		if (!fm) { if (!silent) new Notice('该笔记没有 Frontmatter'); return 'failed'; }
		try { assertProperties(fm, this.settings.propertyMapping); }
		catch (error) { new Notice(error instanceof Error ? error.message : '属性冲突'); return 'failed'; }

		const [currentDoi, conflict] = this.noteDois(fm);
		if (!currentDoi || conflict) {
			if (!silent) new Notice('该笔记缺少有效 DOI，或 DOI 字段冲突，无法刷新');
			return 'failed';
		}
		const sourceDoi = this.settings.sourceDoiMap[file.path];

		if (!force && sourceDoi && normalizeDoi(sourceDoi) === currentDoi) {
			if (!silent) new Notice(`元数据已是最新（来源：${sourceDoi}），无需刷新`);
			return 'skipped';
		}

		if (!silent) {
			if (sourceDoi) new Notice(`检测到 DOI 变更（${sourceDoi} → ${currentDoi}），正在刷新...`);
			else new Notice(`正在首次生成元数据（${currentDoi}）...`);
		}

		const meta = await this.fetchMetadata(currentDoi, false);
		if (!meta) {
			if (!silent) new Notice(`无法查询到 DOI：${currentDoi}，笔记未修改`);
			return 'failed';
		}

		const oldArxivId = typeof fm.arxiv_id === 'string' ? fm.arxiv_id : null;
		try {
			await this.app.fileManager.processFrontMatter(file, (fresh: Frontmatter) => {
				const current = this.noteDois(fresh);
				if (!this.canWriteNote(file) || current.length !== 1 || current[0] !== currentDoi) throw DOI_CHANGED;
				this.applyMetadata(fresh, meta, oldArxivId);
			});
		} catch (error) {
			if (error instanceof PropertyConflict) { new Notice(error.message); return 'failed'; }
			if (error !== DOI_CHANGED) throw error;
			if (!silent) new Notice('查询期间 DOI 已变化，未更新笔记。');
			return 'skipped';
		}
		await this.rememberDoi(file, meta.doi);
		if (!silent) new Notice('元数据已刷新');
		return 'updated';
	}

	async batchRefreshAll() {
		const folderPath = normalizePath(this.settings.notesFolder);
		const files = this.app.vault.getMarkdownFiles().filter(f => this.isPaperFile(f));
		const targets = files.filter(f => {
			const cache = this.app.metadataCache.getFileCache(f);
			return this.noteDois(cache?.frontmatter).length === 1;
		});

		if (targets.length === 0) {
			new Notice(`文件夹 ${folderPath} 下没有带 doi 字段的笔记`);
			return;
		}

		const modal = new ProgressModal(this.app, targets.length);
		modal.open();

		let updated = 0, skipped = 0, failed = 0;
		for (let i = 0; i < targets.length; i++) {
			const file = targets[i];
			if (!file) continue;
			modal.updateProgress(i + 1, file.basename, updated, skipped, failed);
			try {
				const result = await this.refreshNoteMetadata(file, true);
				if (result === 'updated') updated++;
				else if (result === 'skipped') skipped++;
				else failed++;
			} catch (e) {
				console.error(`刷新失败: ${file.path}`, e);
				failed++;
			}
			await new Promise(r => window.setTimeout(r, 300));
		}
		modal.complete(updated, skipped, failed);
	}

	private applyMetadata(fm: Frontmatter, meta: PaperMetadata, oldArxivId?: string | null, creating = false) {
		const mapping = this.settings.propertyMapping;
		assertProperties(fm, mapping);
		const fields: Partial<Record<Field, unknown>> = {
			doi: meta.doi, title: meta.title, authors: meta.authors.length ? meta.authors : null,
			year: meta.year, journal: meta.journal,
			url: meta.oaUrl ?? `https://doi.org/${meta.doi}`,
		};
		for (const [field, value] of Object.entries(fields)) {
			const id = field as Field;
			// A rendered authorsShort string and other nonempty template scalars are authoritative on creation.
			const currentValue = readProperty(fm, id, mapping);
			if (creating && currentValue != null && currentValue !== '' && !(Array.isArray(currentValue) && currentValue.length === 0)) continue;
			writeProperty(fm, id, value, mapping);
		}
		if (meta.metrics) {
			for (const field of METRIC_KEYS) {
				const metric = meta.metrics[field];
				if (!metric) continue;
				const value = readProperty(fm, field, mapping);
				if (creating && value != null && value !== '' && value !== metric.value) continue;
				// DOI metadata refresh can fill blanks. Use the metric command to replace existing metrics.
				if (!creating && value != null && value !== '') continue;
				writeProperty(fm, field, metric.value, mapping);
				writeProperty(fm, METRIC_FIELDS[field], metric.source, mapping);
			}
		}
		if (meta.arxivId) fm.arxiv_id = meta.arxivId;
		else if (oldArxivId) fm.arxiv_id = oldArxivId;
		if (!meta.arxivId && oldArxivId) fm.previous_doi = `10.48550/arXiv.${oldArxivId}`;
		if (meta.venueShort) fm.venue_short = meta.venueShort;
		writeAuxiliary(fm, { issn: meta.issn, publisher: meta.publisher, type: meta.type, cited_by: meta.citedByCount, pdf_url: meta.pdfUrl }, creating);
		// Templates control whether an abstract appears in YAML or only in their custom body.
		const existingAbstract = readProperty(fm, 'abstract', mapping);
		if ((!creating || Object.prototype.hasOwnProperty.call(fm, propertyKey(fm, 'abstract', mapping))) && (creating || existingAbstract == null || typeof existingAbstract === 'string' && !existingAbstract.trim())) writeProperty(fm, 'abstract', meta.abstract, mapping);
		if (creating) {
			if (!Object.prototype.hasOwnProperty.call(fm, '类型')) fm['类型'] = '学术文献';
			const defaults: Partial<Record<Field, unknown>> = { status: '待读', topics: [], findings: null, thoughts: null, read_date: null, related: [], year: null, impact_factor: null, metric_year: null, sci_quartile: null, cas_quartile: null };
			for (const [field, value] of Object.entries(defaults)) {
				const key = propertyKey(fm, field as Field, mapping);
				if (!Object.prototype.hasOwnProperty.call(fm, key) || field === 'status' && (fm[key] === null || fm[key] === '')) fm[key] = value;
			}
		}
		const existingTags: unknown[] = Array.isArray(fm.tags) ? [...fm.tags as unknown[]] : (fm.tags ? [fm.tags] : []);
		if (!existingTags.includes(this.settings.paperTag)) existingTags.push(this.settings.paperTag);
		fm.tags = existingTags;
	}

	private async rememberDoi(file: TFile, doi: string) {
		this.settings.sourceDoiMap[file.path] = doi;
		await this.saveSettings();
	}

	async addPaperTagToAll() {
		const folderPath = normalizePath(this.settings.notesFolder);
		const files = this.app.vault.getMarkdownFiles().filter(f => this.isPaperFile(f));
		if (files.length === 0) { new Notice(`文件夹 ${folderPath} 下没有 Markdown 文件`); return; }

		const confirmed = await this.confirmDialog(
			`将为 ${folderPath} 下的 ${files.length} 个文件添加「${this.settings.paperTag}」标签，是否继续？`
		);
		if (!confirmed) return;

		let count = 0;
		for (const file of files) {
			if (!this.isPaperFile(file)) continue;
			let added = false;
			await this.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
				const existing: unknown[] = Array.isArray(fm.tags) ? [...fm.tags as unknown[]] : (fm.tags ? [fm.tags] : []);
				if (!existing.includes(this.settings.paperTag)) {
					existing.push(this.settings.paperTag);
					fm.tags = existing;
					added = true;
				}
			});
			if (added) count++;
		}
		new Notice(`已为 ${count} 篇笔记添加 ${this.settings.paperTag} 标签`);
	}

	private getVenueShort(journalName: string | null): string | null {
		if (!journalName) return null;
		const parenMatch = journalName.match(/\(([A-Z][A-Z0-9-]{1,15})\)/);
		if (parenMatch?.[1]) return parenMatch[1];
		const lower = journalName.toLowerCase();
		for (const [key, abbr] of Object.entries(CONFERENCE_MAP)) {
			if (lower.includes(key)) return abbr;
		}
		return null;
	}

	async fetchMetadata(doi: string, includeMetrics = true): Promise<PaperMetadata | null> {
		const cleanDoi = normalizeDoi(doi);
		if (!cleanDoi) return null;
		const arxivMatch = cleanDoi.match(/^10\.48550\/arxiv\.(.+)$/i);
		if (arxivMatch?.[1]) {
			const arxivMeta = await this.fetchArxivMetadata(arxivMatch[1]);
			if (arxivMeta && normalizeDoi(arxivMeta.doi) === cleanDoi) return { ...arxivMeta, doi: cleanDoi };
		}

		try {
			const data = record(await getPaperJson(`https://api.openalex.org/works/doi:${encodeURIComponent(cleanDoi)}`));
			const candidate = fromOpenAlex(data);
			if (candidate?.doi !== cleanDoi) throw new Error('DOI not confirmed');
			const primary = record(data.primary_location);
			const source = record(primary.source);
			const journalName = candidate.journal ?? null;
			const pdfUrl = webUrl(record(data.best_oa_location).pdf_url)
				?? array(data.locations).map(loc => webUrl(record(loc).pdf_url)).find(Boolean)
				?? webUrl(primary.pdf_url) ?? null;
			const abstract = invertedAbstract(data.abstract_inverted_index) || null;
			const metrics = includeMetrics ? await this.lookupImportMetrics(journalName) : this.metricMetadata({});

			return {
				doi: cleanDoi, arxivId: null,
				title: candidate.title, authors: candidate.authors,
				year: candidate.year ?? null,
				journal: journalName, venueShort: this.getVenueShort(journalName),
				publisher: text(source.host_organization_name) ?? null,
				type: text(data.type) ?? null,
				citedByCount: integer(data.cited_by_count) ?? null,
				pdfUrl, oaUrl: webUrl(primary.landing_page_url) ?? `https://doi.org/${cleanDoi}`,
				abstract, abstractSeed: { text: abstract, source: 'OpenAlex', url: `https://api.openalex.org/works/doi:${encodeURIComponent(cleanDoi)}`, publisherUrl: webUrl(primary.landing_page_url), attempts: [{ source: 'OpenAlex', status: abstract ? 'ok' : 'no-usable-abstract' }] }, issn: text(source.issn_l) ?? text(array(source.issn)[0]) ?? null,
				...metrics,
			};
		} catch { /* Try an exact Crossref DOI lookup, never a title match. */ }
		try {
			const candidate = await crossrefDoi(cleanDoi, getPaperJson);
			if (!candidate) return null;
			const journal = candidate.journal ?? null;
			return {
				doi: cleanDoi, arxivId: null, title: candidate.title, authors: candidate.authors,
				year: candidate.year ?? null, journal, venueShort: this.getVenueShort(journal),
				publisher: null, type: null, citedByCount: null, pdfUrl: null, oaUrl: null,
				abstract: cleanAbstract(candidate.abstract) || null, abstractSeed: { text: candidate.abstract, source: 'Crossref', url: `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`, publisherUrl: candidate.publisherUrl, attempts: [{ source: 'OpenAlex', status: 'metadata-unavailable-or-doi-mismatch' }, { source: 'Crossref', status: cleanAbstract(candidate.abstract) ? 'ok' : 'no-usable-abstract' }] }, issn: null, ...(includeMetrics ? await this.lookupImportMetrics(journal) : this.metricMetadata({})),
			};
		} catch { return null; }
	}

	private currentMetricSecret(): string {
		const id = this.settings.easyScholarSecretId;
		return id ? this.app.secretStorage.getSecret(id)?.trim() ?? '' : '';
	}

	private metricMetadata(metrics: JournalMetrics) {
		return {
			metrics,
			impactFactor: typeof metrics.impact_factor?.value === 'number' ? metrics.impact_factor.value : null,
			sciQuartile: typeof metrics.sci_quartile?.value === 'string' ? metrics.sci_quartile.value : null,
			casQuartile: typeof metrics.cas_quartile?.value === 'string' ? metrics.cas_quartile.value : null,
		};
	}

	private async lookupImportMetrics(journal: string | null) {
		const secret = this.currentMetricSecret();
		const result = journal ? await this.metrics.query(journal, secret) : undefined;
		return this.metricMetadata(result?.status === 'ok' && secret === this.currentMetricSecret() ? result.metrics : {});
	}

	async refreshJournalMetrics(file: TFile, batch?: Map<string, Promise<JournalResult>>, secret = this.currentMetricSecret(), options: { initial?: Frontmatter; fillOnly?: boolean; force?: boolean } = {}): Promise<RefreshResult> {
		const report = (result: RefreshResult, message: string) => {
			if (!batch) new Notice(message);
			return result;
		};
		if (!secret) return report('failed', '请先在设置中选择 EasyScholar 密钥。');
		const mapping = this.settings.propertyMapping;
		const fm = options.initial ?? this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!this.canWriteNote(file) || !fm) return report('skipped', '当前文件缺少可用的期刊属性。');
		try {
			assertProperties(fm, mapping);
			const journal = readProperty(fm, 'journal', mapping);
			if (typeof journal !== 'string' || !journalKey(journal)) return report('skipped', '当前笔记缺少期刊名称。');
			const key = journalKey(journal);
			const doi = this.noteDois(fm);
			if (doi.length > 1) throw new PropertyConflict('DOI 属性冲突');
			let work = batch?.get(key);
			if (!work) {
				work = this.queryJournal(journal, text(fm.ISSN) ?? text(fm.issn) ?? '', secret, options.force !== false);
				batch?.set(key, work);
			}
			const result = await work;
			if (result.status !== 'ok') return report('failed', result.status === 'unconfigured' ? '未配置期刊指标密钥，文献笔记已保留。' : result.reason === 'rate-limit' ? '期刊指标接口限流，请稍后更新。' : result.reason === 'credential' ? '期刊指标密钥无效或权限不足，请检查设置。' : '期刊指标查询失败，请稍后更新；笔记已保留。');
			const available = METRIC_KEYS.filter(field => result.metrics[field]);
			if (available.length === 0) return report('skipped', 'EasyScholar 未返回可用指标。');
			const year = propertyKey(fm, 'metric_year', mapping);
			const changes = available.filter(field => {
				const metric = result.metrics[field]!;
				if (options.fillOnly && readProperty(fm, field, mapping) != null && readProperty(fm, field, mapping) !== '') return false;
				return readProperty(fm, field, mapping) !== metric.value
					|| readProperty(fm, METRIC_FIELDS[field], mapping) !== metric.source;
			});
			if (changes.length === 0) return report('skipped', '期刊指标无变化。');
			await this.app.fileManager.processFrontMatter(file, (fresh: Frontmatter) => {
				const currentJournal = readProperty(fresh, 'journal', mapping);
				if (!this.canWriteNote(file) || this.app.vault.getAbstractFileByPath(file.path) !== file
					|| this.settings.propertyMapping !== mapping || secret !== this.currentMetricSecret()
					|| typeof currentJournal !== 'string' || journalKey(currentJournal) !== key
					|| this.noteDois(fresh).join(' ') !== doi.join(' ')) throw STALE_METRICS;
				for (const field of changes) {
					for (const item of [field, METRIC_FIELDS[field]]) {
						const before = propertyKey(fm, item, mapping);
						const after = propertyKey(fresh, item, mapping);
						if (before !== after || fm[before] !== fresh[after]) throw STALE_METRICS;
					}
				}
				for (const field of changes) {
					const metric = result.metrics[field]!;
					writeProperty(fresh, field, metric.value, mapping);
					writeProperty(fresh, METRIC_FIELDS[field], metric.source, mapping);
				}
				// A full replacement invalidates the old shared edition year. Keep it for any retained legacy value.
				if (fm[year] != null && propertyKey(fresh, 'metric_year', mapping) === year && fresh[year] === fm[year]
					&& METRIC_KEYS.every(field => available.includes(field) || readProperty(fresh, field, mapping) == null)) fresh[year] = null;
			});
			this.notifyViews();
			return report('updated', '期刊指标已刷新。');
		} catch (error) {
			if (error === STALE_METRICS) return report('skipped', '查询期间笔记或配置已变化，已保留原指标。');
			return report('failed', error instanceof PropertyConflict ? error.message : '无法更新期刊指标，已保留笔记。');
		}
	}

	private async queryJournal(journal: string, issn: string, secret: string, force: boolean): Promise<JournalResult> {
		const first = await this.metrics.query(journal, secret, force);
		if (first.status === 'ok' && !Object.keys(first.metrics).length && /^\d{4}-\d{3}[\dXx]$/.test(issn)) return this.metrics.query(issn, secret, force);
		return first;
	}

	async batchRefreshJournalMetrics(): Promise<void> {
		if (this.batchMetricsRunning) return;
		const secret = this.currentMetricSecret();
		if (!secret) { new Notice('请先在设置中选择 EasyScholar 密钥。'); return; }
		const targets = this.app.vault.getMarkdownFiles().filter(file => this.isPaperFile(file));
		if (!targets.length) { new Notice('论文目录中没有可刷新的笔记。'); return; }
		const modal = new ProgressModal(this.app, targets.length);
		const batch = new Map<string, Promise<JournalResult>>();
		const counts = { updated: 0, skipped: 0, failed: 0 };
		this.batchMetricsRunning = true;
		try {
			modal.open();
			for (const [index, file] of targets.entries()) {
				if (secret !== this.currentMetricSecret()) { counts.skipped += targets.length - index; break; }
				modal.updateProgress(index + 1, file.basename, counts.updated, counts.skipped, counts.failed);
				counts[await this.refreshJournalMetrics(file, batch, secret)]++;
			}
			modal.complete(counts.updated, counts.skipped, counts.failed);
		} finally { this.batchMetricsRunning = false; }
	}

	private async fetchArxivMetadata(arxivId: string): Promise<PaperMetadata | null> {
		const now = Date.now();
		const elapsed = now - this.lastArxivRequest;
		if (elapsed < 3000) await new Promise(r => window.setTimeout(r, 3000 - elapsed));
		this.lastArxivRequest = Date.now();

		try {
			const resp = await withTimeout(requestUrl({
				url: `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
				headers: { 'User-Agent': 'ObsidianPaperManager/1.0' }
			}));
			const doc = new DOMParser().parseFromString(resp.text, 'application/xml');
			const entries = doc.querySelectorAll('entry');
			if (entries.length === 0) return null;
			const entry = entries.item(0);
			const title = (entry.querySelector('title')?.textContent || 'Untitled').replace(/\s+/g, ' ').trim();
			const authors: string[] = [];
			entry.querySelectorAll('author name').forEach(el => {
				const name = el.textContent?.trim();
				if (name) authors.push(name);
			});
			const publishedStr = entry.querySelector('published')?.textContent;
			const year = publishedStr ? integer(new Date(publishedStr).getFullYear()) ?? null : null;
			const abstract = (entry.querySelector('summary')?.textContent || '').replace(/\s+/g, ' ').trim() || null;
			const pdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
			const entryId = entry.querySelector('id')?.textContent || '';
			const idMatch = entryId.match(/abs\/(.+)$/);
			const normalizedId = idMatch?.[1] ?? arxivId;

			return {
				doi: `10.48550/arXiv.${arxivId}`, arxivId: normalizedId,
				title, authors, year,
				journal: 'arXiv', venueShort: null,
				publisher: 'arXiv', type: 'preprint',
				citedByCount: null, pdfUrl,
				oaUrl: `https://arxiv.org/abs/${arxivId}`,
				abstract, issn: null,
				impactFactor: null, sciQuartile: null, casQuartile: null
			};
		} catch (e) { console.error('arXiv 查询失败', e); return null; }
	}

	createPaperNote(input: string, targetFolder?: string, preview?: Paper): Promise<void> {
		const doi = normalizeDoi(input);
		if (!doi) { new Notice('请输入有效的 DOI 或 DOI 链接。'); return Promise.resolve(); }
		const pending = this.imports.get(doi);
		if (pending) return pending;
		const work = this.importPaper(doi, targetFolder, preview).catch((error: unknown) => {
			new Notice(error instanceof Error ? error.message : '导入未能完成，请检查目标目录及文件权限。');
		}).finally(() => this.imports.delete(doi));
		this.imports.set(doi, work);
		return work;
	}

	private async findByDoi(doi: string): Promise<TFile | undefined> {
		return (await this.findDoiNotes(new Set([doi]))).get(doi);
	}

	private findSearchNotes(papers: Paper[], signal: AbortSignal) {
		return this.findDoiNotes(new Set(papers.flatMap(paper => paper.doi ?? [])), signal);
	}

	private async findDoiNotes(remaining: Set<string>, signal?: AbortSignal) {
		const found = new Map<string, TFile>();
		if (!remaining.size) return found;
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (signal?.aborted || !remaining.size) break;
			const cache = this.app.metadataCache.getFileCache(file);
			let fm = cache?.frontmatter;
			let keys = this.noteDois(fm);
			if (!cache) {
				// Newly created notes can appear before the metadata index catches up.
				let info;
				try { info = getFrontMatterInfo(await this.app.vault.read(file)); }
				catch (error) { if (!signal) throw error; else continue; }
				try { if (info.exists) { fm = record(parseYaml(info.frontmatter)); keys = this.noteDois(fm); } }
				catch { continue; }
			}
			if (!signal && keys.some(doi => remaining.has(doi))) assertProperties(fm ?? {}, this.settings.propertyMapping);
			for (const doi of keys) if (remaining.delete(doi)) found.set(doi, file);
		}
		return found;
	}

	private pathExists(path: string): boolean {
		const key = path.toLowerCase();
		return this.app.vault.getAllLoadedFiles().some(file => file.path.toLowerCase() === key);
	}

	private async importPaper(doi: string, targetFolder?: string, preview?: Paper) {
		const existing = await this.findByDoi(doi);
		if (existing) {
			new Notice('此 DOI 已有文献笔记，未修改原文件。');
			await this.app.workspace.getLeaf().openFile(existing); return;
		}
		if (!this.validateConfiguredPaths()) return;
		const folder = this.validateTargetFolder(targetFolder ?? this.settings.notesFolder).normalized;
		if (!folder) { new Notice('论文存放位置无效，请重新选择已有目录。'); return; }
		new Notice(`正在查询 DOI: ${doi}…`);
		const meta = await this.fetchMetadata(doi, false);
		if (!meta) { new Notice('未取得与此 DOI 一致的论文元数据，未创建笔记。'); return; }
		const checked = await this.findByDoi(doi);
		if (checked) { await this.app.workspace.getLeaf().openFile(checked); return; }
		const vars = templateVariables(meta);
		const templateFile = this.settings.templatePath ? this.app.vault.getAbstractFileByPath(this.settings.templatePath) : null;
		if (this.settings.templatePath && !(templateFile instanceof TFile)) throw new Error('文献模板路径失效，请重新选择');
		const template = templateFile instanceof TFile ? await this.app.vault.read(templateFile) : DEFAULT_BODY;
		const { fm, body } = renderTemplate(template, vars);
		normalizeNewProperties(fm, this.settings.propertyMapping);
		// Templates must not claim a different work or an unvalidated attachment.
		const templateDoi = readProperty(fm, 'doi', this.settings.propertyMapping);
		if (templateDoi && (typeof templateDoi !== 'string' || normalizeDoi(templateDoi) !== doi)) throw new PropertyConflict('模板 DOI 与论文 DOI 冲突');
		if (readProperty(fm, 'pdf', this.settings.propertyMapping)) throw new PropertyConflict('模板 PDF 属性必须留空，附件验证后才能写入');
		this.applyMetadata(fm, meta, null, true);
		normalizeNewProperties(fm, this.settings.propertyMapping);
		const pdfFolder = this.settings.pdfFolder;
		const stem = filenameStem(this.settings.filenameTemplate, vars, folder, '.md');
		const pdfStem = filenameStem(this.settings.pdfFilenameTemplate, vars, pdfFolder, '.pdf');
		let suffix = 1;
		const paths = () => [normalizePath(`${folder}/${stem}${suffix > 1 ? ` (${suffix})` : ''}.md`), normalizePath(`${pdfFolder}/${pdfStem}${suffix > 1 ? ` (${suffix})` : ''}.pdf`)] as const;
		while (paths().some(path => this.pathExists(path) || this.reservedPaths.has(path.toLowerCase()))) suffix++;
		const [filePath, pdfPath] = paths();
		if (!this.validateConfiguredPaths() || !this.validateTargetFolder(folder).valid) return;
		for (const path of [filePath, pdfPath]) this.reservedPaths.add(path.toLowerCase());
		try {
			const file = await this.app.vault.create(filePath, `---\n${stringifyYaml(fm).trimEnd()}\n---\n${body}`);
			new Notice(`已创建: ${filePath}`);
			await this.rememberDoi(file, meta.doi);
			await this.app.workspace.getLeaf().openFile(file);
			// Independent post-import jobs: failures must never undo the created note.
			await Promise.allSettled([
				this.abstracts.refresh(file, { automatic: true, seed: meta.abstract ? meta.abstractSeed ?? { text: meta.abstract, source: 'arXiv' } : preview?.doi === doi && cleanAbstract(preview.abstract) ? { text: preview.abstract, source: '检索候选', attempts: meta.abstractSeed?.attempts } : meta.abstractSeed }),
				this.refreshJournalMetrics(file, undefined, this.currentMetricSecret(), { initial: fm, fillOnly: true, force: false }),
				(async () => {
					if (this.settings.pdfMode === 'never') return;
					if (this.settings.pdfMode === 'ask' && !await this.confirmDialog('文献笔记已创建，是否下载开放获取 PDF？')) return;
					try { const pdf = await this.downloadPDF(meta, pdfPath); if (pdf) await this.linkLocalPdf(file, pdf, doi); }
					catch { new Notice('PDF 下载失败，文献笔记已保留。'); }
				})(),
			]);
		} finally {
			for (const path of [filePath, pdfPath]) this.reservedPaths.delete(path.toLowerCase());
		}
	}

	private async getUnpaywallPdfUrl(doi: string): Promise<string | null> {
		if (!this.settings.unpaywallEmail.trim()) return null;
		try {
			const resp = await withTimeout(requestUrl({
				url: `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(this.settings.unpaywallEmail)}`
			}));
			if (resp.status < 200 || resp.status >= 300) return null;
			const data = record(resp.json);
			const best = webUrl(record(data.best_oa_location).url_for_pdf);
			if (best) return best;
			for (const loc of array(data.oa_locations)) {
				const url = webUrl(record(loc).url_for_pdf);
				if (url) return url;
			}
			return null;
		} catch { return null; }
	}

	private buildPublisherPdfUrl(doi: string): string | null {
		const arxivMatch = doi.match(/^10\.48550\/arxiv\.(.+)$/i);
		if (arxivMatch) return `https://arxiv.org/pdf/${arxivMatch[1]}.pdf`;
		if (doi.startsWith('10.1371/')) {
			const match = doi.match(/^10\.1371\/journal\.(\w+)\./);
			const journalCode = match ? match[1] : 'pone';
			const path = journalCode === 'pone' ? 'plosone' : 'plos' + journalCode;
			return `https://journals.plos.org/${path}/article/file?id=${doi}&type=printable`;
		}
		return null;
	}

	async downloadPDF(meta: PaperMetadata, pdfPath: string): Promise<TFile | null> {
		if (this.pathExists(pdfPath)) {
			const existing = this.app.vault.getAbstractFileByPath(pdfPath);
			if (existing instanceof TFile && await this.isValidLocalPdf(existing)) return existing;
			new Notice('PDF 路径已被占用，未覆盖已有文件。');
			return null;
		}

		const folderPath = pdfPath.slice(0, pdfPath.lastIndexOf('/'));
		if (!validRelativePath(pdfPath, this.app.vault.configDir) || folderPath !== this.settings.pdfFolder || !(this.app.vault.getAbstractFileByPath(folderPath) instanceof TFolder)) {
			new Notice('PDF 目录失效，请重新选择。笔记已保留。'); return null;
		}

		const candidates: string[] = [];
		if (meta.arxivId && meta.pdfUrl) candidates.push(meta.pdfUrl);
		else {
			const unpaywallUrl = await this.getUnpaywallPdfUrl(meta.doi);
			if (unpaywallUrl) candidates.push(unpaywallUrl);
		}
		if (meta.pdfUrl) candidates.push(meta.pdfUrl);
		if (meta.oaUrl) candidates.push(meta.oaUrl);
		const publisherUrl = this.buildPublisherPdfUrl(meta.doi);
		if (publisherUrl) candidates.push(publisherUrl);

		const unique = [...new Set(candidates)];
		if (unique.length === 0) { new Notice('该论文无开放获取 PDF 链接'); return null; }

		new Notice('正在下载 PDF...');
		for (const url of unique) {
			const pdf = await this.tryDownloadPdf(url, pdfPath);
			if (pdf) return pdf;
		}
		new Notice('无法自动下载 PDF。该论文可能需要订阅。');
		return null;
	}

	private async tryDownloadPdf(url: string, pdfPath: string): Promise<TFile | null> {
		try {
			const headers: Record<string, string> = {
				'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
				'Accept': 'application/pdf,*/*'
			};
			if (url.includes('journals.plos.org')) headers['Referer'] = 'https://journals.plos.org/';
			const validated = webUrl(url);
			if (!validated) return null;
			const resp = await withTimeout(requestUrl({ url: validated, headers }));
			if (resp.status < 200 || resp.status >= 300) return null;
			const buf = resp.arrayBuffer;
			if (!buf || buf.byteLength === 0) return null;
			if (!await validPdf(buf, resp.headers?.['content-type'] ?? resp.headers?.['Content-Type'])) return null;
			if (!(this.app.vault.getAbstractFileByPath(pdfPath.slice(0, pdfPath.lastIndexOf('/'))) instanceof TFolder)) return null;
			if (this.pathExists(pdfPath)) return null;
			const file = await this.app.vault.createBinary(pdfPath, buf);
			new Notice(`PDF 已下载: ${pdfPath} (${(buf.byteLength / 1024).toFixed(0)} KB)`);
			return file;
		} catch { return null; }
	}

	private confirmDialog(message: string): Promise<boolean> {
		return new Promise((resolve) => new ConfirmModal(this.app, message, resolve).open());
	}

	private async isValidLocalPdf(file: TFile): Promise<boolean> {
		if (file.extension.toLowerCase() !== 'pdf') return false;
		try { return await validPdf(await this.app.vault.readBinary(file)); }
		catch { return false; }
	}

	/** Linking is shared by automatic downloads and explicit manual association. */
	async linkLocalPdf(file: TFile, pdf: TFile, expectedDoi?: string): Promise<boolean> {
		if (!this.canWriteNote(file)) return false;
		if (!validRelativePath(pdf.path, this.app.vault.configDir) || !await this.isValidLocalPdf(pdf)) {
			new Notice('所选文件不是有效 PDF，未写入附件链接。'); return false;
		}
		try {
			await this.app.fileManager.processFrontMatter(file, (fm: Frontmatter) => {
				if (!this.canWriteNote(file)) throw new PropertyConflict('此笔记的路径或用途已变化。');
				assertProperties(fm, this.settings.propertyMapping);
				const dois = this.noteDois(fm);
				if (expectedDoi && (dois.length !== 1 || dois[0] !== expectedDoi)) throw new PropertyConflict('下载期间 DOI 已变化，未关联附件');
				const current = readProperty(fm, 'pdf', this.settings.propertyMapping);
				const link = pdfLinkPath(current);
				if (current && link !== pdf.path && (!link || this.app.metadataCache.getFirstLinkpathDest(link, file.path) !== pdf)) throw new PropertyConflict('已有 PDF 属性受到保护，请先检查并清除原关联后重试。');
				writeProperty(fm, 'pdf', `[[${pdf.path}]]`, this.settings.propertyMapping);
			});
			this.settings.managedAttachments[file.path] = pdf.path;
			await this.saveSettings();
			if (this.settings.pdfEmbed) {
				const embed = `![[${pdf.path}]]`;
				await this.app.vault.process(file, content => content.includes(embed) ? content : `${content.trimEnd()}\n\n${embed}\n`);
			}
			return true;
		} catch (error) { new Notice(error instanceof Error ? error.message : '附件关联失败，原文件已保留。'); return false; }
	}

	downloadCurrentPdf(file: TFile): Promise<void> {
		if (!this.canWriteNote(file)) return Promise.resolve();
		const pending = this.attachmentJobs.get(file.path);
		if (pending) return pending;
		const key = file.path;
		const job = this.downloadNotePdf(file).catch(() => { new Notice('PDF 下载失败，原笔记和附件已保留。'); }).finally(() => this.attachmentJobs.delete(key));
		this.attachmentJobs.set(key, job); return job;
	}

	private async downloadNotePdf(file: TFile) {
		const info = getFrontMatterInfo(await this.app.vault.read(file));
		const fm = record(info.exists ? parseYaml(info.frontmatter) : {});
		assertProperties(fm, this.settings.propertyMapping);
		const current = readProperty(fm, 'pdf', this.settings.propertyMapping);
		if (current) {
			const link = pdfLinkPath(current);
			const existing = link ? this.app.metadataCache.getFirstLinkpathDest(link, file.path) : null;
			new Notice(existing && await this.isValidLocalPdf(existing) ? '已关联有效 PDF，保留原附件。' : '已有 PDF 属性，请先检查原关联。'); return;
		}
		const dois = this.noteDois(fm);
		if (dois.length !== 1) { new Notice('缺少有效 DOI 或属性冲突，无法下载。'); return; }
		if (!validRelativePath(this.settings.pdfFolder, this.app.vault.configDir) || !(this.app.vault.getAbstractFileByPath(this.settings.pdfFolder) instanceof TFolder)) { new Notice('PDF 目录失效，请重新选择。'); return; }
		const meta = await this.fetchMetadata(dois[0]!, false);
		if (!meta) { new Notice('无法获取论文元数据，原笔记已保留。'); return; }
		const stem = filenameStem(this.settings.pdfFilenameTemplate, templateVariables(meta), this.settings.pdfFolder, '.pdf');
		let path = `${this.settings.pdfFolder}/${stem}.pdf`, suffix = 2;
		// Separate notes must never silently share another import's attachment merely because titles match.
		while (this.pathExists(path) || this.reservedPaths.has(path.toLowerCase())) path = `${this.settings.pdfFolder}/${stem} (${suffix++}).pdf`;
		this.reservedPaths.add(path.toLowerCase());
		try { const pdf = await this.downloadPDF(meta, path); if (pdf) await this.linkLocalPdf(file, pdf, meta.doi); }
		finally { this.reservedPaths.delete(path.toLowerCase()); }
	}

	async loadSettings() {
		const loaded = record(await this.loadData()) as Partial<PaperManagerSettings> & { easyScholarKey?: unknown };
		const legacyKey = typeof loaded.easyScholarKey === 'string' ? loaded.easyScholarKey.trim() : '';
		delete loaded.easyScholarKey;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
		this.settings.ai = aiSettings(loaded.ai);
		this.settings.aiCache = { ...record(loaded.aiCache) } as AiCache;
		this.settings.propertyMapping = { ...CHINESE_MAP, ...record(loaded.propertyMapping) };
		this.settings.managedAttachments = { ...record(loaded.managedAttachments) } as Record<string, string>;
		this.settings.sourceDoiMap = { ...record(loaded.sourceDoiMap) } as Record<string, string>;
		if (!['auto', 'ask', 'never'].includes(this.settings.pdfMode)) this.settings.pdfMode = 'auto';
		this.settings.pdfEmbed = this.settings.pdfEmbed === true;
		for (const key of ['notesFolder', 'pdfFolder', 'templatePath', 'filenameTemplate', 'pdfFilenameTemplate', 'easyScholarSecretId', 'unpaywallEmail'] as const) {
			if (typeof this.settings[key] !== 'string') this.settings[key] = DEFAULT_SETTINGS[key];
		}
		if (this.settings.unpaywallEmail === 'test@example.com') this.settings.unpaywallEmail = '';
		this.settings.searchAsYouType = loaded.searchAsYouType !== false;
		this.settings.searchSources = { ...DEFAULT_SOURCES };
		for (const id of SOURCE_IDS) {
			const value = record(loaded.searchSources)[id];
			if (typeof value === 'boolean') this.settings.searchSources[id] = value;
		}

		if (!this.settings.sourceDoiMap || typeof this.settings.sourceDoiMap !== 'object') {
			this.settings.sourceDoiMap = {};
		}
		this.settings.columnVisibility = Object.assign({}, DEFAULT_SETTINGS.columnVisibility, loaded.columnVisibility || {});
		this.settings.numericColors = Object.assign({}, DEFAULT_SETTINGS.numericColors, loaded.numericColors || {});
		this.settings.enumColors = Object.assign({}, DEFAULT_SETTINGS.enumColors, loaded.enumColors || {});
		this.settings.columnWidths = Object.assign({}, loaded.columnWidths || {});
		if (legacyKey) {
			// Never replace a different secret already shared by another plugin.
			let id = this.settings.easyScholarSecretId || 'easy-paper-easyscholar';
			const selected = this.app.secretStorage.getSecret(id);
			if (!selected || !this.settings.easyScholarSecretId) {
				let suffix = 1;
				while (this.app.secretStorage.getSecret(id) && this.app.secretStorage.getSecret(id) !== legacyKey) {
					id = `easy-paper-easyscholar-${suffix++}`;
				}
				this.app.secretStorage.setSecret(id, legacyKey);
				if (this.app.secretStorage.getSecret(id) !== legacyKey) throw new Error('无法迁移 EasyScholar 密钥，原配置仍保留在磁盘中。');
				this.settings.easyScholarSecretId = id;
			}
			await this.saveSettings();
		}
	}

	async saveSettings() {
		const snapshot = JSON.parse(JSON.stringify(this.settings)) as PaperManagerSettings;
		const next = this.settingsWrites.then(() => this.saveData(snapshot));
		this.settingsWrites = next.catch(() => undefined);
		await next;
	}
}

/* ============================================================
 * 树形视图
 * ============================================================ */

interface TreeNode {
	name: string;
	path: string;
	folders: Map<string, TreeNode>;
	files: ViewEntry[];
}

export class PaperTreeBasesView extends BasesView {
	readonly type = 'paper-tree-view';
	private containerEl: HTMLElement;
	private plugin: PaperManagerPlugin;
	private collapsedFolders = new Set<string>();
	private unregister: () => void;

	constructor(controller: QueryController, parentEl: HTMLElement, plugin: PaperManagerPlugin) {
		super(controller);
		this.plugin = plugin;
		this.containerEl = parentEl.createDiv('pm-tree-container');
		this.unregister = plugin.registerViewListener(() => this.render());
	}

	onDataUpdated(): void { this.render(); }

	private render() {
		this.containerEl.empty();
		const entries = this.data.data;
		if (!entries || entries.length === 0) {
			this.containerEl.createEl('p', { text: '没有找到论文笔记。', cls: 'pm-tree-empty' });
			return;
		}
		const rootPath = normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, '');
		const tree = this.buildTree(entries, rootPath);
		this.renderTreeNode(tree, this.containerEl, 0);
	}

	private buildTree(entries: ViewEntry[], rootPath: string): TreeNode {
		const root: TreeNode = { name: rootPath, path: rootPath, folders: new Map(), files: [] };
		for (const entry of entries) {
			const fullPath = entry.file.path;
			if (!fullPath.startsWith(rootPath + '/') || !this.plugin.isPaperFile(entry.file)) continue;
			const rel = fullPath.slice(rootPath.length + 1);
			const parts = rel.split('/');

			let current = root;
			for (let i = 0; i < parts.length - 1; i++) {
				const folderName = parts[i];
				if (!folderName) continue;
				if (!current.folders.has(folderName)) {
					current.folders.set(folderName, {
						name: folderName,
						path: current.path + '/' + folderName,
						folders: new Map(),
						files: []
					});
				}
				current = current.folders.get(folderName)!;
			}
			current.files.push(entry);
		}
		return root;
	}

	private countFiles(node: TreeNode): number {
		let count = node.files.length;
		for (const child of node.folders.values()) count += this.countFiles(child);
		return count;
	}

	private renderTreeNode(node: TreeNode, parentEl: HTMLElement, depth: number) {
		const sortedFolders = [...node.folders.values()].sort((a, b) =>
			a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
		);
		for (const folder of sortedFolders) this.renderFolder(folder, parentEl, depth);

		const sortedFiles = [...node.files].sort((a, b) => {
			const ya = Number(this.plugin.entryProperties(a).year) || 0;
			const yb = Number(this.plugin.entryProperties(b).year) || 0;
			return yb - ya;
		});
		for (const entry of sortedFiles) this.renderPaper(entry, parentEl, depth);
	}

	private renderFolder(folder: TreeNode, parentEl: HTMLElement, depth: number) {
		const isCollapsed = this.collapsedFolders.has(folder.path);
		const count = this.countFiles(folder);
		const wrapper = parentEl.createDiv({ cls: 'pm-tree-folder-wrapper' });
		const row = wrapper.createDiv({ cls: 'pm-tree-row pm-tree-folder-row' });

		row.createEl('span', { cls: 'pm-tree-arrow', text: isCollapsed ? '▶' : '▼' });
		const iconEl = row.createSpan({ cls: 'pm-tree-folder-icon' });
		safeSetIcon(iconEl, 'folder');
		row.createEl('span', { cls: 'pm-tree-folder-name', text: folder.name });
		row.createEl('span', { cls: 'pm-tree-folder-count', text: `${count}` });

		const childrenEl = wrapper.createDiv({ cls: 'pm-tree-children' });
		if (isCollapsed) childrenEl.addClass('pm-hidden');
		this.renderTreeNode(folder, childrenEl, depth + 1);

		row.onclick = () => {
			if (this.collapsedFolders.has(folder.path)) {
				this.collapsedFolders.delete(folder.path);
				childrenEl.removeClass('pm-hidden');
				row.querySelector('.pm-tree-arrow')!.textContent = '▼';
			} else {
				this.collapsedFolders.add(folder.path);
				childrenEl.addClass('pm-hidden');
				row.querySelector('.pm-tree-arrow')!.textContent = '▶';
			}
		};
	}

	private renderPaper(entry: ViewEntry, parentEl: HTMLElement, depth: number) {
		const fm = this.plugin.entryProperties(entry);
		const row = parentEl.createDiv({ cls: 'pm-tree-row pm-tree-paper-row' });
		row.createEl('span', { cls: 'pm-tree-arrow pm-tree-arrow-placeholder' });

		const iconEl = row.createSpan({ cls: 'pm-tree-paper-icon' });
		safeSetIcon(iconEl, 'file');

		row.createEl('span', { cls: 'pm-tree-paper-title', text: fm.title || entry.file.basename });

		const metaParts: string[] = [];
		if (fm.year) metaParts.push(String(fm.year));
		const venue = fm.venue_short || fm.journal;
		if (venue) metaParts.push(String(venue));
		if (fm.cited_by !== undefined && fm.cited_by !== null) metaParts.push(`被引 ${fm.cited_by}`);
		if (fm.impact_factor !== undefined && fm.impact_factor !== null) metaParts.push(`IF ${fm.impact_factor}`);
		if (fm.sci_quartile) metaParts.push(String(fm.sci_quartile));

		if (metaParts.length > 0) {
			const metaEl = row.createEl('span', { cls: 'pm-tree-paper-meta', text: metaParts.join(' · ') });
			const fullMeta: string[] = [];
			if (fm.year) fullMeta.push(`年份：${fm.year}`);
			if (fm.journal) fullMeta.push(`期刊：${fm.journal}`);
			if (fm.publisher) fullMeta.push(`出版商：${fm.publisher}`);
			if (fm.cited_by !== undefined) fullMeta.push(`引用：${fm.cited_by}`);
			if (fm.impact_factor !== undefined) fullMeta.push(`影响因子：${fm.impact_factor}`);
			if (fm.sci_quartile) fullMeta.push(`JCR：${fm.sci_quartile}`);
			if (fm.cas_quartile) fullMeta.push(`中科院：${fm.cas_quartile}`);
			metaEl.setAttr('title', fullMeta.join('\n'));
		}

		if (fm.pdf) {
			const pdfEl = row.createSpan({ cls: 'pm-tree-paper-pdf' });
			safeSetIcon(pdfEl, 'file-text');
			pdfEl.setAttr('title', '打开 PDF');
			pdfEl.onclick = (e) => {
				e.stopPropagation();
				const pdfPath = pdfLinkPath(fm.pdf) ?? '';
				void this.plugin.app.workspace.openLinkText(pdfPath, entry.file.path, false);
			};
		}

		row.onclick = () => { void this.plugin.app.workspace.getLeaf().openFile(entry.file); };
	}
}

/* ============================================================
 * 表格视图
 * ============================================================ */

export class PaperTableBasesView extends BasesView {
	readonly type = 'paper-manager-view';
	private containerEl: HTMLElement;
	private plugin: PaperManagerPlugin;
	private unregister: () => void;

	constructor(controller: QueryController, parentEl: HTMLElement, plugin: PaperManagerPlugin) {
		super(controller);
		this.plugin = plugin;
		this.containerEl = parentEl.createDiv('pm-explorer-container');
		this.unregister = plugin.registerViewListener(() => this.render());
	}

	onDataUpdated(): void { this.render(); }

	private getVisibleColumns() {
		return COLUMN_DEFS.filter(col => col.required || this.plugin.settings.columnVisibility[col.key] !== false);
	}

	private render() {
		this.containerEl.empty();
		const entries = this.data.data;
		if (!entries || entries.length === 0) {
			this.containerEl.createEl('p', { text: '没有找到论文笔记。', cls: 'pm-tree-empty' });
			return;
		}

		const rootPath = normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, '');
		const currentPath = this.plugin.currentExplorerPath;
		const fullCurrentPath = currentPath ? rootPath + '/' + currentPath : rootPath;

		const subFolders = new Map<string, number>();
		const directNotes: ViewEntry[] = [];

		for (const entry of entries) {
			const filePath = entry.file.path;
			if (!filePath.startsWith(fullCurrentPath + '/') || !this.plugin.isPaperFile(entry.file)) continue;
			const rel = filePath.slice(fullCurrentPath.length + 1);

			if (rel.includes('/')) {
				const folderName = rel.slice(0, rel.indexOf('/'));
				subFolders.set(folderName, (subFolders.get(folderName) || 0) + 1);
			} else {
				directNotes.push(entry);
			}
		}

		if (subFolders.size === 0 && directNotes.length === 0) {
			this.containerEl.createEl('p', { text: '此文件夹下没有论文。', cls: 'pm-tree-empty' });
			return;
		}

		const visibleCols = this.getVisibleColumns();
		const table = this.containerEl.createEl('table', { cls: 'pm-table pm-explorer-table pm-resizable-table' });

		const colgroup = table.createEl('colgroup');
		for (const col of visibleCols) {
			const colEl = colgroup.createEl('col');
			if (col.key === 'name') continue;
			const width = this.plugin.settings.columnWidths[col.key] ?? DEFAULT_COLUMN_WIDTHS[col.key];
			if (width) colEl.setCssStyles({ width: `${width}px` });
		}

		const thead = table.createEl('thead');
		const headRow = thead.createEl('tr');
		visibleCols.forEach((col, idx) => {
			const th = headRow.createEl('th');

			if (col.key === 'name') {
				th.addClass('pm-name-header');

				if (currentPath !== '') {
					const backBtn = th.createEl('button', { cls: 'pm-back-btn' });
					backBtn.setAttr('aria-label', '返回上级目录');
					safeSetIcon(backBtn, 'arrow-left');
					backBtn.onclick = (e) => {
						e.preventDefault();
						e.stopPropagation();
						const cur = this.plugin.currentExplorerPath;
						const i = cur.lastIndexOf('/');
						const parent = i > 0 ? cur.substring(0, i) : '';
						this.plugin.setExplorerPath(parent);
					};
				}

				th.createEl('span', { text: col.label });
			} else {
				th.setText(col.label);
			}

			if (idx < visibleCols.length - 1) {
				const handle = th.createEl('div', { cls: 'pm-col-resizer' });
				handle.setAttr('aria-label', `拖动调整「${col.label}」列宽`);
				this.attachResizeHandler(handle, col.key, table, colgroup);
			}
		});

		const tbody = table.createEl('tbody');

		const sortedFolders = [...subFolders.entries()].sort((a, b) =>
			a[0].localeCompare(b[0], 'zh-Hans-CN', { numeric: true })
		);
		for (const [folderName, count] of sortedFolders) {
			this.renderFolderRow(tbody, folderName, count, visibleCols.length);
		}

		const sortedNotes = this.sortEntries(directNotes);
		for (const entry of sortedNotes) {
			this.renderNoteRow(tbody, entry, visibleCols);
		}
	}

	private attachResizeHandler(
		handle: HTMLElement,
		colKey: string,
		table: HTMLTableElement,
		colgroup: HTMLTableColElement
	) {
		let startX = 0;
		let startWidth = 0;

		const getColIndex = () => this.getVisibleColumns().findIndex(c => c.key === colKey);

		const onMove = (e: MouseEvent) => {
			const idx = getColIndex();
			if (idx < 0) return;
			const delta = e.clientX - startX;
			const newWidth = Math.max(40, startWidth + delta);
			const colEl = colgroup.children[idx] as HTMLElement;
			if (colEl) colEl.setCssStyles({ width: `${newWidth}px` });
		};

		const onUp = () => {
			document.removeEventListener('mousemove', onMove);
			document.removeEventListener('mouseup', onUp);
			document.body.removeClass('pm-resizing');

			const idx = getColIndex();
			if (idx < 0) return;
			const ths = table.querySelectorAll('thead th');
			const th = ths[idx] as HTMLElement;
			if (th) {
				const w = Math.round(th.getBoundingClientRect().width);
				this.plugin.settings.columnWidths[colKey] = w;
				void this.plugin.saveSettings().catch(() => { new Notice('列宽设置保存失败'); });
			}
		};

		handle.addEventListener('mousedown', (e) => {
			e.preventDefault();
			e.stopPropagation();
			const idx = getColIndex();
			if (idx < 0) return;
			const ths = table.querySelectorAll('thead th');
			const th = ths[idx] as HTMLElement;
			if (!th) return;

			startX = e.clientX;
			startWidth = th.getBoundingClientRect().width;

			const colEl = colgroup.children[idx] as HTMLElement;
			if (colEl) colEl.setCssStyles({ width: `${startWidth}px` });

			document.addEventListener('mousemove', onMove);
			document.addEventListener('mouseup', onUp);
			document.body.addClass('pm-resizing');
		});
	}

	private sortEntries(entries: ViewEntry[]): ViewEntry[] {
		const sortBy = this.plugin.settings.sortBy || 'ctime';
		const order = this.plugin.settings.sortOrder || 'desc';
		const mult = order === 'asc' ? 1 : -1;

		return [...entries].sort((a, b) => {
			let va: unknown, vb: unknown;

			if (sortBy === 'ctime') { va = a.file.stat.ctime; vb = b.file.stat.ctime; }
			else if (sortBy === 'mtime') { va = a.file.stat.mtime; vb = b.file.stat.mtime; }
			else if (sortBy === 'name') { va = a.file.basename; vb = b.file.basename; }
			else { va = this.plugin.entryProperties(a)[sortBy as keyof ViewProperties]; vb = this.plugin.entryProperties(b)[sortBy as keyof ViewProperties]; }

			if (va == null && vb == null) return 0;
			if (va == null) return 1 * mult;
			if (vb == null) return -1 * mult;

			const na = Number(va), nb = Number(vb);
			if (!isNaN(na) && !isNaN(nb)) return (na - nb) * mult;
			return (typeof va === 'string' ? va : '').localeCompare(typeof vb === 'string' ? vb : '', 'zh-Hans-CN') * mult;
		});
	}

	private renderFolderRow(tbody: HTMLElement, folderName: string, count: number, colCount: number) {
		const row = tbody.createEl('tr', { cls: 'pm-explorer-folder-row' });
		const nameCell = row.createEl('td');
		const nameWrap = nameCell.createDiv({ cls: 'pm-explorer-name-cell' });

		const iconWrap = nameWrap.createSpan({ cls: 'pm-explorer-folder-icon' });
		safeSetIcon(iconWrap, 'folder');

		const nameEl = nameWrap.createEl('a', { text: folderName, cls: 'pm-explorer-folder-name' });
		const navigate = (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			const cur = this.plugin.currentExplorerPath;
			this.plugin.setExplorerPath(cur ? cur + '/' + folderName : folderName);
		};
		nameEl.onclick = navigate;
		row.onclick = navigate;

		if (colCount > 1) {
			const countCell = row.createEl('td', { cls: 'pm-explorer-count-cell' });
			countCell.setAttr('colspan', String(colCount - 1));
			countCell.createSpan({ text: `${count} 篇论文`, cls: 'pm-explorer-folder-count' });
		}
	}

	private renderNoteRow(tbody: HTMLElement, entry: ViewEntry, visibleCols: typeof COLUMN_DEFS) {
		const fm = this.plugin.entryProperties(entry);
		const row = tbody.createEl('tr', { cls: 'pm-explorer-note-row' });

		for (const col of visibleCols) {
			const cell = row.createEl('td');
			this.renderCell(cell, col.key, entry, fm);
		}
	}

	private renderCell(cell: HTMLElement, key: string, entry: ViewEntry, fm: ViewProperties) {
		switch (key) {
			case 'name': {
				const nameWrap = cell.createDiv({ cls: 'pm-explorer-name-cell' });
				const iconWrap = nameWrap.createSpan({ cls: 'pm-explorer-paper-icon' });
				safeSetIcon(iconWrap, 'file');
				const titleEl = nameWrap.createEl('a', {
					text: fm.title || entry.file.basename,
					cls: 'pm-explorer-note-title'
				});
				titleEl.onclick = (e) => {
					e.preventDefault();
					void this.plugin.app.workspace.getLeaf().openFile(entry.file);
				};
				return;
			}
			case 'authors': {
				const authors = fm.authors;
				const s = Array.isArray(authors)
					? (authors.length > 1 ? authors[0] + ' 等' : authors[0])
					: (authors || '—');
				cell.textContent = s || '—';
				return;
			}
			case 'year': {
				cell.textContent = fm.year?.toString() || '—';
				return;
			}
			case 'venue': {
				cell.createEl('span', {
					text: fm.venue_short || fm.journal || '—',
					title: fm.journal || ''
				});
				return;
			}
			case 'type': {
				this.renderType(cell, fm.type);
				return;
			}
			case 'doi': {
				if (fm.doi) {
					const a = cell.createEl('a', { text: fm.doi, href: `https://doi.org/${fm.doi}` });
					a.setAttr('target', '_blank');
				} else cell.textContent = '—';
				return;
			}
			case 'cited_by': {
				this.renderNumericColored(cell, fm.cited_by, 'cited_by');
				return;
			}
			case 'impact_factor': {
				this.renderNumericColored(cell, fm.impact_factor, 'impact_factor');
				return;
			}
			case 'sci_quartile': {
				this.renderEnumColored(cell, fm.sci_quartile, 'sci_quartile');
				return;
			}
			case 'cas_quartile': {
				this.renderCasQuartile(cell, fm.cas_quartile);
				return;
			}
			case 'pdf': {
				if (fm.pdf) {
					const pdfLink = cell.createEl('a', { text: '📄', href: '#' });
					pdfLink.onclick = (e) => {
						e.preventDefault();
						const pdfPath = pdfLinkPath(fm.pdf) ?? '';
						void this.plugin.app.workspace.openLinkText(pdfPath, entry.file.path, false);
					};
				} else cell.textContent = '—';
				return;
			}
		}
	}

	private renderType(cell: HTMLElement, type: string | null | undefined) {
		if (!type) { cell.textContent = '—'; return; }
		const iconMap: Record<string, string> = {
			'article': '🔵', 'proceedings-article': '🟣', 'conference': '🟣',
			'preprint': '🟠', 'book': '📕', 'review': '🟢'
		};
		const icon = iconMap[type.toLowerCase()] || '⚪';
		cell.createEl('span', { text: `${type} ${icon}` });
	}

	private renderNumericColored(cell: HTMLElement, value: unknown, key: string) {
		if (value === null || value === undefined || isNaN(Number(value))) {
			cell.textContent = '—';
			return;
		}
		const num = Number(value);
		const rules = this.plugin.settings.numericColors[key] || [];
		const sorted = [...rules].sort((a, b) => b.threshold - a.threshold);

		for (const rule of sorted) {
			if (num >= rule.threshold && rule.color) {
				const span = cell.createEl('span', { text: `${num}` });
				span.setCssStyles({ color: rule.color, fontWeight: '600' });
				return;
			}
		}
		cell.textContent = `${num}`;
	}

	private renderEnumColored(cell: HTMLElement, value: unknown, key: string) {
		if (value === null || value === undefined || value === '') {
			cell.textContent = '—';
			return;
		}
		const v = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
		const rules = this.plugin.settings.enumColors[key] || [];
		const found = rules.find(r => r.value === v);
		if (found && found.color) {
			const span = cell.createEl('span', { text: v });
			span.setCssStyles({ color: found.color, fontWeight: '600' });
		} else {
			cell.textContent = v;
		}
	}

	private renderCasQuartile(cell: HTMLElement, value: unknown) {
		if (value === null || value === undefined || value === '') {
			cell.textContent = '—';
			return;
		}
		const v = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
		const match = v.match(/^(.*?)([1-4]区)\s*$/);
		let subject = '';
		let zone = v;
		if (match?.[2]) {
			subject = match[1]?.trim() ?? '';
			zone = match[2];
		}

		const rules = this.plugin.settings.enumColors['cas_quartile'] || [];
		const found = rules.find(r => r.value === zone);
		const color = found?.color || '';

		const wrap = cell.createDiv({ cls: 'pm-cas-cell' });
		if (subject) wrap.createDiv({ cls: 'pm-cas-subject', text: subject });
		const zoneEl = wrap.createDiv({ cls: 'pm-cas-zone', text: zone });
		if (color) {
			zoneEl.setCssStyles({ color: color, fontWeight: '600' });
		}
	}
}

/* ============================================================
 * 文件夹输入建议
 * ============================================================ */

class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(app: App, inputEl: HTMLInputElement) { super(app, inputEl); }

	getSuggestions(query: string): TFolder[] {
		const folders: TFolder[] = [];
		const walk = (folder: TFolder) => {
			folders.push(folder);
			for (const child of folder.children) if (child instanceof TFolder) walk(child);
		};
		walk(this.app.vault.getRoot());
		const lower = query.toLowerCase().trim();
		return folders.filter(f => f.path.toLowerCase().includes(lower))
			.sort((a, b) => a.path.localeCompare(b.path)).slice(0, 30);
	}

	renderSuggestion(folder: TFolder, el: HTMLElement): void { el.setText(folder.path || '/'); }
	selectSuggestion(folder: TFolder): void { this.setValue(folder.path); this.close(); }
}

/* ============================================================
 * 弹窗
 * ============================================================ */

class DOIInputModal extends Modal {
	private submitting = false;
	private plugin: PaperManagerPlugin;
	private defaultFolderOverride?: string;

	constructor(app: App, plugin: PaperManagerPlugin, defaultFolder?: string) {
		super(app);
		this.plugin = plugin;
		this.defaultFolderOverride = defaultFolder;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl('h2', { text: '从 DOI 创建论文笔记' });

		const doiLabel = contentEl.createEl('label', { text: 'DOI' });
		doiLabel.setCssStyles({
			display: 'block',
			marginBottom: '4px',
			fontWeight: '600',
		});
		const doiInput = contentEl.createEl('input', { type: 'text', placeholder: '例如: 10.1038/nature12373 或 10.48550/arXiv.1706.03762' });
		doiInput.setCssStyles({ width: '100%', marginBottom: '1em' });

		const pathLabel = contentEl.createEl('label', { text: '存放位置' });
		pathLabel.setCssStyles({
			display: 'block',
			marginBottom: '4px',
			fontWeight: '600',
		});
		const defaultPath = this.defaultFolderOverride || this.plugin.getDefaultFolder();
		const pathInput = contentEl.createEl('input', { type: 'text', value: defaultPath });
		pathInput.setCssStyles({ width: '100%', marginBottom: '4px' });
		new FolderSuggest(this.app, pathInput);

		const hint = contentEl.createEl('div');
		hint.setCssStyles({
			fontSize: '11px',
			color: 'var(--text-muted)',
			marginBottom: '1em',
		});
		hint.setText(`论文根目录：${this.plugin.settings.notesFolder}`);

		const btnRow = contentEl.createDiv();
		btnRow.setCssStyles({
			display: 'flex',
			justifyContent: 'flex-end',
			gap: '8px',
		});

		const cancelBtn = btnRow.createEl('button', { text: '取消' });
		cancelBtn.onclick = () => this.close();

		const submitBtn = btnRow.createEl('button', { text: '创建笔记' });
		submitBtn.addClass('mod-cta');
		submitBtn.onclick = () => this.submit(doiInput, pathInput);

		const enterSubmit = (e: KeyboardEvent) => {
			if (e.key === 'Enter') { e.preventDefault(); submitBtn.click(); }
		};
		doiInput.addEventListener('keydown', enterSubmit);
		pathInput.addEventListener('keydown', enterSubmit);
		doiInput.focus();
	}

	private submit(doiInput: HTMLInputElement, pathInput: HTMLInputElement) {
		if (this.submitting) return;
		const doi = normalizeDoi(doiInput.value);
		const path = pathInput.value.trim();
		if (!doi) { new Notice('请输入有效的 DOI 或 DOI 链接。'); return; }

		const validation = this.plugin.validateTargetFolder(path);
		if (!validation.valid || !validation.normalized) {
			new Notice(validation.error || '存放位置无效');
			return;
		}

		const folder = validation.normalized;
		const rootPath = normalizePath(this.plugin.settings.notesFolder).replace(/\/+$/, '');
		const inRoot = folder === rootPath || folder.startsWith(rootPath + '/');

		if (!inRoot) {
			this.submitting = true;
			new ConfirmModal(
				this.app,
				`选择的路径「${folder}」不在论文根目录「${rootPath}」下。\n\n笔记创建后不会出现在论文视图中。是否继续？`,
				(ok) => {
					if (ok) { this.close(); void this.plugin.createPaperNote(doi, folder); }
					else this.submitting = false;
				}
			).open();
			return;
		}

		this.submitting = true;
		this.close();
		void this.plugin.createPaperNote(doi, folder);
	}

	onClose() { this.contentEl.empty(); }
}

class ProgressModal extends Modal {
	private total: number;
	private statusEl!: HTMLElement;
	private closeBtn!: HTMLButtonElement;

	constructor(app: App, total: number) { super(app); this.total = total; }

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl('h2', { text: '批量刷新论文元数据' });
		this.statusEl = contentEl.createEl('p');
		this.statusEl.setCssStyles({
			whiteSpace: 'pre-wrap',
			fontFamily: 'var(--font-monospace)',
			fontSize: '13px',
		});
		this.statusEl.setText(`准备中...（共 ${this.total} 篇）`);

		const btnRow = contentEl.createDiv();
		btnRow.setCssStyles({
			display: 'flex',
			gap: '8px',
			justifyContent: 'flex-end',
			marginTop: '1em',
		});
		this.closeBtn = btnRow.createEl('button', { text: '关闭' });
		this.closeBtn.disabled = true;
		this.closeBtn.onclick = () => this.close();
	}

	updateProgress(current: number, filename: string, updated: number, skipped: number, failed: number) {
		this.statusEl.setText(
			`进度：${current} / ${this.total}\n更新：${updated}  跳过：${skipped}  失败：${failed}\n当前：${filename}`
		);
	}

	complete(updated: number, skipped: number, failed: number) {
		this.statusEl.setText(`✅ 完成！共 ${this.total} 篇\n更新：${updated}  跳过：${skipped}  失败：${failed}`);
		this.closeBtn.disabled = false;
	}

	onClose() { this.contentEl.empty(); }
}

class ConfirmModal extends Modal {
	private message: string;
	private callback: (result: boolean) => void;
	private settled = false;

	constructor(app: App, message: string, callback: (result: boolean) => void) {
		super(app);
		this.message = message;
		this.callback = callback;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.createEl('h2', { text: '确认操作' });
		const p = contentEl.createEl('p');
		p.setText(this.message);
		p.setCssStyles({ whiteSpace: 'pre-wrap' });

		const btnRow = contentEl.createDiv();
		btnRow.setCssStyles({
			display: 'flex',
			gap: '8px',
			justifyContent: 'flex-end',
			marginTop: '1em',
		});

		const cancelBtn = btnRow.createEl('button', { text: '取消' });
		cancelBtn.onclick = () => this.finish(false);

		const okBtn = btnRow.createEl('button', { text: '确定' });
		okBtn.addClass('mod-cta');
		okBtn.onclick = () => this.finish(true);
	}

	private finish(result: boolean) { if (this.settled) return; this.settled = true; this.callback(result); this.close(); }
	onClose() { if (!this.settled) { this.settled = true; this.callback(false); } this.contentEl.empty(); }
}

/* ============================================================
 * 设置面板
 * ============================================================ */

class PaperManagerSettingTab extends PluginSettingTab {
	plugin: PaperManagerPlugin;
	private disposeAiSettings?: () => void;
	hide(): void { this.disposeAiSettings?.(); this.disposeAiSettings = undefined; }
	constructor(app: App, plugin: PaperManagerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		this.hide();
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName('开始使用').setHeading();
		new Setting(containerEl).setName('初始化默认目录')
			.setDesc('创建论文与 PDF 目录。已有目录可以在下方直接选择。完成后从命令面板检索或导入。')
			.addButton(button => button.setButtonText('创建默认目录').onClick(async () => {
				button.setDisabled(true);
				try { await this.plugin.createDefaultFolders(); } finally { button.setDisabled(false); }
			}));
		new Setting(containerEl).setName('论文检索').setHeading();
		new Setting(containerEl).setName('输入时自动检索')
			.setDesc('仅向已启用的公开数据源发送检索词，不发送笔记内容。')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.searchAsYouType).onChange(async value => {
				this.plugin.settings.searchAsYouType = value;
				await this.plugin.saveSettings();
			}));
		for (const id of SOURCE_IDS) {
			new Setting(containerEl).setName(SOURCE_LABELS[id])
				.addToggle(toggle => toggle.setValue(this.plugin.settings.searchSources[id]).onChange(async value => {
					this.plugin.settings.searchSources[id] = value;
					await this.plugin.saveSettings();
				}));
		}
		renderStage2Settings(containerEl, this.plugin, () => this.display());
		this.disposeAiSettings = renderAiSettings(containerEl, this.plugin);

		new Setting(containerEl).setName('论文标识').setHeading();

		new Setting(containerEl)
			.setName('论文标识符（标签）')
			.setDesc('创建笔记时自动添加的标签。')
			.addText(text => text
				.setPlaceholder('paper').setValue(this.plugin.settings.paperTag)
				.onChange(async (v) => {
					this.plugin.settings.paperTag = v;
					await this.plugin.saveSettings();
					this.plugin.notifyViews();
				}));

		new Setting(containerEl)
			.setName('应用到现有笔记')
			.setDesc(`为论文根目录下的所有 Markdown 文件添加 ${this.plugin.settings.paperTag} 标签。`)
			.addButton(btn => btn.setButtonText('执行').onClick(async () => {
				await this.plugin.addPaperTagToAll();
			}));

		new Setting(containerEl).setName('表格视图 - 列显示').setHeading();
		new Setting(containerEl)
			.setName('说明')
			.setDesc('选择表格视图中要显示的列。"名称"列必须保留。');

		for (const col of COLUMN_DEFS) {
			new Setting(containerEl)
				.setName(col.label)
				.addToggle(toggle => toggle
					.setValue(this.plugin.settings.columnVisibility[col.key] !== false)
					.setDisabled(!!col.required)
					.onChange(async (value) => {
						this.plugin.settings.columnVisibility[col.key] = value;
						await this.plugin.saveSettings();
						this.plugin.notifyViews();
					}));
		}

		new Setting(containerEl).setName('表格视图 - 排序').setHeading();

		new Setting(containerEl)
			.setName('排序字段')
			.setDesc('默认按创建时间逆序排列。')
			.addDropdown(drop => {
				for (const opt of SORT_OPTIONS) drop.addOption(opt.key, opt.label);
				drop.setValue(this.plugin.settings.sortBy)
					.onChange(async (v) => {
						this.plugin.settings.sortBy = v;
						await this.plugin.saveSettings();
						this.plugin.notifyViews();
					});
			});

		new Setting(containerEl)
			.setName('排序方向')
			.addDropdown(drop => {
				drop.addOption('desc', '降序（大到小 / 新到旧）');
				drop.addOption('asc', '升序（小到大 / 旧到新）');
				drop.setValue(this.plugin.settings.sortOrder)
					.onChange(async (v) => {
						this.plugin.settings.sortOrder = v as 'asc' | 'desc';
						await this.plugin.saveSettings();
						this.plugin.notifyViews();
					});
			});

		new Setting(containerEl).setName('表格视图 - 颜色自定义').setHeading();
		new Setting(containerEl)
			.setName('说明')
			.setDesc('颜色仅作用于表格视图。颜色支持任何 CSS 颜色值（如 #ef4444 / red / #22c55e）。留空则使用默认字体颜色。规则按阈值从高到低匹配，第一个满足的生效。中科院分区只对 "X区" 部分着色。');

		this.renderNumericColorSection(containerEl, 'cited_by', '引用数颜色');
		this.renderNumericColorSection(containerEl, 'impact_factor', '影响因子颜色');
		this.renderEnumColorSection(containerEl, 'sci_quartile', 'JCR 分区颜色');
		this.renderEnumColorSection(containerEl, 'cas_quartile', '中科院分区颜色');

		new Setting(containerEl).setName('期刊指标接口与开放获取').setHeading();

		new Setting(containerEl)
			.setName('Unpaywall 邮箱')
			.setDesc('Unpaywall API 需要一个邮箱标识，任意合法邮箱即可。')
			.addText(text => text
				.setPlaceholder('name@example.org')
				.setValue(this.plugin.settings.unpaywallEmail)
				.onChange(async (v) => {
					this.plugin.settings.unpaywallEmail = v;
					await this.plugin.saveSettings();
				}));

		const secret = new Setting(containerEl).setName('EasyScholar 密钥')
			.setDesc('在 Obsidian 密钥库中添加或选择密钥。启用后，导入和指标刷新会向 EasyScholar 发送期刊名与密钥。');
		new SecretComponent(this.app, secret.controlEl).setValue(this.plugin.settings.easyScholarSecretId).onChange((id: string) => {
			this.plugin.settings.easyScholarSecretId = id;
			void this.plugin.saveSettings();
		});
		secret.addButton(button => button.setButtonText('断开').onClick(async () => {
			this.plugin.settings.easyScholarSecretId = '';
			await this.plugin.saveSettings();
			this.display();
		}));

		new Setting(containerEl).setName('高级工具').setHeading();

		new Setting(containerEl)
			.setName('批量添加文献标签')
			.setDesc('仅处理论文目录内的笔记，确认范围和数量后执行。')
			.addButton(btn => btn.setButtonText('添加标签').setCta().onClick(async () => {
				await this.plugin.addPaperTagToAll();
			}));

		new Setting(containerEl).setName('内部数据').setHeading();

		const sourceCount = Object.keys(this.plugin.settings.sourceDoiMap || {}).length;
		new Setting(containerEl)
			.setName('已记录笔记数')
			.setDesc(`已记录 ${sourceCount} 篇笔记的元数据来源 DOI。`);

		new Setting(containerEl)
			.setName('清空元数据来源记录')
			.setDesc('清空后，下次批量刷新会重新为所有笔记建立记录（不会删除笔记本身）。')
			.addButton(btn => btn.setButtonText('清空').setWarning().onClick(async () => {
				const confirmed = await new Promise<boolean>((resolve) => {
					new ConfirmModal(this.app,
						`确定清空 ${sourceCount} 条元数据来源记录吗？`,
						resolve).open();
				});
				if (!confirmed) return;
				this.plugin.settings.sourceDoiMap = {};
				await this.plugin.saveSettings();
				this.display();
				new Notice('已清空来源记录');
			}));
	}

	private renderNumericColorSection(containerEl: HTMLElement, key: string, label: string) {
		const section = containerEl.createDiv({ cls: 'pm-color-section' });
		new Setting(section).setName(label).setHeading();

		const rules = this.plugin.settings.numericColors[key] || [];

		rules.forEach((rule, i) => {
			this.renderNumericRuleRow(section, key, i, rule);
		});

		const addBtn = section.createEl('button', { text: '+ 新增规则', cls: 'pm-rule-add' });
		addBtn.onclick = async () => {
			rules.push({ threshold: 0, color: '#ef4444' });
			this.plugin.settings.numericColors[key] = rules;
			await this.plugin.saveSettings();
			this.display();
			this.plugin.notifyViews();
		};

		if (rules.length === 0) {
			section.createEl('div', { text: '无规则（使用默认字体色）', cls: 'pm-rule-empty' });
		}
	}

	private renderNumericRuleRow(parentEl: HTMLElement, key: string, index: number, rule: NumericColorRule) {
		const row = parentEl.createDiv({ cls: 'pm-rule-row' });

		row.createEl('span', { text: '数值 ≥', cls: 'pm-rule-label' });

		const thresholdInput = row.createEl('input', {
			type: 'number', value: String(rule.threshold), cls: 'pm-rule-input'
		});
		thresholdInput.onchange = async () => {
			const n = Number(thresholdInput.value);
			if (!isNaN(n)) {
				rule.threshold = n;
				await this.plugin.saveSettings();
				this.plugin.notifyViews();
			}
		};

		row.createEl('span', { text: '时颜色', cls: 'pm-rule-label' });

		const colorInput = row.createEl('input', {
			type: 'text', value: rule.color, cls: 'pm-rule-input pm-rule-color-input'
		});
		colorInput.placeholder = '#ef4444 或留空';

		const preview = row.createSpan({ cls: 'pm-rule-preview' });
		preview.setCssStyles({
			background: rule.color || 'transparent',
			border: rule.color ? 'none' : '1px dashed var(--text-faint)',
		});

		colorInput.oninput = () => {
			rule.color = colorInput.value.trim();
			preview.setCssStyles({
				background: rule.color || 'transparent',
				border: rule.color ? 'none' : '1px dashed var(--text-faint)',
			});
		};
		colorInput.onchange = async () => {
			await this.plugin.saveSettings();
			this.plugin.notifyViews();
		};

		const delBtn = row.createEl('button', { text: '×', cls: 'pm-rule-del' });
		delBtn.title = '删除此规则';
		delBtn.onclick = async () => {
			const rules = this.plugin.settings.numericColors[key] || [];
			rules.splice(index, 1);
			this.plugin.settings.numericColors[key] = rules;
			await this.plugin.saveSettings();
			this.display();
			this.plugin.notifyViews();
		};
	}

	private renderEnumColorSection(containerEl: HTMLElement, key: string, label: string) {
		const section = containerEl.createDiv({ cls: 'pm-color-section' });
		new Setting(section).setName(label).setHeading();

		const rules = this.plugin.settings.enumColors[key] || [];

		rules.forEach((rule, i) => {
			this.renderEnumRuleRow(section, key, i, rule);
		});

		const addBtn = section.createEl('button', { text: '+ 新增映射', cls: 'pm-rule-add' });
		addBtn.onclick = async () => {
			rules.push({ value: '', color: '#ef4444' });
			this.plugin.settings.enumColors[key] = rules;
			await this.plugin.saveSettings();
			this.display();
			this.plugin.notifyViews();
		};
	}

	private renderEnumRuleRow(parentEl: HTMLElement, key: string, index: number, rule: EnumColorRule) {
		const row = parentEl.createDiv({ cls: 'pm-rule-row' });

		row.createEl('span', { text: '值', cls: 'pm-rule-label' });

		const valueInput = row.createEl('input', {
			type: 'text', value: rule.value, cls: 'pm-rule-input'
		});
		valueInput.placeholder = '如 Q1 / 1区';
		valueInput.onchange = async () => {
			rule.value = valueInput.value.trim();
			await this.plugin.saveSettings();
			this.plugin.notifyViews();
		};

		row.createEl('span', { text: '颜色', cls: 'pm-rule-label' });

		const colorInput = row.createEl('input', {
			type: 'text', value: rule.color, cls: 'pm-rule-input pm-rule-color-input'
		});
		colorInput.placeholder = '#ef4444 或留空';

		const preview = row.createSpan({ cls: 'pm-rule-preview' });
		preview.setCssStyles({
			background: rule.color || 'transparent',
			border: rule.color ? 'none' : '1px dashed var(--text-faint)',
		});

		colorInput.oninput = () => {
			rule.color = colorInput.value.trim();
			preview.setCssStyles({
				background: rule.color || 'transparent',
				border: rule.color ? 'none' : '1px dashed var(--text-faint)',
			});
		};
		colorInput.onchange = async () => {
			await this.plugin.saveSettings();
			this.plugin.notifyViews();
		};

		const delBtn = row.createEl('button', { text: '×', cls: 'pm-rule-del' });
		delBtn.title = '删除此映射';
		delBtn.onclick = async () => {
			const rules = this.plugin.settings.enumColors[key] || [];
			rules.splice(index, 1);
			this.plugin.settings.enumColors[key] = rules;
			await this.plugin.saveSettings();
			this.display();
			this.plugin.notifyViews();
		};
	}
}
