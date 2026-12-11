# Scholar Folio

面向 Obsidian 的科研文献检索、阅读笔记、本地 PDF 管理与可选 AI 总结插件。当前发布版本 `1.3.2`，插件 ID `scholar-folio`，最低 Obsidian `1.11.4`，仅桌面端。正式名称、ID 和原作者署名保持不变。

1.3.2 包含可选 AI 总结、模型列表/连接测试和原始摘要多源补充。真实模型、桌面交互或 PDF++ 的验收边界见测试报告。

## 安装

通过 BRAT 添加仓库 **lzhpay/obsidian-scholar-folio**，选择最新稳定 Release。插件 ID 为 scholar-folio；本项目暂未提交 Obsidian 官方社区插件市场。

手动安装：从 [Release 1.3.2](https://github.com/lzhpay/obsidian-scholar-folio/releases/tag/1.3.2) 下载 main.js、manifest.json 和 styles.css，放入目标库的 .obsidian/plugins/scholar-folio/。升级前备份该目录，保留原有 data.json；随 Release 提供许可证、第三方归属及 SHA256SUMS.txt。

重新加载 Obsidian，在 **设置 → 第三方插件** 中启用 **Scholar Folio**。文献总表需要 Bases 核心插件。AI 默认关闭；启用前请阅读下文的外部服务与费用说明。

开发者可运行 npm run build 和 npm run prepare:release，文件输出至 dist/release-1.3.2/。可选部署脚本必须显式指定已有目标库与库外私人备份位置：npm run install:production -- --vault <existing-vault> --backup <private-backup-directory>。不要将测试库 data.json 复制到日常使用的库。

## 可选 AI 文献总结

在插件设置的 **AI 文献总结** 区域配置 OpenAI-compatible Base URL、Obsidian 钥匙串中的 API key，再搜索选择或手动填写 Model。默认关闭；开启 **导入后自动总结摘要** 后，新文献创建成功才会发送该篇论文的摘要。新增两个命令 **AI 总结当前文献**、**AI 批量总结文献**，关闭 AI 时不显示可用入口。

AI 直接适配当前笔记已有 Frontmatter 和空白章节，不创建新的文献模板，不增加章节，不填写“阅读笔记”及其下级章节。默认只补空白主题、核心发现、研究思考、相关知识及已有总结章节；保留个人内容、题录、阅读状态和布局。相关知识只在本库精确匹配已有笔记，不创建空白知识笔记。提示词可直接在设置中编辑。

手动当前文献窗口可主动选择已关联 PDF 的全文总结，并可选择深化未被人工修改的 AI 输出。扫描件、无文字页面或超限全文不会按标题猜测或静默截断。请求支持严格 JSON 校验、缓存、并发合并、有界重试和取消；AI 故障不影响题录导入。每次写入使用原生 Frontmatter API 更新属性，正文通过 Vault.process 在现有空白章节内插入，不覆盖人工正文。

材料、提示词及当前笔记的章节标题会发送到所配置的服务，不发送其他知识笔记正文或人工阅读笔记。API key 仅保存在 Obsidian 钥匙串；data.json 只保存其引用及最近 30 份生成结果。取消会停止后续请求和写入，但 requestUrl 不支持中断已发送的网络请求，服务商仍可能处理或计费。详细说明见 [AI 中文使用说明](docs/AI_SUMMARY.md)，验证边界见 [AI 测试报告](reports/AI_TEST_REPORT.md)。

模型配置就绪后自动尝试获取列表，也可手动刷新。支持根地址、版本路径和完整 chat/completions 地址；失败时可继续手动输入。模型列表不会自动替换已选模型。**测试连接** 使用可能产生少量费用的短合成请求验证模型及 JSON 响应，不发送文献。详见 [AI 配置测试报告](reports/AI_CONFIG_TEST_REPORT.md)。

## 基础使用

1. 在设置中选择已经存在的论文目录和 PDF 目录。首次使用也可主动选择 **创建默认目录**。路径失效会提示并停止写入，不自动恢复旧路径。
2. 使用 **Scholar Folio：检索与导入文献**，输入标题、关键词、DOI 或 DOI URL。
3. 查看来源计数、摘要和重复标记，选择候选后确认导入。无 DOI 的候选可浏览；已入库文献直接打开，不重复导入。
4. 阅读笔记中维护状态、主题、核心发现、研究思考等个人内容，刷新元数据会保留这些字段及正文。

检索支持 OpenAlex、arXiv、INSPIRE-HEP、Crossref、Semantic Scholar，各源可独立开关。各源失败独立显示，不丢弃健康来源。候选检索不会调用 EasyScholar；确认导入后才会按配置查询期刊指标。

## 原始摘要获取与补充

导入确认后，复用已取得的摘要；缺失时依次尝试 OpenAlex、Crossref、Semantic Scholar 和可核验 DOI 的出版商公开页面，获取成功即停止。不要求 EasyScholar 密钥，不改变现有模板或 AI 总结规则。

在 **更新当前文献信息** 或 **批量更新文献信息** 中选择 **原始摘要（仅补缺失）**，可按需勾选 **补充摘要后进行 AI 总结**。当前文献窗口还支持 **粘贴原始摘要**。不覆盖已有人工摘要或阅读笔记；获取状态及来源保存在 **摘要获取记录**。用法与限制见 [AI 中文说明](docs/AI_SUMMARY.md)，真实 20 篇验证见 [摘要测试报告](reports/ABSTRACT_TEST_REPORT.md)。

## 五个命令与兼容性

- 检索与导入文献：多源检索、预览、确认导入；创建后独立补充指标和处理 PDF。
- 更新当前文献信息：选择元数据、期刊指标，默认均选中。
- 批量更新文献信息：选择全部或仅缺失，确认数量后显示进度和统计。
- 管理当前文献 PDF：下载、关联或打开附件。
- 创建文献总表：主动创建，已有文件只打开。

批量添加标签移至设置的高级工具。Obsidian 无公开的隐藏命令兼容接口，因此不保留重复命令注册；安装器将旧命令快捷键映射到新入口并合并重复绑定，原单功能快捷键会打开合并窗口。批量标签及未知旧命令若有快捷键，会保留配置并报告需人工迁移。已有 Base 视图标识保留兼容。

## 文献模板和属性

模板留空时使用简洁中文阅读结构。选择已有 Markdown 模板后，每次导入读取最新内容，仅影响新笔记。模板应放在论文目录外。支持的变量以设置页面清单为准，例如 `{{title}}`、`{{doi}}`、`{{authorsShort}}`、`{{year}}`、`{{venue}}`、`{{abstract}}`、`{{url}}`。

默认中文属性包括类型、标题、状态、主题、期刊名称、作者、年份、IF、中科院分区、JCR、指标年份、核心发现、研究思考、DOI、阅读日期、相关知识、原文链接、PDF。内部英文标识稳定，可切换英文或自定义映射；沿用现有别名，不生成重复中英文两套字段。年份和 IF 为 YAML 数字，未知指标留空。重复属性别名、无效模板或不安全路径会阻止写入。

新笔记保留 ISSN、指标来源和 PDF下载地址；默认不再添加出版社、引用次数、论文类型，模板明确要求时仍写入。论文类型与笔记类型分别处理。原生 tags 保留，不批量迁移已有笔记属性。

Markdown 与 PDF 命名规则分别设置，默认 `{{title}}`。文件名中的非法字符安全替换；同名文件和已有附件不覆盖。

## 文献管理表

插件不在启动或导入时自动创建 Base。可主动运行 **创建文献总表**，创建 `文献总表.base`；已有同名文件只打开，不覆盖。也可在自有 `.base` 中添加本插件的论文表格或树形视图，保留原有原生视图、筛选和分组。

表格支持排序、列显示、颜色规则、列宽和 PDF 打开。论文目录更名后需人工检查 Base 筛选；插件不改写用户已有 Base。

## EasyScholar

在设置中通过 Obsidian 密钥选择控件添加或选择 EasyScholar 密钥；配置只保存密钥 ID。旧版 `easyScholarKey` 自动迁移到 SecretStorage，避免覆盖同名共享密钥，成功后从插件配置移除旧字段。迁移存储失败会停止加载并保留磁盘旧配置供重试。不要分享旧配置、密钥库或含密钥截图。

显式选择密钥后，导入和单篇/批量指标刷新会向 EasyScholar 发送期刊名称和密钥。支持 IF、JCR、中科院分区及各字段来源记录；上游返回缺失、异常或限流时保留已有指标，不伪造结果。不从日期推测指标年份：当前解析字段不提供可靠年份，完整替换时清除旧共用年份，部分结果仍保留旧字段及其年份。

请求按期刊合并，缓存 24 小时（最多 512 项），不同期刊请求启动间隔至少 550ms；显式刷新绕过缓存；失败不自动重试。编辑 DOI、期刊或指标、切换密钥以及卸载时的过期结果不写回。

真实 EasyScholar 调用由用户在正式库选择密钥后使用；本轮不读取或使用私人密钥。更换插件 ID 时原有配置按字节复制，共享 SecretStorage 密钥引用不改名。未配置、未收录、限流或失败均有提示，不阻止创建笔记。

## PDF

三种策略为自动下载（默认）、询问后下载、不下载。PDF 下载失败不影响文献笔记创建。仅保存通过 HTTP、内容类型及 PDF 结构检查的附件；无有效文件就不生成链接，不覆盖已有同名附件。

已创建笔记可用 **管理当前文献 PDF**，选择在线下载、关联本地 PDF 或打开已关联 PDF。正文嵌入默认关闭，可显式启用。插件管理的笔记和 PDF 移动后同步关联；用户自行更改的链接受到保护。PDF++ 批注和真实阅读器交互仍需桌面验收。

## 网络与隐私

启动和本地浏览不查询外部服务。主动检索会将查询词或标识符发送给启用的学术检索服务；导入/元数据刷新会将 DOI 发往 OpenAlex、Crossref 或 arXiv；PDF 下载可能访问出版商或开放获取渠道。Unpaywall 仅在用户配置邮箱后使用，会发送 DOI 和所填邮箱。EasyScholar 仅在选择密钥后使用，发送期刊名和密钥。原始摘要补充会按需向 OpenAlex、Crossref、Semantic Scholar 或受支持的出版商发送 DOI/论文网址；不发送阅读笔记，不执行网页脚本或绕过访问控制。AI 仅按用户启用设置发送当前论文材料，详见上文。没有遥测，不执行远程代码。

## 开发与独立测试

使用 Node.js 22.15+（推荐 Node 24 LTS）及 npm。依赖锁定文件随源码分发。

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run prepare:release
```

`npm test` 保留原有 142 项回归，新增 28 项摘要获取测试，共 170 项。使用真实生产包配合 Obsidian/网络测试桩、真实 YAML 和 PDF 文件验证库；AI 请求与 PDF.js 提取返回使用合成测试桩，不需要凭据、私人库或外部参考工程。

Paper Finder 固定提交 `32b68cc438315840fd7ba242c37bad92917ecb1a` 的最小原始搜索源码随测试分发，逐文件 SHA-256 见 `test/fixtures/paper-finder-32b68cc/provenance.json`。同一固定响应分别运行上游与当前实现，完整比较融合结果、排序、元数据和源计数，保留原验证能力，无条件跳过已移除。

`npm run verify:standalone` 导出 Git 已跟踪文件（新增文件须先暂存）到系统临时新目录，独立执行 npm ci、类型检查、构建、170 项测试与 lint。不会拷贝 node_modules、.git 或机器报告。

`npm run install:test-vault`、`npm run test:vault` 和 `npm run test:ai-vault` 是可选磁盘验证脚本，必须通过 SCHOLAR_FOLIO_TEST_VAULT 指定已有独立测试库，并要求该库内存在 .scholar-folio-test-vault 标记；后者需要已有样例模板/总表并新建明确标记的测试样本，不属于公开工程必要测试。安装脚本不读取或覆盖 data.json、模板或 Base。机器日志位于 reports/current-*，不提交。

`npm run test:abstract-live` 显式发起公开来源诊断；会检查所有来源用于横向比较，生产流程则成功即停止。`node scripts/verify-abstract-live.mjs --replay` 只复测本机保存的响应，不联网。原始响应和机器日志不入库。

`npm run test:ai-vault` 在既有独立测试库内使用合成材料和现有文献模板检查实际 Markdown/PDF 文件写入。它不调用真实 AI、不修改正式库，也不声称已完成真实桌面或 PDF.js 验收。

最低版本依据：已锁定 Obsidian 1.12.3 类型定义中 App.secretStorage、SecretStorage、SecretComponent.setValue/onChange 均标注 `@since 1.11.4`。尚未在 1.11.4 桌面实测。

## 来源与许可

保留原作者 Jinchao Huang（grozta）的 MIT LICENSE 和 manifest 署名。五源搜索参考 Apratim Rastogi 的 Paper Finder，保留 `src/paper-finder/LICENSE`；固定测试参考副本另附相同 MIT 许可。第三方库及传递依赖声明见 THIRD_PARTY_NOTICES.md。本项目 package 的 MIT 元数据与原 LICENSE 对齐，未变更作者身份。

本轮摘要修复结果见 `reports/ABSTRACT_TEST_REPORT.md`；此前基础版本结果见 `reports/OFFLINE_TEST_REPORT.md`，日常使用说明见 `STAGE2-ACCEPTANCE.md`。线上接口和桌面验收完成前，不把离线通过称为最终使用验收通过。
