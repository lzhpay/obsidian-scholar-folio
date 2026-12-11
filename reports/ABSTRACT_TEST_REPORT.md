# 摘要获取专项测试报告

版本：1.3.2。本地验证日期：2026-12-11（Asia/Shanghai）。不修改正式知识库，不上传 GitHub。

## 根因诊断

回归 DOI：10.1007/s10291-023-01572-9，题名 GNSS PPP-RTK: integrity monitoring method considering wrong ambiguity fixing。

真实初诊依次检查原始返回字段：OpenAlex HTTP 200、DOI/标题一致，但 abstract_inverted_index 为 null；Crossref HTTP 200、DOI/标题一致，但未提供 abstract；Semantic Scholar 初诊 HTTP 200，abstract 为 null；Springer 公开详情页 HTTP 200，citation_doi 与目标一致，具备完整标记的 Abstract 区段，清理后原始摘要 1505 字符。后续样本测试中 Semantic Scholar 返回 429，不能将两次不同时间结果混为一谈。

代码实际存在三处传递问题：

- fetchMetadata 在 OpenAlex 题录成功后立即返回，即使摘要为空也不会针对摘要回退。
- Crossref 元数据回退将 abstract 固定为 null，丢弃服务确实提供的摘要。
- 检索确认只将 DOI 传给创建笔记，候选摘要未继续传递。

EasyScholar 专供期刊评价指标；其密钥缺失不是上述摘要缺失的原因。没有读取、输出或使用私人密钥。

## 修改及保护

复用题录/已确认候选中的原始摘要，创建笔记后执行独立摘要任务；缺失时顺序 OpenAlex → Crossref → Semantic Scholar → DOI 核验出版商公开页面，成功即停止。已请求来源通过种子记录复用，预览不额外获取摘要。Crossref 支持 JATS/XML 清理，OpenAlex 检查倒排索引连续性和冲突。出版商只接收精确 DOI 元数据或匹配的结构化对象，不以引用列表中的 DOI、社交简介或通用描述判定论文摘要。

手动补缺失远程摘要失败时可检查明确关联的 PDF，仅提取前 3 页内 DOI 匹配、有摘要边界的原始文本。支持当前/批量补缺失及手动粘贴，复用既有更新命令；摘要选项和可选 AI 默认关闭。保留原 7 个稳定命令 ID，不新增命令面板入口。

已有非空摘要、阅读笔记、题录、状态及异步新增人工内容均受保护；常规元数据刷新也不再覆盖非空摘要属性。原 AI 总结模块和模板结构未改。通过 Frontmatter API 写属性、Vault.process 仅填既有空白章节；来源记录不伪称 AI 生成文本为原文。

请求按 DOI 合并、成功结果有界缓存，同主机串行并至少间隔 1.1 秒；429 遵守 Retry-After，401/403 冷却，不执行网页脚本、认证或验证码绕过。卸载阻止后续写入，底层 requestUrl 已发请求无法实际中断。

## 20 篇真实联网样本

2022—2026 年 PAR、PPP-RTK、模糊度固定完整性相关的目的性样本，每家出版商 5 篇，包含会议论文；不是随机样本，不代表总体覆盖率。公开样本元数据见 test/fixtures/abstracts/live-sample.json。真实请求时间约为北京时间 11:33—11:35；最终代码使用相同保存响应离线回放，无重复联网或真实 AI 请求。

| 来源 | 成功获取摘要 | 实际 HTTP 请求 | 其他情况 |
| --- | --- | --- | --- |
| OpenAlex | 12/20，60% | 20 | 8 篇无可用摘要 |
| Crossref | 6/20，30% | 20 | 14 篇无可用摘要 |
| Semantic Scholar | 0/1 实际请求 | 1 | 首次 429，19 篇因冷却未请求；无法评估覆盖率 |
| 出版商公开 HTML | 10/20，50% | 20 | Springer 5、MDPI 5；IEEE 202 空响应；Elsevier 为导航页 |
| 多源联合 | 15/20，75% | 见下文 | 较 OpenAlex 单源增加 3 篇，提升 15 个百分点 |

样本诊断为比较各源而主动检查全部四源，共 61 次真实 HTTP 请求。生产代码成功即停止；使用保存响应的顺序回放产生 44 次解析器请求调用，其中包括对预存限流/延期状态的回放，并不是另发 44 次真实请求；也不能把它等同于实际生产冷却后的网络请求数。最初根因诊断和样本筛选请求不包含在该 61 次之内。

| 出版商 | DOI | 联合命中来源 | 原始摘要字符数 |
| --- | --- | --- | --- |
| Springer Science and Business Media LLC | 10.1007/s10291-023-01572-9 | Publisher | 1505 |
| Springer Science and Business Media LLC | 10.1007/s10291-025-01827-7 | Publisher | 1778 |
| Springer Science and Business Media LLC | 10.1007/s10291-022-01279-3 | Publisher | 1213 |
| Springer Science and Business Media LLC | 10.1007/s10291-025-01992-9 | OpenAlex | 2109 |
| Springer Science and Business Media LLC | 10.1007/s10291-024-01682-y | OpenAlex | 1367 |
| IEEE | 10.1109/itoec57671.2023.10291718 | OpenAlex | 1050 |
| IEEE | 10.1109/plans53410.2023.10140117 | OpenAlex | 1229 |
| Institute of Electrical and Electronics Engineers (IEEE) | 10.1109/jsen.2025.3604798 | OpenAlex | 1891 |
| Institute of Electrical and Electronics Engineers (IEEE) | 10.1109/tvt.2025.3575584 | OpenAlex | 1637 |
| Institute of Electrical and Electronics Engineers (IEEE) | 10.1109/taes.2024.3360380 | OpenAlex | 1462 |
| Elsevier BV | 10.1016/j.asr.2026.01.099 | 未获取 | 0 |
| Elsevier BV | 10.1016/j.asr.2024.09.048 | 未获取 | 0 |
| Elsevier BV | 10.1016/j.asr.2025.09.014 | 未获取 | 0 |
| Elsevier BV | 10.1016/j.asr.2023.12.033 | 未获取 | 0 |
| Elsevier BV | 10.1016/j.asr.2025.07.040 | 未获取 | 0 |
| MDPI AG | 10.3390/atmos13071014 | OpenAlex | 2030 |
| MDPI AG | 10.3390/rs16152864 | OpenAlex | 1583 |
| MDPI AG | 10.3390/rs15112792 | OpenAlex | 2026 |
| MDPI AG | 10.3390/s25072200 | OpenAlex | 2109 |
| MDPI AG | 10.3390/electronics14132712 | OpenAlex | 1716 |

5 篇 Elsevier 未获取：OpenAlex 无倒排摘要、Crossref 无摘要，Semantic Scholar 冷却中；linkinghub 返回带 JavaScript/meta refresh 的导航页而非可核验的论文摘要。未执行令牌跳转脚本或绕过站点限制。IEEE 公开页 HTTP 202、响应为空，但这 5 篇由 OpenAlex 成功取得摘要。未失败重试轰炸服务。

## 内容质量与 AI 衔接

全部成功结果检查 DOI、来源、完整摘要区段和首尾内容，不把简介截断片段当原始摘要。7 篇同时有 OpenAlex 与出版商摘要的样本，按英文字母/数字分词、忽略大小写后的词集合 Jaccard 均为 1.0；6 篇同时有 Crossref 的样本也为 1.0。这个检查不能证明句序、标点或科学解释完全正确；倒排顺序另有合成测试覆盖。5 篇 IEEE 因公开页空响应，未完成独立出版商全文对照；不声称专家级内容准确性验收。

真实响应驱动生产包导入：20/20 创建笔记；15/15 取得摘要的文献触发原有自动 AI 路径，5 篇缺失摘要不发 AI 请求。这里 AI 服务使用合成 JSON 测试桩，真实 AI 请求 0 次，未读取私人 AI 凭据，不能据此声称真实服务或生成质量通过。

## 自动化及独立测试库

- 原 142 项回归原样保留；新增 28 项摘要专项，共 170/170，通过、跳过/取消/失败均 0。
- 类型检查、生产构建通过；Lint 0 错误、49 条既有警告，无新增模块警告。
- 独立 npm ci 仍报告既有 17 项开发工具依赖告警（13 moderate、3 high、1 critical），与此前报告一致。本轮依赖及锁定解析未变，未用强制升级消除告警，仍需后续维护处理。
- 独立导出源码，npm ci、类型检查、构建、170 项测试和 Lint 均通过，不依赖开发 node_modules 或测试库。
- 既有独立测试库 13 项合成材料磁盘检查通过，涵盖自动补摘要、手动粘贴、已有文献补充、人工保护、重复调用缓存、API 失败和原模型配置功能。模板、Base、启用配置与插件 data.json 哈希不变。
- 仅更新既有独立测试库运行文件，逐文件 SHA-256 一致；保留现有配置。没有新建独立库，没有修改正式知识库。

新增回归覆盖：真实问题流程的合成复现、逐源短路、身份错配、倒排损坏、JATS、嵌套网页区段、元数据/JSON-LD、片段/私网 URL 拒绝、检索候选复用、并发合并/主机串行、429/auth/网络异常、异步人工修改与 DOI/路径/映射变化、卸载、PDF 绑定与边界、手动粘贴、单篇/批量选择、EasyScholar/失效 PDF 目录独立性及常规刷新人工摘要保护。

## 复现与边界

运行 npm test、npm run typecheck、npm run build、npm run lint、npm run verify:standalone。可选 npm run test:ai-vault 仅操作既有测试库中的合成文件。npm run test:abstract-live 显式联网；node scripts/verify-abstract-live.mjs --replay 使用本机已有响应，无新网络请求。原始返回/诊断日志和完整论文摘要仅存于忽略目录，不随 Git 提交；公开夹具仅包含论文元数据。

尚未验证真实 AI 服务、Obsidian 桌面交互、桌面内置 PDF.js/扫描或复杂排版 PDF、实际服务账单与不同网络环境。Obsidian CLI 未启用，没有为此修改系统或应用配置。失败文献可粘贴本人有权取得的原始摘要，或关联合法 PDF 后手动补充。
