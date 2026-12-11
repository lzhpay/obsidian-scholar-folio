import { Modal, Notice, Plugin, Setting, TFile } from 'obsidian';
import { readProperty, type Frontmatter, type PropertyMap } from './properties';
import { VaultPathPicker } from './vault-paths';
import { AbstractPasteModal } from './abstract-ui';
import { type AbstractNotes } from './abstract-notes';
import { type AiHost } from './ai-summary';

export interface UpdateSelection { metadata: boolean; metrics: boolean; missing: boolean; abstract?: boolean; summarize?: boolean; }
type Result = 'updated' | 'skipped' | 'failed';
interface Host extends Plugin {
 abstracts: AbstractNotes;
 settings: { propertyMapping: PropertyMap };
 isPaperFile(file: TFile): boolean;
 canWriteNote(file: TFile): boolean;
 openSearch(folder?: string): void;
 refreshNoteMetadata(file: TFile, silent?: boolean, force?: boolean): Promise<Result>;
 refreshJournalMetrics(file: TFile, batch?: Map<string, Promise<import('./journal-metrics').JournalResult>>): Promise<Result>;
 downloadCurrentPdf(file: TFile): Promise<void>;
 linkLocalPdf(file: TFile, pdf: TFile): Promise<boolean>;
 associatedPdf(file: TFile): Promise<TFile | null>;
 createLibraryBase(): Promise<void>;
}

export function missingInformation(host: Host, file: TFile, kind: 'metadata' | 'metrics'): boolean {
 const fm: Frontmatter = host.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
 const fields = kind === 'metadata' ? ['title', 'authors', 'year', 'journal'] as const : ['impact_factor', 'sci_quartile', 'cas_quartile'] as const;
 try { return fields.some(field => { const v = readProperty(fm, field, host.settings.propertyMapping); return v == null || v === '' || Array.isArray(v) && v.length === 0; }); }
 catch { return true; }
}

export async function updateInformation(host: Host, file: TFile, selection: UpdateSelection, batch?: Map<string, Promise<import('./journal-metrics').JournalResult>>): Promise<Result> {
 const tasks: Promise<Result>[] = [];
 if (selection.metadata && (!selection.missing || missingInformation(host, file, 'metadata'))) tasks.push(host.refreshNoteMetadata(file, true, true));
 if (selection.metrics && (!selection.missing || missingInformation(host, file, 'metrics'))) tasks.push(host.refreshJournalMetrics(file, batch));
 if (selection.abstract) tasks.push(host.abstracts.refresh(file, { summarize: selection.summarize }));
 const settled = await Promise.allSettled(tasks);
 if (settled.some(r => r.status === 'rejected' || r.value === 'failed')) return 'failed';
 return settled.some(r => r.status === 'fulfilled' && r.value === 'updated') ? 'updated' : 'skipped';
}

const runningBatches = new WeakSet<Host>();
export class UpdateModal extends Modal {
 selection: UpdateSelection = { metadata: true, metrics: true, missing: false };
 private preview = 0;
 constructor(private host: Host, private file?: TFile) { super(host.app); }
 targets(): TFile[] {
  const files = this.file ? [this.file] : this.host.app.vault.getMarkdownFiles().filter(f => this.host.isPaperFile(f));
  return files.filter(f => this.host.canWriteNote(f) && (!this.selection.missing || this.selection.metadata && missingInformation(this.host, f, 'metadata') || this.selection.metrics && missingInformation(this.host, f, 'metrics') || this.selection.abstract));
 }
 async selectedFiles(): Promise<TFile[]> {
  const files = this.targets();
  if (!this.selection.abstract) return files;
  const missing = await Promise.all(files.map(f => this.host.abstracts.needs(f)));
  return files.filter((file, i) => missing[i] || this.selection.metadata && (!this.selection.missing || missingInformation(this.host, file, 'metadata')) || this.selection.metrics && (!this.selection.missing || missingInformation(this.host, file, 'metrics')));
 }
 onOpen() {
  this.setTitle(this.file ? '更新当前文献信息' : '批量更新文献信息');
  const summary = this.contentEl.createDiv();
  const refresh = () => {
   const revision = ++this.preview;
   if (!this.selection.abstract) { summary.setText(`${this.selection.missing ? '仅缺少所选信息' : '全部文献'}：${this.targets().length} 篇`); return; }
   void this.selectedFiles().then(files => { if (revision === this.preview) summary.setText(`${this.selection.missing ? '仅缺少所选信息' : '全部文献'}：${files.length} 篇（摘要仅补缺失）`); });
  };
  if (!this.file) new Setting(this.contentEl).setName('更新范围').addDropdown(d => d.addOption('all', '全部文献').addOption('missing', '仅缺少所选信息的文献').onChange(v => { this.selection.missing = v === 'missing'; refresh(); }));
  for (const [key, name] of [['metadata', '论文元数据'], ['metrics', '期刊评价指标']] as const) {
   new Setting(this.contentEl).setName(name).addToggle(t => t.setValue(true).onChange(v => { this.selection[key] = v; refresh(); }));
  }
  new Setting(this.contentEl).setName('原始摘要（仅补缺失）').setDesc('逐篇检查已有摘要，依次尝试公开来源；不覆盖原文或人工摘要。').addToggle(t => t.setValue(false).onChange(v => { this.selection.abstract = v; refresh(); }));
  new Setting(this.contentEl).setName('补充摘要后进行 AI 总结').setDesc('需已启用 AI；可能产生费用。').addToggle(t => t.setValue(false).onChange(v => { this.selection.summarize = v; }));
  if (this.file) new Setting(this.contentEl).addButton(b => b.setButtonText('粘贴原始摘要').onClick(() => { this.close(); new AbstractPasteModal(this.host as Host & AiHost, this.file!).open(); }));
  new Setting(this.contentEl).addButton(b => b.setButtonText('取消').onClick(() => this.close())).addButton(b => b.setButtonText('确认更新').setCta().onClick(() => this.execute()));
  refresh();
 }
 async execute() {
  if (!this.selection.metadata && !this.selection.metrics && !this.selection.abstract) { new Notice('请选择更新内容。'); return; }
  if (runningBatches.has(this.host)) { new Notice('正在更新文献，请等待完成。'); return; }
  const files = await this.selectedFiles();
  if (!files.length) { new Notice('没有符合条件的文献。'); return; }
  const selection = { ...this.selection }, batch = new Map<string, Promise<import('./journal-metrics').JournalResult>>();
  runningBatches.add(this.host); this.contentEl.empty();
  const progress = this.contentEl.createDiv();
  const counts = { updated: 0, skipped: 0, failed: 0 };
  try {
   for (const [index, file] of files.entries()) {
    progress.setText(`${index + 1}/${files.length} · ${file.basename}`);
    try { counts[await updateInformation(this.host, file, selection, batch)]++; } catch { counts.failed++; }
   }
   progress.setText(`完成：更新 ${counts.updated}，跳过 ${counts.skipped}，失败或部分失败 ${counts.failed}`);
   new Setting(this.contentEl).addButton(b => b.setButtonText('关闭').onClick(() => this.close()));
  } finally { runningBatches.delete(this.host); }
 }
 onClose() { this.preview++; this.contentEl.empty(); }
}

export class PdfModal extends Modal {
 constructor(private host: Host, private file: TFile) { super(host.app); }
 onOpen() {
  this.setTitle('管理当前文献 PDF');
  const download = new Setting(this.contentEl).setName('在线下载 PDF');
  download.addButton(b => {
   const fm = this.app.metadataCache.getFileCache(this.file)?.frontmatter ?? {};
   let doi: unknown;
   try { doi = readProperty(fm, 'doi', this.host.settings.propertyMapping); } catch { /* Invalid properties keep download disabled. */ }
   b.setButtonText('下载').setDisabled(!doi).onClick(async () => { this.close(); await this.host.downloadCurrentPdf(this.file); });
   void this.host.associatedPdf(this.file).then(pdf => { if (pdf) b.setDisabled(true); });
  });
  new Setting(this.contentEl).setName('关联本地 PDF').addButton(b => b.setButtonText('选择').onClick(() => {
   this.close(); new VaultPathPicker(this.app, 'pdf', path => { const pdf = this.app.vault.getAbstractFileByPath(path); if (pdf instanceof TFile) void this.host.linkLocalPdf(this.file, pdf); }).open();
  }));
  new Setting(this.contentEl).setName('打开已关联 PDF').addButton(b => {
   b.setButtonText('打开').setDisabled(true);
   void this.host.associatedPdf(this.file).then(pdf => { if (pdf) b.setDisabled(false).onClick(async () => { this.close(); await this.app.workspace.getLeaf().openFile(pdf); }); });
  });
 }
 onClose() { this.contentEl.empty(); }
}

export function registerCommands(host: Host): void {
 host.addCommand({ id: 'search-papers', name: '检索与导入文献', callback: () => host.openSearch() });
 host.addCommand({ id: 'batch-refresh-all', name: '批量更新文献信息', callback: () => new UpdateModal(host).open() });
 host.addCommand({ id: 'create-library-base', name: '创建文献总表', callback: () => host.createLibraryBase() });
 for (const [id, name] of [['refresh-current-note', '更新当前文献信息'], ['download-current-pdf', '管理当前文献 PDF']] as const) {
  host.addCommand({ id, name, checkCallback: checking => { const f = host.app.workspace.getActiveFile(); if (!f || !host.canWriteNote(f)) return false; if (!checking) (id === 'refresh-current-note' ? new UpdateModal(host, f) : new PdfModal(host, f)).open(); return true; } });
 }
}
