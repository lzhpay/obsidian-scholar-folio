# Scholar Folio 1.2.0 最终优化验证

本轮从 a14a99a / 1.1.0 开始。保留原 78 项测试，新增 16 项，完整结果为 94 通过、0 失败、0 跳过、0 取消、0 todo。类型检查和生产构建通过；Lint 为 0 错误、49 警告。正式安装仅复制插件构建产物、许可证及不解析的原配置文件；文件 SHA-256 由安装器逐项核对。安装结果与外部备份路径记录于 dist/production-backups 对应目录的 installation.json，不提交私人配置。

五个命令、确认后自动指标查询、指标/PDF 独立、缺密钥与查询异常、ISSN 回退、并发编辑保护、辅助属性、选择性更新、同刊请求合并、PDF 管理、标签确认、快捷键迁移和合成目录安装均有回归覆盖。没有在正式库中运行笔记写入测试。

标题与 DOI 原本共用导入器；修复响应解析对 SUCCESS 英文消息的过度限制，新增 ISSN 回退及明确失败提示，并将指标移至笔记创建后独立补充。未使用真实密钥，无法确定用户原论文的具体外部失败原因；未知指标年份保持空值。

真实学术接口、桌面重载、最低 Obsidian 版本、PDF++、名称与 ID 冲突联网核实仍未验证。独立环境构建的历史结果见下文，本轮未重新运行 npm ci 或独立测试库。

---

以下为 1.1.0 历史记录，不代表本轮当前版本或安装限制。

# 发布前接管与离线验收报告

日期：2026-12-09（Asia/Shanghai）。本轮起点 `stage-2 / bf375fd`，保留 Stage 1B `99b4f21`、Stage 2 `696c259` 的历史。插件版本保持 `1.1.0`，名称、ID、作者身份未改。最终本地提交见 `git log -1`；本报告随同提交，避免自引用提交哈希。

## 接管审核与修复

- 起始工作区为 8 个已跟踪文件修改及新增 `src/journal-metrics.ts`。接管代码已逐项审查，无整区回退。首轮实际测试为 66 通过、1 失败、0 跳过；不能沿用旧 67/67 报告。
- 保留指标解析、来源字段、单篇/批量刷新、缓存/请求合并、队列、SecretStorage、主动创建总表、默认目录按钮与非侵入式文件树联动等合理改动。
- 发现外部参考工程不存在则跳过排序对照的改动，已移除。把固定提交未改动的最小 9 个 TypeScript 文件及 MIT LICENSE 随测试归档，用 Git blob 提取原始字节并记录 SHA-256。原五源固定响应、完整对象等值、RRF 排序、元数据和源计数断言保留；Windows checkout 用 .gitattributes 保持哈希。无外部目录或 Git 历史依赖。
- 修复测试桩缺少 window 导致指标队列异常及原键盘确认回归失败；异步测试等待实际导入完成，保留调用/创建次数断言。桩的 SecretStorage 与真实 API 对齐，不再模拟不存在的 deleteSecret。
- 修复旧密钥迁移碰撞、已选密钥时未清除旧配置字段；不覆盖其他共享密钥，只有确认存储成功才持久化移除旧字段。迁移异常停止加载，原磁盘配置保留。只测试合成哨兵值，不读取实际密钥。
- 移除 SecretComponent 的文本输入兼容替身：最低版本已具备正式 API，桩也提供对应组件。保留 1.11.4：锁定的 Obsidian 1.12.3 d.ts 对 App.secretStorage、SecretStorage 及控件 setValue/onChange 均注明 @since 1.11.4；未宣称在最低版实机运行。
- 指标刷新在请求前检查所有属性别名冲突；卸载或密钥变化后废弃在途结果。未知年份不编造；完整替换时清除旧共同年份，部分数据保留旧字段及年份。指标来源分别记录，个人阅读属性和正文保护有测试。
- 恢复失效配置的启动提示；保留显式创建总表、不覆盖已有 Base。去除接管设置中未经确认的 Paper Quire 名称，继续使用原名称与稳定 ID。
- README 重写安装、模板、管理表、密钥、PDF、网络披露、开发/测试与许可；纠正虚构的已上架声明和自动生成固定 Base 说明。package LICENSE 从错误 0-BSD 对齐现有 MIT，保留原作者及 Paper Finder 归属。
- yaml 2.8.2 存在嵌套集合栈溢出审计告警，升级到 2.9.1 并更新锁文件/许可说明。固定 Obsidian 类型版本以提高可重复性。未重构既有大型 main.ts，避免无关变更。

本轮执行环境为 Windows、Node.js 26.14.0、npm 11.21.3；Node 22/24 的 CI 矩阵已配置，本机未实际执行该矩阵。

## 本轮实际验证

| 检查 | 结果 |
| --- | --- |
| npm run typecheck | 通过 |
| npm run build | 通过 |
| npm run lint | 0 错误、54 警告 |
| Stage 1 | 16 通过、0 失败/跳过 |
| Stage 1B | 10 通过、0 失败/跳过 |
| Stage 2 | 41 通过、0 失败/跳过 |
| 指标、密钥迁移、总表专项 | 11 通过、0 失败/跳过 |
| 合计 | 78 通过、0 失败、0 跳过、0 取消、0 todo |
| 新临时目录 npm ci/typecheck/build/test/lint | 全部通过，测试同为 78/78 |
| 测试库真实文件系统 | 7 项通过，网络及 Obsidian API 为桩 |
| 安装/Release 对比 | 6 个文件 SHA-256 与本轮产物一致 |
| npm audit --omit=dev | 0 告警 |
| 全依赖审计 | 17 项：13 moderate、3 high、1 critical，均在开发工具依赖树 |

新增专项覆盖：指标数值/分区/来源及个人字段、空/非法/429/异常结果保护、部分字段与年份、请求合并/缓存/强制刷新、批量去重和重入、队列间隔及失败恢复、查询期间 DOI/期刊/指标/密钥编辑、别名冲突和卸载、旧密钥碰撞/已选密钥/不落盘、迁移失败、主动 Base 创建和失效路径。

Lint 相对旧归档 64 警告：50 条相同，14 条消失，4 条新增均为接管新增提示中的 DOI/EasyScholar 大小写规则；无新增类型/未使用变量等警告，未为清零而大改 UI。17 项开发依赖告警未用强制跨版本升级掩盖；npm audit fix 在当前范围内未解决，不包含在 runtime bundle。

独立验证导出已跟踪源码和暂存新增文件到系统临时目录，不携带 .git、node_modules、私人库、凭据或旧机器日志。78 项必要测试不依赖固定盘符；两个本机测试库脚本单独保留固定目的地以防写错库。

最新本机证据位于忽略的 `reports/current-tests.txt`、`current-lint.json`、`current-standalone.json`、`current-audit-*.json`、`test-vault-installation.json`、`test-vault-integration.json`。既有机器日志从公开文件集合取消跟踪，磁盘原件保留。通用模板/Base 样本保留，来源清单移除私人绝对路径。对当前 69 个跟踪文件及 src/test/README/manifest/package 的全部分支历史做了常见令牌与私钥头模式扫描，未命中；此检查不能识别所有格式的凭据，也不代表全历史脱敏。历史提交仍包含旧机器报告与路径，未重写历史；未来公开完整 Git 历史前需另行审查/授权清理，不可据本轮工作树扫描宣称历史已脱敏。

## 发布文件、安装和边界

生产根文件 `main.js`；手动 Release 包 `dist/release-1.1.0/` 包含 main.js、manifest.json、styles.css、两份 LICENSE、THIRD_PARTY_NOTICES.md 与 SHA256SUMS.txt。安装到 `<existing-test-vault>/.obsidian/plugins/easy-paper-stage1/`，备份在 dist/installation-backup-*。安装器不读写 data.json，保留用户设置/笔记/模板/Base；磁盘验证另新建明确标记的合成测试样例，三份已有模板/Base 哈希不变。

桌面尝试通过 Obsidian URI 打开测试库时出现 Error 窗口。随后窗口读取被工具拒绝（Computer Use was not approved to use Obsidian），错误内容未知，没有继续操作。不能确认实际加载成功，也不能确认是插件错误。未运行真实学术接口、PDF 下载或真实 EasyScholar，没有私人密钥读取。桌面、最低版本、真实接口、重启、PDF++ 和 BRAT 仍待用户验收；步骤见 STAGE2-ACCEPTANCE.md。

不修改正式库，不修改系统/代理/ACL/工具配置，不上传 GitHub、不建仓库、不发布 Release。本轮仅本地提交，停在用户实际使用验收节点。

## 正式名称候选

| 名称 | ID 候选 | 理由 | 冲突核查 |
| --- | --- | --- | --- |
| Paper Quire | paper-quire | Quire 指书帖，表达文献组织和阅读积累，简短 | 待联网核实 |
| Scholar Folio | scholar-folio | 学术阅读与笔记汇集，适合长期知识管理 | 待联网核实 |
| Research Ledger | research-ledger | 突出研究资料、发现与思考的持续记录 | 待联网核实 |

已尝试官方社区目录和网页检索，当前无法获取可用结果；不能证明名称或 ID 无冲突。尚未应用任何候选，也未变更仓库名称。实际发布前须核对社区目录、GitHub、BRAT 及相关商标。
