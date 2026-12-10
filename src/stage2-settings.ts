import { CHINESE_MAP, type PropertyMap } from './properties';

export interface Stage2Settings {
	templatePath: string;
	filenameTemplate: string;
	pdfFilenameTemplate: string;
	propertyMapping: PropertyMap;
	pdfMode: 'auto' | 'ask' | 'never';
	pdfEmbed: boolean;
}

export const STAGE2_DEFAULTS: Stage2Settings = {
	templatePath: '', filenameTemplate: '{{title}}', pdfFilenameTemplate: '{{title}}',
	propertyMapping: CHINESE_MAP, pdfMode: 'auto', pdfEmbed: false,
};

export const DEFAULT_BODY = `## 摘要

{{abstract}}

## 阅读笔记

## 研究背景与问题

## 研究思考

## 方法与数据

## 结果与结论

## 相关文献与知识
`;
