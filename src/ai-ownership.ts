import { fingerprint } from './ai-client';
import { noteSections } from './ai-sections';
import type { Frontmatter } from './properties';

/** A deep refresh may replace only verifiably unchanged AI output, never edited prose. */
export async function unchangedAi(fm: Frontmatter, body: string): Promise<{ fields: Record<string, string>; sections: Record<string, string> }> {
	const result = { fields: {} as Record<string, string>, sections: {} as Record<string, string> };
	const records = fm.AI总结记录;
	if (!Array.isArray(records)) return result;
	const fieldHashes: Record<string, string> = {}, sectionHashes: Record<string, string> = {};
	for (const entry of records as unknown[]) {
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Frontmatter;
		for (const [kind, target] of [['属性指纹', fieldHashes], ['章节指纹', sectionHashes]] as const) {
			const hashes = record[kind];
			if (hashes && typeof hashes === 'object' && !Array.isArray(hashes)) for (const [name, hash] of Object.entries(hashes)) if (typeof hash === 'string') target[name] = hash;
		}
	}
	for (const [name, hash] of Object.entries(fieldHashes)) {
		const value = JSON.stringify(fm[name]);
		if (value && await fingerprint(value) === hash) result.fields[name] = value;
	}
	for (const section of noteSections(body)) if (section.content.trim() && await fingerprint(section.content.trim()) === sectionHashes[section.name]) result.sections[section.name] = section.content.trim();
	return result;
}
