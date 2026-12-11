/** Only inspect headings and empty spans; never send personal prose to the AI. */
export interface NoteSection { name: string; start: number; end: number; content: string; }

export function isAbstractHeading(name: string): boolean {
	return /^(?:(?:\d+|[一二三四五六七八九十]+)[.、\s]*)?(?:(?:原文|论文)?摘要|abstract)$/i.test(name);
}

export function noteSections(body: string): NoteSection[] {
	const headings: { name: string; start: number; contentStart: number; protected: boolean }[] = [];
	let offset = 0, fenced = false, protectedLevel = 0;
	for (const line of body.split(/(?<=\n)/)) {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		if (!fenced) {
			const match = /^(#{1,6})[ \t]+(.+?)[ \t]*\r?\n?$/.exec(line);
			if (match) {
				const level = match[1]?.length ?? 0, name = (match[2] ?? '').replace(/\s+#+$/, '').trim();
				if (protectedLevel && level <= protectedLevel) protectedLevel = 0;
				if (/阅读笔记|个人笔记|手写|读书笔记/.test(name)) protectedLevel ||= level;
				headings.push({ name, start: offset, contentStart: offset + line.length, protected: !!protectedLevel });
			}
		}
		offset += line.length;
	}
	const duplicates = new Set(headings.filter((h, i) => headings.findIndex(x => x.name === h.name) !== i).map(h => h.name));
	return headings.map((h, i) => ({ name: h.name, start: h.contentStart, end: headings[i + 1]?.start ?? body.length, content: body.slice(h.contentStart, headings[i + 1]?.start ?? body.length), protected: h.protected }))
		.filter(h => !h.protected && !duplicates.has(h.name) && /摘要|abstract|背景|问题|思考|方法|数据|结果|结论|相关|知识|创新|不足|研究内容/i.test(h.name));
}

/** Insert plain prose beneath existing empty headings; the rest of the file stays byte-identical. */
export function fillSections(body: string, generated: Record<string, string>, allowed: Set<string>, expected: Record<string, string> = {}): { body: string; filled: string[] } {
	const filled: string[] = [];
	for (const section of noteSections(body).reverse()) {
		const value = generated[section.name];
		if (!allowed.has(section.name) || section.content.trim() && section.content.trim() !== expected[section.name] || !value?.trim()) continue;
		if (value.trim() === section.content.trim()) continue;
		// No heading creation, embedded images, executable blocks or arbitrary file transclusions.
		if (/^\s*(?:#{1,6}\s|```|~~~)|!\[|<[!/a-z]/im.test(value)) throw new Error('AI 正文包含不支持的结构，未写入。');
		const eol = body.includes('\r\n') ? '\r\n' : '\n';
		const prefix = body.slice(0, section.start);
		body = prefix + (prefix.endsWith('\n') ? '' : eol) + eol + value.trim().replace(/\r?\n/g, eol) + eol + eol + body.slice(section.end);
		filled.push(section.name);
	}
	return { body, filled };
}
