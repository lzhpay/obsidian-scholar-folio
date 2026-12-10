import { App, FuzzySuggestModal, TFile, TFolder, type TAbstractFile } from 'obsidian';

export function validRelativePath(path: string, configDir: string): boolean {
	return !!path.trim() && path === path.trim() && !/[\\:*?"<>|\p{Cc}]/u.test(path)
		&& !path.startsWith('/') && !path.endsWith('/') && !path.includes('//')
		&& !path.split('/').some(p => !p || /^\.{1,2}$/.test(p) || /[. ]$/.test(p) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))
		&& !isWithin(path, configDir);
}

export function isWithin(path: string, folder: string): boolean {
	return path === folder || path.startsWith(folder + '/');
}

export function renamedPath(path: string, oldPath: string, newPath: string): string {
	return isWithin(path, oldPath) ? newPath + path.slice(oldPath.length) : path;
}

/** A vault-native picker: selections always use the actual loaded vault-relative path. */
export class VaultPathPicker extends FuzzySuggestModal<TAbstractFile> {
	constructor(app: App, private kind: 'folder' | 'md' | 'pdf', private choose: (path: string) => void) {
		super(app); this.setPlaceholder(kind === 'folder' ? '选择库内文件夹' : kind === 'md' ? '选择 Markdown 文献模板' : '选择已有 PDF');
	}
	getItems(): TAbstractFile[] {
		return this.app.vault.getAllLoadedFiles().filter(f => validRelativePath(f.path, this.app.vault.configDir) && (this.kind === 'folder' ? f instanceof TFolder : f instanceof TFile && f.extension.toLowerCase() === this.kind));
	}
	getItemText(item: TAbstractFile): string { return item.path; }
	onChooseItem(item: TAbstractFile): void { this.choose(item.path); }
}
