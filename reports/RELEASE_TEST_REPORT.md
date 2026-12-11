# Scholar Folio 1.3.2 发布检查

发布日期：2026-12-11。版本不变，无新增业务功能。包含此前已实现的 AI 结构化总结、模型列表/连接测试及摘要获取修复。

## 验证范围

- 完整 170 项回归：原 142 项与摘要专项 28 项；无跳过、删除或降低标准。
- TypeScript 类型检查、生产构建、Lint 及独立依赖安装/构建验证；Lint 保留既有 49 条警告、0 错误。
- 原始摘要真实 20 篇样本及失败原因见 ABSTRACT_TEST_REPORT.md；真实 AI 服务和桌面 PDF.js 仍未验收，不能将模拟测试称为真实模型验证。
- 既有 17 项开发依赖安全告警（13 moderate、3 high、1 critical）尚未解决；本轮无依赖升级。

## 发布安全与可恢复性

在既有 lzhpay/obsidian-scholar-folio 的 main 上提交脱敏后的当前源码快照，保留原历史和历史 Release，不合入含本机信息的旧开发历史，不强制推送。作者署名、MIT 许可及 Paper Finder 归属保持。

只上传源码、测试、合成夹具、依赖锁定文件、说明及人工筛选的脱敏报告。排除私人配置、真实密钥、私人笔记/PDF、缓存、机器日志、测试库与安装备份。测试 PDF 使用源码合成或字节夹具，不包含论文文件。安装/测试脚本改用显式参数/环境变量及已有测试库标记，避免带出本机路径。原业务 src 文件与已验证 1.3.2 一致。

Release 按既有无 v 标签规范提供 main.js、manifest.json、styles.css、LICENSE、LICENSE.paper-finder、THIRD_PARTY_NOTICES.md 和 SHA256SUMS.txt。下载后与本地构建及安装产物逐文件 SHA-256 比较。正式升级仅更换插件运行文件与归属文件，配置保留；备份置于库外，不主动调用 AI 或修改已有论文/模板/Base。

硅基流动的公开文档提供 OpenAI-compatible /v1、GET /models 和 response_format json_object；协议与已实现客户端一致，但具体账户/模型仍应由用户主动测试，不读取密钥或代发付费总结。

后续维护可从公开仓库重新克隆并执行 npm ci、npm run typecheck、npm run build、npm test、npm run lint。历史 Release 与库外备份均可用于回滚。
