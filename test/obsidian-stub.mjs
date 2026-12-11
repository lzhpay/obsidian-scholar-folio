import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { PDFDocument } from 'pdf-lib';
import { webcrypto } from 'node:crypto';

const fixture = await PDFDocument.create(); fixture.addPage([200, 200]);
const fixtureBytes = await fixture.save();
export const PDF_BYTES = fixtureBytes.buffer.slice(fixtureBytes.byteOffset, fixtureBytes.byteOffset + fixtureBytes.byteLength);
const englishMapping = Object.fromEntries(['title', 'status', 'topics', 'journal', 'authors', 'year', 'impact_factor', 'cas_quartile', 'sci_quartile', 'if_source', 'jcr_source', 'cas_source', 'metric_year', 'findings', 'thoughts', 'doi', 'read_date', 'related', 'url', 'pdf', 'abstract'].map(k => [k, k]));

class El {
	constructor(tag = 'div', options = {}) {
		this.tag = tag;
		this.cls = options.cls;
		this.text = options.text ?? '';
		this.value = options.value ?? '';
		this.attrs = { ...options.attr };
		this.children = [];
		this.events = {};
	}
	createEl(tag, options) { const el = new El(tag, options); this.children.push(el); return el; }
	createDiv(options) { return this.createEl('div', typeof options === 'string' ? { cls: options } : options); }
	createSpan(options) { return this.createEl('span', options); }
	empty() { this.children = []; }
	setText(text) { this.text = text; }
	setAttribute(k, v) { this.attrs[k] = v; }
	setAttr(k, v) { this.attrs[k] = v; }
	addEventListener(k, fn) { this.events[k] = fn; }
	findAll(predicate) { return this.children.flatMap(el => [...(predicate(el) ? [el] : []), ...el.findAll(predicate)]); }
	querySelector() { return this.findAll(el => el.attrs['aria-pressed'] === 'true')[0]; }
	setCssStyles() {}
	addClass() {}
	removeClass() {}
	focus() {}
	scrollIntoView() {}
}

export function harness(route = () => { throw Error('Unexpected network call'); }, { fastTimeout = false, settings = {}, folders = ['论文', '论文/pdfs'], storageRoot, secrets = {}, pdfPages = [], pdfError = false } = {}) {
	const calls = [], requests = [], writes = [], saved = [], opened = [], notices = [], modal = [], views = [], commands = new Map(), files = new Map();
	const events = new Map(), factories = new Map(), tabs = [], suggests = [];
	if (storageRoot) assert.ok(existsSync(resolve(storageRoot, '.scholar-folio-test-vault')), 'disk integration requires an explicitly marked disposable test vault');
	const diskPath = path => {
		const target = resolve(storageRoot, path), rel = relative(resolve(storageRoot), target);
		assert.ok(rel && !rel.startsWith('..') && !isAbsolute(rel), `invalid integration path: ${path}`); return target;
	};
	const readContent = file => storageRoot ? readFileSync(diskPath(file.path), 'utf8') : file.content;
	const persist = (path, content, create = false) => { if (storageRoot) writeFileSync(diskPath(path), content, create ? { flag: 'wx' } : undefined); };
	class TFile {
		constructor(path) { this.path = path; this.basename = path.split('/').at(-1).replace(/\.[^.]+$/, ''); this.extension = path.split('.').at(-1); this.stat = { ctime: 1, mtime: 1 }; }
	}
	class TFolder { constructor(path) { this.path = path; this.children = []; } }
	const folder = path => { const f = new TFolder(path); files.set(path, f); return f; };
	for (const path of folders) folder(path);
	const split = content => {
		const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
		return { exists: !!match, frontmatter: match?.[1] ?? '', contentStart: match?.[0].length ?? 0, body: content.slice(match?.[0].length ?? 0) };
	};
	const readFm = file => parseYaml(split(readContent(file)).frontmatter || '{}') ?? {};
	const note = (path, fm, body = 'Personal reading notes\n') => {
		const file = new TFile(path); file.content = `---\n${JSON.stringify(fm)}\n---\n${body}`;
		files.set(path, file); return file;
	};
	const binary = (path, content = 'existing') => {
		const file = new TFile(path); file.content = content; files.set(path, file); return file;
	};
	const available = path => { assert.ok(![...files.keys()].some(key => key.toLowerCase() === path.toLowerCase()), `attempted overwrite: ${path}`); if (storageRoot) assert.ok(!existsSync(diskPath(path)), `disk overwrite: ${path}`); };
	const app = {
		vault: {
			configDir: '.obsidian',
			on: (name, fn) => { events.set(name, fn); },
			getRoot: () => ({ children: [...files.values()].filter(f => f instanceof TFolder) }),
			getMarkdownFiles: () => [...files.values()].filter(f => f.extension === 'md'),
			getAllLoadedFiles: () => [...files.values()],
			getAbstractFileByPath: path => files.get(path),
			read: async file => readContent(file),
			readBinary: async file => { if (!storageRoot) return file.content; const data = readFileSync(diskPath(file.path)); return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); },
			process: async (file, fn) => { const content = readContent(file), next = fn(content); if (next !== content) { persist(file.path, next); writes.push(['body', file.path]); file.content = next; } return file.content; },
			createFolder: async path => { available(path); writes.push(['folder', path]); files.set(path, new TFolder(path)); },
			create: async (path, content) => { available(path); persist(path, content, true); writes.push(['note', path]); const f = new TFile(path); f.content = content; files.set(path, f); return f; },
			createBinary: async (path, bytes) => { available(path); persist(path, new Uint8Array(bytes), true); writes.push(['pdf', path]); return binary(path, bytes); },
		},
		fileManager: {
			processFrontMatter: async (file, fn) => {
				const fm = readFm(file);
				fn(fm);
				writes.push(['properties', file.path]);
				file.content = `---\n${stringifyYaml(fm).trimEnd()}\n---\n${split(readContent(file)).body}`;
				persist(file.path, file.content);
			},
		},
		metadataCache: { getFileCache: file => { if (file.uncached) return null; try { return { frontmatter: readFm(file) }; } catch { return {}; } }, fileToLinktext: f => f.path,
			getFirstLinkpathDest: (path, source) => files.get(path) ?? files.get(source.slice(0, source.lastIndexOf('/') + 1) + path) ?? [...files.values()].find(f => f.path.endsWith('/' + path)) },
		workspace: { on() {}, onLayoutReady: fn => fn(), getActiveFile: () => app.activeFile ?? null, getLeaf: () => ({ openFile: async file => opened.push(file.path) }), openLinkText: async (path, source) => opened.push({ path, source }) },
		secretStorage: { _store: new Map(), getSecret: id => app.secretStorage._store.get(id) ?? null, setSecret: (id, value) => { assert.match(id, /^[a-z0-9-]+$/); app.secretStorage._store.set(id, value); }, listSecrets: () => [...app.secretStorage._store.keys()] },
	};
	const api = {
		Plugin: class {
			constructor() { this.app = app; }
			loadData() { return { propertyMapping: englishMapping, ...settings }; }
			saveData(data) { saved.push(structuredClone(data)); writes.push(['settings']); }
			addCommand(command) { commands.set(command.id, command); }
			registerBasesView(id, options) { views.push(id); factories.set(id, options.factory); }
			addRibbonIcon() {} registerEvent() {} registerDomEvent() {} addSettingTab(tab) { tabs.push(tab); }
		},
		Modal: class {
			constructor(app) { this.app = app; this.contentEl = new El(); this.modalEl = new El(); }
			setTitle(text) { this.title = text; }
			open() { modal.push(this); this.onOpen(); }
			close() { this.onClose(); }
		},
		Setting: class {
			constructor(parent) { this.settingEl = parent.createDiv(); this.controlEl = this.settingEl.createDiv(); }
			setName(name) { this.settingEl.name = name; return this; }
			setDesc(description) { this.settingEl.description = description; return this; }
			setHeading() { return this; }
			addText(fn) {
				const el = this.controlEl.createEl('input');
				const text = { inputEl: el, setValue: value => { el.value = value; return text; }, setPlaceholder: value => { el.placeholder = value; return text; }, onChange: cb => { el.onchange = cb; return text; } };
				fn(text); return this;
			}
			addTextArea(fn) { return this.addText(fn); }
			addToggle(fn) {
				const el = this.controlEl.createEl('input', { attr: { type: 'checkbox' } });
				const toggle = { setValue: value => { el.checked = value; return toggle; }, setDisabled: () => toggle, onChange: cb => { el.onchange = cb; return toggle; } };
				fn(toggle); return this;
			}
			addButton(fn) {
				const el = this.controlEl.createEl('button');
				const button = { setDisabled: value => { el.disabled = value; return button; }, setIcon: () => button, setTooltip: text => { el.tooltip = text; return button; },
					setCta: () => button, setWarning: () => button,
					setButtonText: text => { el.text = text; return button; }, onClick: callback => { el.onclick = callback; return button; } };
				fn(button); return this;
			}
			addDropdown(fn) {
				const el = this.controlEl.createEl('select');
				const drop = { addOption: () => drop, setValue: () => drop, onChange: callback => { el.onchange = callback; return drop; } };
				fn(drop); return this;
			}
		},
		Notice: class { constructor(value) { notices.push(value); } },
		PluginSettingTab: class { constructor() { this.containerEl = new El(); } },
		BasesView: class { constructor(controller) { this.data = controller.data ?? { data: [] }; } },
		AbstractInputSuggest: class {
			constructor(app, input) { this.input = input; suggests.push(this); }
			setValue(value) { this.input.value = value; }
			close() { this.closed = true; }
		},
		FuzzySuggestModal: class { constructor(app) { this.app = app; } setPlaceholder() {} open() { modal.push(this); } }, TFile, TFolder,
		normalizePath: path => path.replace(/\/{2,}/g, '/').replace(/\/$/, ''),
		loadPdfJs: async () => ({ getDocument: () => ({ promise: pdfError ? Promise.reject(Error('Fixture PDF failure')) : Promise.resolve({ numPages: pdfPages.length, getPage: async n => ({ getTextContent: async () => ({ items: [{ str: pdfPages[n - 1] }] }), cleanup() {} }) }), destroy: async () => {} }) }),
		requestUrl: async (request) => {
			const { url } = request; requests.push(request);
			calls.push(new URL(url)); const r = await route(new URL(url), request);
			return { ...r, text: r.text ?? JSON.stringify(r.json ?? {}) };
		},
		SecretComponent: class { constructor(app, container) { this.input = container.createEl('input'); } setValue(value) { this.input.value = value; return this; } onChange(cb) { this.input.onchange = cb; return this; } },
		setIcon() {}, parseYaml, stringifyYaml, getFrontMatterInfo: split,
	};
	const module = { exports: {} };
	const bundle = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
	runInNewContext(bundle, { module, exports: module.exports, require: id => { assert.equal(id, 'obsidian'); return api; },
		URL, URLSearchParams, TextEncoder, crypto: webcrypto, AbortController, clearTimeout, setTimeout: fastTimeout ? (fn, ms) => setTimeout(fn, Math.min(ms, 15)) : setTimeout,
		window: { clearTimeout, setTimeout: fastTimeout ? (fn, ms) => setTimeout(fn, Math.min(ms, 15)) : (fn, ms) => ms === 0 ? setImmediate(fn) : setTimeout(fn, ms) },
		document: {}, Uint8Array, ArrayBuffer, Date, console });
	const plugin = new module.exports.default();
	for (const [id, value] of Object.entries(secrets)) app.secretStorage.setSecret(id, value);
	const rename = async (oldPath, newPath) => {
		const file = files.get(oldPath); assert.ok(file, oldPath);
		if (storageRoot) { assert.ok(!existsSync(diskPath(newPath))); renameSync(diskPath(oldPath), diskPath(newPath)); }
		for (const [path, entry] of [...files]) {
			if (path === oldPath || path.startsWith(oldPath + '/')) {
				files.delete(path); entry.path = newPath + path.slice(oldPath.length);
				if (entry instanceof TFile) { entry.basename = entry.path.split('/').at(-1).replace(/\.[^.]+$/, ''); entry.extension = entry.path.split('.').at(-1); }
				files.set(entry.path, entry);
			}
		}
		await events.get('rename')?.(file, oldPath);
	};
	return { plugin, calls, requests, writes, saved, opened, notices, files, commands, views, factories, tabs, modal, note, binary, folder, readFm, events, rename, app, El, suggests };
}
