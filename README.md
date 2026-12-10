# Scholar Folio

Academic literature management and research knowledge organization for Obsidian.

用于 Obsidian 的文献检索、导入、阅读笔记、期刊指标和本地 PDF 管理。版本 **1.2.0**，插件 ID **scholar-folio**，最低 Obsidian **1.11.4**，目前仅支持桌面端。未提交 Obsidian 官方社区插件市场。

## 安装

### BRAT

1. 在 Obsidian 第三方插件中安装并启用 [BRAT](https://github.com/TfTHacker/obsidian42-brat)。
2. 打开 BRAT 设置，选择 **Add beta plugin**，输入仓库地址：
   https://github.com/lzhpay/obsidian-scholar-folio
3. 添加插件，然后在 **设置 → 第三方插件** 启用 **Scholar Folio**。

根目录 manifest.json 与正式 Release 的独立安装附件用于 BRAT 获取版本和安装文件。BRAT 实际安装和更新行为尚未在桌面实测。

### 手动安装

从 [Release 1.2.0](https://github.com/lzhpay/obsidian-scholar-folio/releases/tag/1.2.0) 下载 main.js、manifest.json、styles.css，以及 LICENSE、LICENSE.paper-finder 和 THIRD_PARTY_NOTICES.md，放入知识库的 .obsidian/plugins/scholar-folio/，重新加载 Obsidian 后启用。保留已有 data.json；不要从他人处复制配置或密钥。SHA256SUMS.txt 可用于核对附件哈希。也可使用 [最新版本下载页](https://github.com/lzhpay/obsidian-scholar-folio/releases/latest)。

从旧 Easy Paper 迁移时，先在知识库之外备份旧插件与启用/快捷键配置，保留模板和文献路径，避免新旧同时启用。可使用源码中的安装器：先运行全部开发检查，再传入现有库和外部备份目录；没有 --apply 时只显示计划。

```sh
node scripts/install-production.mjs --vault <existing-vault> --backup <private-backup-directory>
node scripts/install-production.mjs --vault <existing-vault> --backup <private-backup-directory> --apply
```

安装器原样复制原用户设置，不读取或输出其中密钥，不迁移文献、PDF、模板或 Base；不会覆盖新插件已有 data.json。

## 文献检索与导入

在设置中选择已经存在的论文、PDF 目录和可选模板，或主动选择创建默认目录。运行 **Scholar Folio：检索与导入文献**，输入标题、关键词、DOI 或 DOI URL，预览摘要、来源与重复标记，确认后导入。已入库文献直接打开，不重复创建。没有 DOI 的候选可浏览。

支持 OpenAlex、arXiv、INSPIRE-HEP、Crossref 和 Semantic Scholar，各源可独立开关；单个来源失败不丢弃其他结果。候选预览不查询 EasyScholar。创建笔记后，期刊指标查询与 PDF 处理独立执行，失败不阻止笔记保留。

## 五个命令

- **检索与导入文献**：统一检索、预览、确认导入。
- **更新当前文献信息**：选择论文元数据、期刊指标，默认均选中。
- **批量更新文献信息**：选择全部或仅缺失，确认范围和数量，显示进度与结果。
- **管理当前文献 PDF**：在线下载、关联本地 PDF、打开有效附件。
- **创建文献总表**：主动创建文献总表.base，已有文件只打开、不覆盖。

批量添加标签位于设置的高级工具中，执行前确认范围和数量。刷新保护个人阅读状态、主题、核心发现、研究思考、阅读日期、相关知识及正文。

旧合并命令不再重复注册。安装器将已知旧快捷键映射至新入口，合并相同绑定；原单功能快捷键会打开对应合并窗口。未知或批量标签快捷键保留配置并提示人工处理。原有 Base 视图标识保持兼容。

## EasyScholar

在插件设置中通过 Obsidian 密钥选择控件添加或选择 EasyScholar 密钥，配置只保存共享 SecretStorage 密钥 ID。旧版本明文密钥会由插件在本地迁移，成功后移除旧配置字段，失败保留原配置以供重试；不会覆盖不同的共享密钥。不要把密钥、配置文件或包含凭据的截图提交到 GitHub。

确认导入后自动补充 IF、JCR、中科院分区及各字段来源，期刊名未匹配时可用 ISSN 回退。未配置、未收录、限流或网络异常会提示并保留笔记和已有指标。不伪造结果或指标年份，没有可靠年份时留空。

请求按期刊合并，缓存 24 小时、最多 512 项，不同期刊请求启动间隔至少 550ms。显式刷新绕过缓存，失败不自动重试。请求期间修改 DOI、期刊、指标、密钥或卸载插件会阻止过期结果写回。

## PDF 管理

支持自动下载、询问后下载、不下载三种策略。仅保存通过 HTTP、内容类型与 PDF 结构检查的文件；不会覆盖已有同名附件，未取得有效文件不会写入本地链接。PDF 下载地址、原文详情页和本地 PDF 属性分别保留。

通过 **管理当前文献 PDF** 下载、选择库内本地 PDF 或打开已关联附件。正文嵌入默认关闭。插件管理的笔记和附件移动时同步关联，保护用户手动更改的链接。PDF++ 批注和真实阅读器行为尚未实测。

## 文献总表

启用 Obsidian Bases 核心插件后，主动运行 **创建文献总表**。启动和导入不自动创建 Base，也不改写已有筛选、分组和视图。支持论文表格与树形视图、排序、列显示、颜色和列宽。论文目录更名后，请自行核对已有 Base 的筛选。

## 自定义模板与属性

模板留空时使用内置中文阅读结构。选择已有 Markdown 模板后，每次导入读取最新内容，仅影响新笔记；模板应放在论文目录之外。变量包括 {{title}}、{{doi}}、{{authorsShort}}、{{year}}、{{venue}}、{{abstract}}、{{url}} 等，以设置中的清单为准。

默认中文属性包括类型、标题、状态、主题、期刊名称、作者、年份、IF、中科院分区、JCR、指标年份、DOI、原文链接、核心发现、研究思考、阅读日期、相关知识、PDF。保留原生 tags、ISSN、指标来源和 PDF 下载地址；出版社、引用次数和论文类型仅在新笔记模板明确要求时加入。笔记类型与论文类型含义不同。

支持英文和自定义映射，沿用已有别名，不写入重复的中英文属性。年份、IF、引用次数保持数字类型，未知数据留空。冲突属性、无效模板和不安全路径会阻止写入。已有笔记不会被自动批量迁移。

Markdown 与 PDF 命名模式分别设置，默认 {{title}}。非法文件名字符会安全替换，同名文件与已有附件不覆盖。

## 网络与隐私

启动和本地浏览不查询外部服务。主动检索会将查询词或标识符发送到启用的来源；导入和元数据刷新将 DOI 发往 OpenAlex、Crossref 或 arXiv。PDF 下载可能访问出版商和开放获取渠道。Unpaywall 仅在用户配置邮箱后使用，发送 DOI 和该邮箱；EasyScholar 仅在选择密钥后使用，发送期刊名或 ISSN 和密钥。

没有遥测，不上传阅读笔记正文，不执行远程代码。不要在本仓库提交 data.json、真实密钥、知识库内容或认证文件。

## 开发与测试

使用 Node.js 22.15+ 和 npm；CI 检查 Node 22/24。克隆本仓库后执行：

```sh
npm ci
npm run typecheck
npm run build
npm test
npm run lint
npm run prepare:release
```

完整回归为 **94 项**，含原有 78 项及最终工作流的 16 项；无需私人凭据、原开发目录或独立 Obsidian 测试库。使用 Obsidian/网络测试桩和真实 YAML、PDF 库。测试夹具采用通用模板及合成目录；Paper Finder 固定提交的原始对照源码及 SHA-256 provenance 随测试保留，没有跳过对照场景。

npm run verify:standalone 可将已跟踪源码导出到临时目录，独立安装依赖、类型检查、构建、运行 94 项回归和 Lint。可选的本地文件系统脚本必须显式提供 SCHOLAR_FOLIO_TEST_VAULT，目标库必须预先存在且含 .scholar-folio-test-vault 标记；它们不属于发布必要检查，不应指向正式知识库。

发布附件位于 dist/release-1.2.0。main.js 为生成文件，仅作为 Release 附件，不提交源码分支。手动触发的 Release 工作流生成供审核的草稿，不自动覆盖已经发布的附件。

开发依赖的未解决安全告警及适用范围见 [SECURITY.md](SECURITY.md)。真实学术接口、最低 Obsidian 版本和桌面交互仍需实际使用验证，离线通过不代表这些行为已实测。

## 开源许可与来源

基于 [Easy Paper](https://github.com/Grozta/easy-paper)，保留原作者 **Jinchao Huang（grozta）** 的 manifest 署名及 MIT LICENSE。本仓库维护与发布于 lzhpay/obsidian-scholar-folio。

多源检索参考 Apratim Rastogi 的 Paper Finder 搜索代码；以随附代码和许可证中记录的来源为准，保留 src/paper-finder/LICENSE 与根目录 LICENSE.paper-finder。测试对照源码固定于 32b68cc438315840fd7ba242c37bad92917ecb1a，原始字节及 MIT 许可随夹具分发。运行依赖与其他第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
