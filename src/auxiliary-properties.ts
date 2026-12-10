import { PropertyConflict, type Frontmatter } from './properties';

const ALIASES = {
 issn: ['ISSN', 'issn'], pdf_url: ['PDF下载地址', 'pdf_url', 'pdf url'],
 publisher: ['出版社', 'publisher'], cited_by: ['引用次数', 'cited_by', 'cited by'], type: ['论文类型', 'type'],
} as const;

/** Auxiliary metadata does not share the note's 类型 (学术文献) semantics. */
export function writeAuxiliary(fm: Frontmatter, values: Record<keyof typeof ALIASES, unknown>, creating: boolean): void {
 for (const field of Object.keys(ALIASES) as (keyof typeof ALIASES)[]) {
  const names = ALIASES[field], present = names.filter(k => Object.prototype.hasOwnProperty.call(fm, k));
  if (present.length > 1) throw new PropertyConflict(`属性冲突：${present.join(' / ')}`);
  if (creating && ['publisher', 'cited_by', 'type'].includes(field) && !present.length) continue;
  const value = values[field]; if (value == null || value === '') continue;
  const key = present[0] ?? names[0];
  if (field === 'pdf_url' && fm[key]) continue;
  fm[key] = value;
 }
}
