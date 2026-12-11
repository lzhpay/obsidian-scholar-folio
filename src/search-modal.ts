// Interaction and compact row layout adapted from Paper Finder (see src/paper-finder/LICENSE).
import { App, Modal, Notice, Setting, TFile } from 'obsidian';
import { searchCandidates } from './finder-search';
import { parseInput } from './paper-finder/detect';
import { SOURCE_LABELS, type Paper, type SourceId } from './paper-finder/types';
import { authorsShort, truncate } from './paper-finder/util';

interface Options {
	sources: Record<SourceId, boolean>;
	live: boolean;
	findExisting: (papers: Paper[], signal: AbortSignal) => Promise<Map<string, TFile>>;
	importDoi: (doi: string, paper?: Paper) => Promise<void>;
}

export class PaperSearchModal extends Modal {
	private controller?: AbortController;
	private timer?: ReturnType<typeof setTimeout>;
	private closed = false;
	private submitted = false;

	constructor(app: App, private options: Options) { super(app); }

	onOpen() {
		this.setTitle('检索论文');
		this.modalEl.addClass('eps1-finder');
		const query = this.contentEl.createEl('input', { type: 'text', cls: 'eps1-query', attr: {
			placeholder: '标题、关键词、DOI、arXiv ID 或论文链接', 'aria-label': '检索论文', spellcheck: 'false',
		} });
		const tools = new Setting(this.contentEl).setName('检索方式');
		tools.settingEl.addClass('eps1-finder-tools');
		const status = this.contentEl.createDiv({ cls: 'eps1-status', attr: { role: 'status' } });
		const list = this.contentEl.createDiv('eps1-results');
		const actions = new Setting(this.contentEl);
		actions.settingEl.addClass('eps1-finder-actions');
		const accept = actions.controlEl.createEl('button', { text: '导入选中论文', cls: 'mod-cta' });
		accept.disabled = true;
		actions.addButton(button => button.setButtonText('取消').onClick(() => this.close()));
		let mode: 'title' | 'keywords' = 'title';
		let papers: Paper[] = [], rows: HTMLButtonElement[] = [];
		let existing = new Map<string, TFile>();
		let selected = 0;
		let shown = '', running = '';

		const clear = () => {
			this.cancelPending();
			papers = []; rows = []; selected = 0; shown = ''; running = '';
			accept.disabled = true;
			accept.setText('导入选中论文');
			list.empty(); status.setText('');
		};
		const select = (i: number, scroll: boolean) => {
			rows[selected]?.setAttribute('aria-pressed', 'false');
			selected = i;
			rows[i]?.setAttribute('aria-pressed', 'true');
			if (scroll) rows[i]?.scrollIntoView({ block: 'nearest' });
			const doi = papers[i]?.doi;
			accept.disabled = !doi;
			accept.setText(doi && existing.has(doi) ? '打开笔记' : '导入选中论文');
		};
		const choose = async () => {
			const doi = papers[selected]?.doi;
			if (!doi || this.closed || this.submitted || shown !== query.value.trim()) return;
			const file = existing.get(doi);
			if (file && this.app.vault.getAbstractFileByPath(file.path) !== file) {
				clear(); status.setText('笔记已移动或删除，请重新检索。'); return;
			}
			this.submitted = true;
			this.close();
			try {
				if (file) await this.app.workspace.getLeaf().openFile(file);
				else await this.options.importDoi(doi, papers[selected]);
			} catch { new Notice('无法打开或导入论文。'); }
		};
		const run = async () => {
			const value = query.value.trim();
			if (this.closed || !value || running === value) return;
			clear();
			const controller = this.controller = new AbortController();
			const { signal } = controller;
			running = value;
			status.setText('正在检索…');
			try {
				const result = await searchCandidates(value, mode, this.options.sources, signal);
				if (signal.aborted) return;
				const found = await this.options.findExisting(result.papers, signal);
				if (signal.aborted) return;
				existing = found; papers = result.papers; shown = value;
				const parts = result.status.map(s => {
					const error = s.error;
					const code = error?.match(/^HTTP (\d{3})\b/)?.[1];
					return `${SOURCE_LABELS[s.source]} ${s.count}${error ? `（${code === '429' ? '限流 HTTP 429' : code ? `HTTP ${code}` : error === 'Request timed out' ? '超时' : '查询失败'}）` : ''}`;
				});
				const empty = Object.values(this.options.sources).some(Boolean) ? '未找到候选' : '未启用检索源';
				status.setText([papers.length ? `${papers.length} 条候选` : empty, ...parts].join(' · '));
				rows = papers.map((paper, i) => {
					const row = list.createEl('button', { cls: 'eps1-candidate', attr: { 'aria-pressed': 'false' } });
					const title = row.createEl('span', { cls: 'eps1-result-title', text: paper.title });
					const file = paper.doi ? found.get(paper.doi) : undefined;
					if (file) title.createEl('span', { cls: 'eps1-badge', text: '已入库' });
					row.createEl('span', { cls: 'eps1-result-meta', text: [paper.authors.length ? authorsShort(paper.authors) : '作者未知', paper.venue || '期刊未知', paper.year || '年份未知'].join(' · '), attr: { title: paper.authors.join('；') } });
					const ids = [paper.arxiv && `arXiv:${paper.arxiv}`, paper.doi || '无 DOI，暂不支持 DOI 导入'].filter(Boolean).join(' · ');
					row.createEl('span', { cls: 'eps1-result-ids', text: `${ids} · ${paper.sources.map(id => SOURCE_LABELS[id]).join('、')}` });
					if (paper.abstract) row.createEl('span', { cls: 'eps1-result-abstract', text: truncate(paper.abstract, 240) });
					row.disabled = !paper.doi;
					row.onclick = () => {
						if (signal.aborted || this.closed) return;
						select(i, false);
						if (file) void choose();
						else query.focus();
					};
					return row;
				});
				rows[0]?.setAttribute('aria-pressed', 'true');
			} catch {
				if (!signal.aborted) status.setText('检索失败');
			} finally {
				if (!signal.aborted) running = '';
			}
		};
		const onType = (composing: boolean) => {
			clear();
			const value = query.value.trim();
			if (composing || !value || !this.options.live) return;
			const identifier = parseInput(value).kind !== 'text';
			if (!identifier && Array.from(value).length < (/[\p{Script=Han}]/u.test(value) ? 2 : 4)) return;
			this.timer = setTimeout(() => void run(), identifier ? 150 : 800);
		};
		tools.addDropdown(drop => drop.addOption('title', '标题').addOption('keywords', '关键词')
			.setValue(mode).onChange(value => { mode = value === 'keywords' ? 'keywords' : 'title'; onType(false); }));
		tools.addButton(button => button.setIcon('search').setTooltip('检索').onClick(() => void run()));
		query.addEventListener('input', event => onType((event as InputEvent).isComposing));
		query.addEventListener('compositionend', () => onType(false));
		query.addEventListener('keydown', event => {
			if (event.isComposing || event.keyCode === 229) return;
			if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && papers.length) {
				event.preventDefault();
				select((selected + (event.key === 'ArrowDown' ? 1 : -1) + papers.length) % papers.length, true);
			} else if (event.key === 'Enter') {
				event.preventDefault();
				if (event.repeat) return;
				if (shown === query.value.trim() && papers.length) void choose();
				else void run();
			}
		});
		accept.onclick = () => { if (!accept.disabled) void choose(); };
		query.focus();
	}

	private cancelPending() {
		if (this.timer !== undefined) clearTimeout(this.timer);
		this.timer = undefined;
		this.controller?.abort();
		this.controller = undefined;
	}

	onClose() { this.closed = true; this.cancelPending(); this.contentEl.empty(); }
}
