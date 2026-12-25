# dsh-prompt-optimizer 规格文档索引

> 状态：active（索引与三层权威口径；经仓库主人批准）
> 最后更新：2026-12-25
> 事实基准：基线 commit `4bc8624b2f72e7f44b286596262abc2434c0af32dd5b3479a5fcc90147083e73`（SHA-256，短哈希 `4bc8624`；全目录源码事实基准以此为单源，其余篇引用本文件），复核日期 2026-12-25
> 权威口径：本目录分三层——`active` 行为契约（权威，代码冲突须停下裁决）、`reference` 实现参考（随源码同步）、`archival` 历史留档（只读）；定义与冲突处理见 §1

本目录是 `dsh-prompt-optimizer` 插件的规格与设计文档，遵循 SDD（Spec-Driven Development，规格驱动开发）。**产品已进入实现阶段：实现位于 `src/`、`test/`。本目录按三层权威组织：`active` 行为契约（权威）、`reference` 实现参考（派生/机检）、`archival` 历史留档（只读）；三层定义与冲突处理见 §1。** 技术细节仅以伪代码、接口签名、数据结构描述、示例片段呈现，以「仅用于说明，不用于实现」为总标注口径（不逐处重复标注）。

## 1. 定位与权威关系

`docs/spec/` 按职责分三层权威；每篇页眉用 `> 状态：` 标明所属层级（`active` / `reference` / `archival`），并在页眉下方注明该篇内受人工裁决保护的章节与随源码同步的章节。

| 层级             | `status`    | 含义                                                                     | 篇目                                                                                 | 冲突时怎么办                                                                                                                     |
| ---------------- | ----------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 行为契约（权威） | `active`    | 经人类批准的用户可观测行为、约束、非目标与验收不变量                     | `00-overview.md`、`01-requirements.md`、`02-flows.md`                                | 代码与契约不一致时**停下报告并列证据**，由人类裁决「修代码」还是「更新契约」；不得静默用现状覆盖契约，也不得为迁就旧代码改写条款 |
| 实现参考（派生） | `reference` | 与源码一一对应的字段表、路由清单、文案表、错误码表、界面结构与样式约束等 | `03-data-model.md`、`04-api.md`、`05-templates.md`、`06-ui.md`、`07-security-nfr.md` | 源码与实现参考不一致：同 PR 判断并回写对齐；由既有 `check-spec-*` 与 `check-locale-keys` 机械校验                                |
| 历史留档（只读） | `archival`  | ADR 决策理由论证、已按基线复核的历史验收锚点、与源码同步的内置模板留档   | `08-acceptance.md`、`09-adr.md`、`templates/`                                        | 不改写历史论证，只追加实现注记或取代关系；与源码偏差写「实现注记」（`08-acceptance.md` §6 为例外，见下）                         |

- **不可协商安全约束**：`07-security-nfr.md` §2 鉴权与会话（fail-closed）、§4 输出处理（纯文本渲染）、§6 隐私与数据留存（不落盘承诺）与 `active` 层同等裁决——源码与其不一致时停下报告并列证据，由人类裁决，代理不得自行静默改写。其余 `reference` 段落随源码同步维护。
- **`08-acceptance.md` §6 豁免**：`08-acceptance.md` 整体为 `archival`，但其 §6「自动化覆盖绑定」是随测试演进的 `reference` 附录——测试文件改名、拆分或新增断言时允许在同 PR 更新 §6（对应下方 PR DoD 的 §6 同步要求）；§6 之外的 AC/TC 条目与历史论证仍按 `archival` 只追加实现注记或取代关系。
- **冲突处理规则**：
  - 当源码与 `reference` 层不一致：同 PR 判断并回写对齐。若回写会改动 `reference` 已有的规则表述，先核对 `08-acceptance.md` 中对应的 AC 与 §4 人工冒烟条目；冲突时按下面「`reference` 与 `archival` 验收条目冲突」处理。
  - 当源码与 `active` 层或 `07` 不可协商安全约束不一致：**停下报告并列证据**，由人类裁决是「修代码」还是「更新契约」，严禁代理自行静默改写 `active` 条款。
  - 当 `reference` 与 `archival` 验收条目（`08-acceptance.md` 的 AC/TC 与 §4 人工冒烟）冲突：验收条目是验收契约，按上一条处理；`archival` 只读，偏差写「实现注记」或取代关系。
- **需求文档**：`docs/spec/` 是唯一需求文档来源，条目需求以 `01-requirements.md` 的 FR/NFR 编号为准（`active` 行为契约）；旧的独立需求文档与配套的需求门禁脚本已移除。
- **已知缺口与待确认**：未定项与假设写在 `00-overview.md` §8（`A-xx`）与 `01-requirements.md` §5（`Q-xx`）；待确认项不假装已定；残余缺口与待确认事项只写进受影响篇并标待确认。
- **历史留档**：`09-adr.md` 的 ADR 决策理由与 `08-acceptance.md` 的历史验收记录不改写，只追加实现注记或取代关系（`08-acceptance.md` §6 为例外，见上）。

## 2. 文档清单

| 编号 | 文档                                           | 定位                                          | 主要内容                                                                                                                 |
| ---- | ---------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| —    | [`README.md`](README.md)                       | `active`·索引与权威口径                       | 定位与权威关系、文档清单、阅读顺序、编号规则、覆盖矩阵、维护责任与触发矩阵、变更记录                                     |
| 00   | [`00-overview.md`](00-overview.md)             | `active`·行为契约                             | 目标、运行环境、范围、不做清单、术语表、与上游关系、关键假设、变更记录                                                   |
| 01   | [`01-requirements.md`](01-requirements.md)     | `active`·行为契约（FR 为历史编号）            | 用户故事、FR/NFR、优先级、待确认业务规则、漂移收敛记录                                                                   |
| 02   | [`02-flows.md`](02-flows.md)                   | `active`·行为契约                             | 状态定义、主/自动开始/停止/继续优化/替换/关闭流程、TM-01..TM-44 状态迁移表、异常边界                                     |
| 03   | [`03-data-model.md`](03-data-model.md)         | `reference`·实现参考                          | 配置项、客户端 CardState/PendingRun/DraftSnapshot、渲染视图模型、SSE 帧、错误码、数据契约                                |
| 04   | [`04-api.md`](04-api.md)                       | `reference`·实现参考                          | 通用约定、`/templates` `/optimize` `/reload` 路由、错误模型、工具契约、Config、包与宿主接口                              |
| 05   | [`05-templates.md`](05-templates.md)           | `reference`·实现参考（模板正文为 `archival`） | 模板数据模型与归一化、内置清单、变量与渲染、双语策略、用户模板加载/校验、许可隔离                                        |
| —    | [`templates/`](templates/) 下 7 份内置模板正文 | `archival`·历史留档（与源码逐字同步）         | `user-basic` `user-pro` `user-plan` `system-basic` `system-format` `system-analytical` `iterate-general`                 |
| 06   | [`06-ui.md`](06-ui.md)                         | `reference`·实现参考                          | 入口、卡片布局、状态按钮矩阵、三区、键盘焦点、文案表、样式约束、模板选择、设置页、响应式、国际化、继续优化界面、单源索引 |
| 07   | [`07-security-nfr.md`](07-security-nfr.md)     | `reference`·实现参考（§2/§4/§6 不可协商）     | 信任模型、鉴权、输入限额、输出处理、Prompt Injection 防护、隐私、许可隔离、错误边界、性能、日志、威胁清单、与 NFR 对应   |
| 08   | [`08-acceptance.md`](08-acceptance.md)         | `archival`·历史验收留档（已按基线复核）       | AC/TC 回归锚点、历史需求可追溯矩阵、人工冒烟清单、判定规则、§6 自动化覆盖绑定（`reference` 附录）                        |
| 09   | [`09-adr.md`](09-adr.md)                       | `archival`·历史决策留档（含实现注记）         | ADR-001…ADR-013 的决策理由、状态与取代关系、实现注记                                                                     |

> 说明：`templates/` 下 7 份模板正文的正文代码块（中英各 system/user）与源码 `src/server/builtin-templates.ts` 逐字同步，由 `test/templates-sync.test.ts` 校验（只验 id 清单、4 个正文代码块文本与 `system`/`user` 角色顺序，不验页眉、标题、mode 与变量表）；它们的页眉标为 `archival`（历史留档，只读）。

## 3. 阅读顺序

1. **先读 [`01-requirements.md`](01-requirements.md)**：`active` 行为契约（权威）；代码与契约冲突时停下报告由人类裁决，不得静默用现状覆盖契约。
2. [`00-overview.md`](00-overview.md)：`active` 行为契约——范围、术语表（区域头、优化组、版本条、`draftChanged` 等）与关键假设。
3. [`06-ui.md`](06-ui.md)：`reference` 实现参考——客户端界面的稳定结构、交互不变量、文案表与样式约束；改 `src/client/**` 前必读。
4. [`01-requirements.md`](01-requirements.md) → [`02-flows.md`](02-flows.md) → [`03-data-model.md`](03-data-model.md) → [`04-api.md`](04-api.md)：从 FR 条目（`active`）到状态机（`active`）、数据结构与 HTTP/工具契约（`reference`）。
5. [`05-templates.md`](05-templates.md) 与 `templates/`：模板数据模型与渲染规则（`reference`）及 7 份内置正文（`archival`）。
6. [`07-security-nfr.md`](07-security-nfr.md)：`reference` 实现参考——鉴权、限额、隐私、日志、错误边界与性能；§2、§4、§6 为不可协商安全约束。
7. [`08-acceptance.md`](08-acceptance.md)：`archival` 历史 AC/TC 回归锚点；自动化覆盖是否成立以 §6 为准。
8. [`09-adr.md`](09-adr.md)：`archival` 历史决策理由（编号作引用锚点，不作启动闸门）。

## 4. 编号规则

| 前缀      | 含义                                       | 定义位置                                          | 规则与约束                                                                                                                                               |
| --------- | ------------------------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `US-xx`   | 用户故事                                   | `01-requirements.md` §1                           | 历史编号，只增不复用                                                                                                                                     |
| `FR-xx`   | 功能需求（live 43 条）                     | `01-requirements.md` §2                           | `active` 行为契约；编号只增不复用、不重编号；`FR-34` 为已移除占位                                                                                        |
| `NFR-xx`  | 非功能需求（NFR-01…14）                    | `01-requirements.md` §3、`07-security-nfr.md` §12 | `active` 行为契约（`01`）；编号只增不复用                                                                                                                |
| `S-xx`    | 场景/范围条目                              | `00-overview.md` §3                               | `active` 行为契约；`00` S-09 的「N 个错误码」计数由 `scripts/check-spec-errors.mjs` 校验（只验项数与 `03`/`04` 错误码表行数，不验 S-xx 与 `E_*` 的映射） |
| `D-xx`    | 决策与不做项                               | `00-overview.md` §3–§4                            | 历史编号，不复用                                                                                                                                         |
| `AC-xx`   | 验收标准                                   | `08-acceptance.md` §1                             | 历史验收锚点，只增不复用；覆盖结论以 §6 为准                                                                                                             |
| `TC-xx`   | 测试用例                                   | `08-acceptance.md` §2                             | 历史测试锚点，只增不复用                                                                                                                                 |
| `TM-xx`   | 状态迁移（TM-01..TM-44）                   | `02-flows.md` §8                                  | 起始/终止相位词表由 `scripts/check-spec-card-transitions.mjs` 比对（词表级）                                                                             |
| `ADR-xxx` | 架构决策记录                               | `09-adr.md`                                       | 编号一经分配不复用；决策理由不改写，偏差只写「实现注记」                                                                                                 |
| `A-xx`    | 未定项与技术假设                           | `00-overview.md` §8                               | 原 `OQ-xx` 台账中仍有效的条目并入 §8；已定项写明口径，关闭不改号                                                                                         |
| `Q-xx`    | 待确认业务规则                             | `01-requirements.md` §5                           | 原 `OQ-xx` 中涉及业务口径的条目并入此处                                                                                                                  |
| `E-xx`    | 异常与边界场景                             | `02-flows.md` §9                                  | 与 `E_*` 错误码区分：`E-xx` 是场景，`E_*` 是错误码                                                                                                       |
| `E_*`     | 错误码（如 `E_ABORTED`、`E_MODEL_FAILED`） | `03-data-model.md` §5、`04-api.md` §6             | 与源码 `ERROR_CODES` 的码集合由 `scripts/check-spec-errors.mjs` 比对                                                                                     |
| `AUD-xx`  | 历史盲审核编号                             | 本文件 §8 变更记录                                | 2026-12-25 起统一加 `AUD-` 前缀，避免与 `00-overview.md` §3 的 `S-xx` 场景号重号                                                                         |

> 表内伪代码与字段清单为说明性描述，不用于实现。

## 5. 覆盖矩阵（主题域 → 规格文档 → 事实源与自动化锚点）

| 主题域                                   | 主文档与章节                                                                          | 事实源（基线源码/locale）                                                                                                                                                                                   | 自动化锚点                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 入口按钮、打开与空输入、卡片关闭         | `06-ui.md` §1–§2；`02-flows.md` §2、§7；`01-requirements.md` FR-01…FR-04              | `src/client/EntryButton.tsx`、`src/client/index.tsx`、`src/client/Card.tsx`、`src/client/card/focus.ts`                                                                                                     | `test/card-render.test.ts`、`test/card.test.ts`、`test/card-layout.test.ts`                                                                            |
| 模板数据模型、加载、校验、渲染、内置正文 | `05-templates.md`；`templates/`；`04-api.md` §3、§5；`03-data-model.md` §1            | `src/server/template-library.ts`、`src/server/template-parse.ts`、`src/server/builtin-templates.ts`、`src/server/template-provider.ts`、`src/server/templates.ts`（渲染与语言选择）、`src/shared/render.ts` | `test/template-library.test.ts`、`test/template-parse.test.ts`、`test/template-provider.test.ts`、`test/templates-sync.test.ts`、`test/render.test.ts` |
| 优化触发、SSE 流式、停止与错误映射       | `02-flows.md` §1、§3、§4、§8、§9；`04-api.md` §4、§6、§7；`03-data-model.md` §4–§5    | `src/shared/card.ts`、`src/shared/api.ts`、`src/shared/errors.ts`、`src/shared/sse.ts`、`src/server/routes.ts`、`src/server/sse-writer.ts`、`src/server/pipeline.ts`                                        | `test/card.test.ts`、`test/routes.test.ts`、`test/sse.test.ts`、`test/sse-writer.test.ts`、`test/optimize.test.ts`                                     |
| 优化方向与继续优化（迭代模板、模态框）   | `06-ui.md` §14；`02-flows.md` §5.2；`01-requirements.md` FR-43                        | `src/client/card/IterateModal.tsx`、`src/client/card/card-view.ts`、`src/client/Card.tsx`                                                                                                                   | `test/card-view.test.ts`、`test/card-render.test.ts`、`test/card.test.ts`                                                                              |
| 原始提示词、本次结果、版本链、就地编辑   | `06-ui.md` §4、§10；`02-flows.md` §5、§10；`01-requirements.md` FR-44…FR-45           | `src/client/Card.tsx`、`src/client/card/OptRegion.tsx`、`src/client/card/OriginalBlock.tsx`、`src/client/card/VersionChips.tsx`、`src/client/card/Region.tsx`                                               | `test/card-render.test.ts`、`test/card-view.test.ts`、`test/result-actions.test.ts`                                                                    |
| 历史优化（折叠、切换版本、恢复为当前）   | `06-ui.md` §4.3；`02-flows.md` §5.1；`01-requirements.md` FR-45                       | `src/client/Card.tsx`、`src/client/card/HistoryRegion.tsx`、`src/client/card/VersionChips.tsx`、`src/shared/card.ts`                                                                                        | `test/card-render.test.ts`、`test/card.test.ts`                                                                                                        |
| 复制、替换回输入框、`draftChanged` 确认  | `02-flows.md` §6；`06-ui.md` §4；`01-requirements.md` FR-39                           | `src/client/Card.tsx`、`src/client/card/clipboard.ts`、`src/client/card/result-actions.ts`、`src/client/card/use-flash.ts`                                                                                  | `test/card.test.ts`、`test/result-actions.test.ts`、`test/use-flash.test.ts`                                                                           |
| 配置项、设置页、`/reload`                | `06-ui.md` §11；`03-data-model.md` §1；`04-api.md` §5、§8；`01-requirements.md` FR-24 | `src/shared/config.ts`、`src/index.ts`、`src/client/ConfigForm.tsx`、`src/client/config-ops.ts`                                                                                                             | `test/config-form.test.ts`、`test/config-ops.test.ts`、`test/index.test.ts`、`scripts/check-spec-config.mjs`                                           |
| 错误码、错误模型、文案键                 | `03-data-model.md` §5；`04-api.md` §6；`06-ui.md` §7、§13；`07-security-nfr.md` §8    | `src/shared/errors.ts`、`locale/zh.json`、`locale/en.json`、`src/client/card/use-card-run.ts`                                                                                                               | `scripts/check-spec-errors.mjs`、`scripts/check-locale-keys.mjs`、`test/locale.test.ts`、`test/client-api.test.ts`                                     |
| 安全、隐私、日志、性能与错误边界         | `07-security-nfr.md`；`08-acceptance.md` §6                                           | `src/client/ErrorBoundary.tsx`、`src/server/http.ts`、`src/server/host.ts`、`src/server/tool.ts`、`src/server/tool-host.ts`                                                                                 | `test/tool.test.ts`、`test/tool-host.test.ts`、`test/index.test.ts`                                                                                    |
| 宿主接口、包清单、模型工具契约           | `04-api.md` §7、§9、§10；`00-overview.md` §2、§8                                      | `src/server/host.ts`、`src/server/tool.ts`、`src/server/tool-host.ts`、`package.json`、`cordis.patch.yml`                                                                                                   | `scripts/check-spec-host-deps.mjs`、`scripts/check-host-deps.mjs`、`scripts/check-peers.mjs`、`test/host-smoke-assert.test.ts`                         |
| 界面样式、响应式、三区视觉不变量         | `06-ui.md` §5、§8、§12；`09-adr.md` ADR-013（含实现注记）                             | `src/client/styles.ts`、`src/client/card/Region.tsx`、`src/client/card-layout.ts`                                                                                                                           | `scripts/check-styles-spec.mjs`、`scripts/check-styles-indent.mjs`、`test/card-layout.test.ts`、`test/ui-probe-assert.test.ts`                         |
| 语言与文案键                             | `06-ui.md` §7、§13；`01-requirements.md` FR-25                                        | `locale/zh.json`、`locale/en.json`、`src/client/locale.ts`、`src/client/api.ts`                                                                                                                             | `test/locale.test.ts`、`test/ui-language-assert.test.ts`、`scripts/ui-language-probe.mjs`（`verify:ui` 探针）                                          |
| 验收与自动化覆盖绑定                     | `08-acceptance.md` §3、§6                                                             | `test/*.test.ts`                                                                                                                                                                                            | `pnpm run verify:full`（`verify` + `probe:quality`）                                                                                                   |
| 漂移收敛与维护触发                       | 本文件 §6                                                                             | 基线 `4bc8624` 的源码、locale、测试                                                                                                                                                                         | `pnpm run lint` 中的 `scripts/check-spec-*.mjs` 系列                                                                                                   |

## 6. 维护责任与触发矩阵

| 触发变更                                   | 必须同步的规格文档                                                                               | 门禁/验证                                                                                                                            | 责任人                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| 卡片交互、状态机、相位迁移、版本链         | `06-ui.md` §3–§4；`02-flows.md` §8 的 TM 行；`03-data-model.md` §2；`01-requirements.md` 对应 FR | `scripts/check-spec-card-state.mjs`、`scripts/check-spec-card-transitions.mjs`、`scripts/check-spec-tables.mjs`、`test/card.test.ts` | 变更作者回写；Spec 评审复核              |
| HTTP 路由、请求/响应字段、SSE 帧、错误码   | `04-api.md` §3–§6；`03-data-model.md` §4–§5；`00-overview.md` S-09；`01-requirements.md` FR-27   | `scripts/check-spec-errors.mjs`、`test/routes.test.ts`、`test/sse.test.ts`、`test/client-api.test.ts`                                | 变更作者回写                             |
| 配置项增删改名                             | `03-data-model.md` §1；`01-requirements.md` FR-24；`06-ui.md` §11；`04-api.md` §8                | `scripts/check-spec-config.mjs`、`scripts/check-docs-counts.mjs`、`test/config-form.test.ts`                                         | 变更作者回写                             |
| 模板数据模型、内置模板正文、用户模板加载   | `05-templates.md`；`templates/<id>.md`；`04-api.md` §3、§5                                       | `test/templates-sync.test.ts`、`test/template-library.test.ts`、`test/template-parse.test.ts`、`scripts/check-spec-paths.mjs`        | 变更作者回写；模板正文与源码同一变更     |
| 文案键增删改、双语值                       | `06-ui.md` §7 文案表；`locale/zh.json`、`locale/en.json`                                         | `scripts/check-locale-keys.mjs`、`test/locale.test.ts`、`scripts/check-styles-indent.mjs`                                            | 变更作者回写                             |
| 样式类名、尺寸、锚点、响应式断点           | `06-ui.md` §5、§8、§12；`09-adr.md` 对应 ADR 的实现注记                                          | `scripts/check-styles-spec.mjs`、`scripts/check-probe-selectors.mjs`、`pnpm run verify:ui`（涉及 `src/client/**` 时）                | 变更作者回写；UI 探针证据同步            |
| 宿主接口、peer 依赖、包清单                | `04-api.md` §9–§10；`00-overview.md` §2；`07-security-nfr.md` 相关条目                           | `scripts/check-spec-host-deps.mjs`、`scripts/check-host-deps.mjs`、`scripts/check-peers.mjs`                                         | 变更作者回写                             |
| 行为契约变化                               | 先经人类确认口径，再改 `active` 对应篇并同步受影响篇                                             | `pnpm run verify:full`                                                                                                               | 需求所有者定口径；文档维护者回写规格     |
| 发现实现缺口、文案与行为不符、源码陈旧注释 | 不改源码；把缺口写进受影响篇并标待确认（残余缺口不再单设台账）                                   | `pnpm run lint`（`check-spec-paths` 等）；缺口修复后同一变更撤销待确认                                                               | 发现者登记；后续实现任务修复             |
| 规格结构、索引、跨文档一致性               | 本文件；必要时跨文档小修                                                                         | `pnpm run format:md -- <files>`、`pnpm run verify:full`                                                                              | 文档维护者维护索引；captain/独立评审复核 |
| 合并/发布前                                | 全部受影响文档                                                                                   | `pnpm run format:all` 后 `pnpm run verify:full`                                                                                      | 变更作者；CI `quality` job               |

**维护原则**：

- 三层权威：`active` 行为契约是权威，代码冲突停下裁决；`reference` 实现参考随源码同 PR 同步；`archival` 历史留档只追加注记、不改写。
- 稳定 ID：只增不复用、不重编号；删除只在变更记录写「xxx 移除」。
- 行为改动同一变更内更新规格与验收锚点；符号改名或移动时同步单源引用。
- 已移除行为不留正文，只在变更记录保留历史。
- 发现实现与 `active` 契约冲突时停下报告并列证据，由人类裁决；`reference` 层随源码回写；疑似问题按现状记录并标待确认。
- 未关闭项（`A-xx`、`Q-xx`）不得静默删除；关闭须给证据、日期与关闭人。

### PR 完成定义（DoD）

- 涉及行为、接口字段、错误码、配置项、文案或样式的改动，必须在同一 PR 同步对应主规格文档与 `08-acceptance.md` §6 验收绑定（§6 为随测试演进的 `reference` 附录，见 §1）；否则评审阻塞。
- 新增或修改 `docs/spec/templates/*.md` 元数据或增删模板时，由变更作者同步 `05-templates.md` 与 `test/templates-sync.test.ts`。
- 跨文档改名或删除编号时，须扫全 `docs/spec/**/*.md`（含 `templates/`）；改写规格规则前先 `rg` 全文件搜同一规则的同义短语（如「不渲染」「动作按钮」「渲染并禁用」「disabled」），把散落的复述收敛回单一事实源，其他位置改为「见 §x」。

### 单一事实源归属表

为收敛跨文档重复真相（AUD-S-02），下列核心主题只在一个主文档定义正文；其余处若为 `check-spec-*` 门禁要求的镜像表则注明“镜像同步”，否则只保留一句摘要与链接：

| 主题                         | 唯一权威主文档                              | 受门禁守护的镜像位置                                                                                                | 其他文档写法            |
| ---------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 需求 ID 与优先级             | `01-requirements.md`                        | —                                                                                                                   | 链接 `FR-xx` / `NFR-xx` |
| 状态迁移与异常边界           | `02-flows.md` §8–§9                         | `scripts/check-spec-card-transitions.mjs`（仅相位词表）                                                             | 链接 `TM-xx` / `E-xx`   |
| 配置项与状态模型             | `03-data-model.md` §1–§2                    | `check-spec-config.mjs`、`check-spec-card-state.mjs`                                                                | 摘要 + 链接             |
| HTTP 字段、SSE 帧与错误码    | `04-api.md` §3–§6                           | `03-data-model.md` §5 错误码表（镜像同步）；`check-spec-errors.mjs`（项数与码名集合）                               | 摘要 + 链接             |
| 模板结构、变量与安全拦截     | `05-templates.md`                           | `test/templates-sync.test.ts`（仅内置 7 模板正文代码块）；`test/template-parse.test.ts`（加载期 `system` 变量拦截） | 摘要 + 链接             |
| UI 布局、阈值与双语文案      | `06-ui.md` §2–§8                            | `check-locale-keys.mjs`、`check-styles-spec.mjs`                                                                    | 摘要 + 链接             |
| 安全隐私、性能目标与许可隔离 | `07-security-nfr.md`                        | —                                                                                                                   | 摘要 + 链接             |
| Node 与 peer 版本矩阵        | `package.json`（文档主述 `04-api.md` §9.1） | `check-spec-host-deps.mjs`                                                                                          | 摘要 + 链接             |

### 门禁覆盖边界（验什么 / 不验什么）

以下列出各 `check-spec-*` 与 `check-locale-keys` 门禁的机械边界，避免将“门禁绿灯”误读为“全量规格一致”：

| 门禁脚本                                  | 验什么                                                                                                                                                                                                                  | 不验什么                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `scripts/check-spec-paths.mjs`            | `docs/spec/**/*.md`（含 `templates/`）、`AGENTS.md` 与 `docs/agents/**/*.md` 中 `src/`、`test/`、`scripts/` 路径真实存在（含命令字符串内路径），以及代理文档中的 `docs/spec/`（或已知规格文件名）`§N` / `§N.M` 章节引用 | 不验非规格裸文件名章节引用、`docs/` 源码路径、仓外宿主源码路径与行号内容 |
| `scripts/check-spec-config.mjs`           | `CONFIG_KEYS` 键集合在 `03` §1、`01` FR-24、`06` §11 的一致性                                                                                                                                                           | 不验默认值语义、UI 提示文案与保存期校验逻辑                              |
| `scripts/check-spec-errors.mjs`           | 错误码项数 `N` 与具体 `E_*` 码名集合（`03` §5、`04` §6、`00`/`01`）对齐 `ERROR_CODES`                                                                                                                                   | 不验 HTTP 状态码映射与 locale 文案键                                     |
| `scripts/check-spec-card-state.mjs`       | `CardState` / `PendingRun` / `DraftSnapshot` 字段与 `CardPhase` 对齐 `src/shared/card.ts`                                                                                                                               | 不验 `OptimizeRequestBody`、`ResultVersion`、`OptimizationGroup`         |
| `scripts/check-spec-card-transitions.mjs` | 6 个相位词表在 `02` §8 与 `src/shared/card.ts` 对得上                                                                                                                                                                   | 不验具体事件迁移条件、副作用与异常分支                                   |
| `scripts/check-locale-keys.mjs`           | 词典键登记、中英双语值与 `06` §7 一致、无死键、`t()` 字面量键存在                                                                                                                                                       | 不验动态拼接键、跨键语义与文案是否符合实际交互                           |
| `scripts/check-spec-tables.mjs`           | Markdown 表格无孤儿表头、无空行截断、列数一致、无同按钮主次矛盾                                                                                                                                                         | 不验单元格内容准确性与跨表一致性                                         |
| `scripts/check-spec-host-deps.mjs`        | Node 范围与 5 个 peer 版本矩阵对齐 `package.json`                                                                                                                                                                       | 不验宿主运行期 API 签名变化                                              |

## 7. 写作约定

- 规格只描述可验证的行为、结构与契约；实现片段标注「仅用于说明，不用于实现」。
- 引用仓库路径用反引号包裹，且必须真实存在（`scripts/check-spec-paths.mjs` 校验 `docs/spec/**/*.md`（含 `templates/`）、`AGENTS.md` 与 `docs/agents/**/*.md` 中的 `src/`、`test/`、`scripts/` 路径，并校验代理文档指向 `docs/spec/` 的 `§N` / `§N.M` 章节引用；带 `:行号` 后缀会被剥离后校验）。
- Markdown 表格必须有数据行、不得被空行截断（`scripts/check-spec-tables.mjs`）；表格单元格内的竖线需转义或改写。
- 历史编号（FR/NFR/AC/TC/T/R）只作锚点；历史论证不改写，与当前实现的偏差写「实现注记」。
- 现行行为契约只写 `docs/spec/`（`01-requirements.md` 的 `active` 条目）；需求来源不再散落他处。
- 规格 Markdown 只由 `pnpm run format:md` 排版（Prettier 忽略文档）；改完先格式化再跑门禁。

## 8. 变更记录

| 日期       | 变更                                                                                                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-17 | 初版索引：文档清单、阅读顺序、编号规则、写作约定、需求基准与相关材料                                                                                                                                                                                                                               |
| 2026-12-23 | 基线 `d2a3dae` 全量漂移收敛：重写本索引（定位与权威关系、文档清单、阅读顺序、编号规则、覆盖矩阵、维护责任与触发矩阵、变更记录）；00–09 共 10 篇与 `templates/` 7 份按源码回写；跨文档统一 `draftChanged` 口径、历史区开合不重置、优化区静态标题行、04 章节顺序与 ADR 实现注记                      |
| 2026-12-23 | 删除独立漂移台账与开放问题台账、单次任务规格目录 docs/specs/ 与 `09-plan.md`；`10-adr.md` 重命名为 `09-adr.md`；本索引同步收敛（文档清单、阅读顺序、编号规则、覆盖矩阵、维护矩阵），残余缺口与待确认事项就地写进受影响篇                                                                           |
| 2026-12-24 | 按 docs/spec 审核报告 44 条与 T-01…T-10 裁决全量收敛：README 权威口径统一（条目需求来源/实现参考，行为事实以当前源码、运行期与测试为准）、TM 编号到 TM-34、FR/NFR 编号表合并、过期份数与角色名；00–09 与 templates 逐条回写漂移（含「需求 §x」重定位）                                             |
| 2026-12-24 | 统一 B-01…B-04 四组阻塞级口径冲突：对齐 `E_ABORTED` 兜底展示、`prompt` 前后端计长差异、`defaultTemplateId` 保存期校验与 `08` §5 阻塞判定，同步 `GLOSSARY.md`「错误码」条目（仅改文档，不改 `src/`/`test/`，不新增 ADR）                                                                            |
| 2026-12-24 | 修正 B-05 与 M-01…M-04：同步 3 条 `locale` 文案与 `06-ui.md` §7，修正 `04-api.md` 响应/错误/伪代码示例与 `version` 说明、`03-data-model.md` `stream?: boolean`、`05-templates.md` 护栏句与 `## 3. English body` 标题号（不改 `src/`/`test/`）                                                      |
| 2026-12-24 | 清理失效/错指引用并核验基线哈希（M-05、M-07、M-09…M-12）：标注 SHA-256 基线 commit，移除 docs/specs/ 残留反引号、`US-01/08` 中 `FR-34`、`08` §6 中 `AC-49`，修正 `02` `FR-02`/`TM-16`/E-05/E-15、`06` §14 限定语、`07` §7 语病、`09` ADR-008/011/012 历史引用（不改 `src/`/`test/`）               |
| 2026-12-24 | 量化不可判定条款并拆分快照（B-06…B-08、M-06、M-08）：量化 toast/flash/触达区/跨相位布局阈值，修正 `AC-03`/`TC-20` 对齐 `computeLayout`，明确 `direction` UTF-16 `maxLength` 限制，校准 `06` §8 与 `GLOSSARY.md`「区域头」/「探针锚点」，以 `【当前实现限制】` 显式分层（不改 `src/`/`test/`）      |
| 2026-12-24 | 补齐高风险沉默区与零守护门禁（AUD-S-01、AUD-S-03、AUD-S-05）：`parseTemplate` 加载期拦截 `system` 消息引用用户变量，`check-spec-paths.mjs` 扩大扫描 `docs/spec/templates/*.md`，补 `ErrorBoundary`/`trapTabFocus`/`icon.png`/128 KiB 单测，补充 `04` §5.3 `/reload` 失败表并更新 `05`/`07`/`08` §6 |
| 2026-12-24 | 收口 AUD-S-08/AUD-S-04/AUD-S-07 与沉默区尾项：`README.md` §6 补门禁覆盖边界表与 PR DoD；`00`/`01` 补历史空号说明；`08` §2.3 补 TC 类别列；`09` ADR-001 标注仓外包名与版本；`04`/`02`/`07` 补未知字段、`502`/`499` 分叉、异常输出、压测规模与评测夹具脱敏条款                                       |
| 2026-12-24 | 收敛 AUD-S-02 重复事实源与评审检查项：`README.md` §6 增设单一事实源归属表；`docs/agents/code-review.md` Spec 轴增加「是否新增无门禁守护的重复真相」必查项                                                                                                                                          |
| 2026-12-24 | 锁定上游参照 tag 并量化模板查重判据（AUD-S-09、AUD-S-06）：`00` §7 改为 `v2.18.0`（移除 `develop` 分支引用）；`07` §7 明确去空白/标点后连续 ≥20 汉字或 ≥12 英文词即判定雷同，结果记入 PR 描述                                                                                                      |
| 2026-12-24 | 调整 `NFR-10` 体积阈值口径：`dist/*.js` 运行时产物合计 ≤ 256 KiB（不含 `.d.ts`），并在 `scripts/build.mjs` 接入构建期自动校验，同步 `01`/`07`/`08`                                                                                                                                                 |
| 2026-12-24 | 重定三层权威边界：`README.md` 明确 `active` 行为契约 / `reference` 实现参考 / `archival` 历史留档及冲突处理规则；`00`–`09` 与 `templates/` 页眉状态改为三档并标注受人工裁决章节；`AGENTS.md` 导航句同步；`09-adr.md` ADR-001 追加 dsh 0.3.x 基线复核实现注记（仅文档）                             |
| 2026-12-25 | 批次 5 收口盲审 M-06、M-08、M-09、S-01、S-02：按单一事实源归属表收敛 8 类重复真相并补标 `03` §5 镜像；合并 TM-24/TM-31 并补全迁移与异常边界；补齐阈值常量、关闭三要素与 `AUD-` 审核号前缀；刷新基线至 `4bc8624`                                                                                    |

## 已裁决暂缓清单（2026-12-25）

以下建议项经维护者确认有意暂缓，而非遗漏，后续审核无需重复报错：

- `S-01`：`03`–`07`、`README`、`08` §6 不铺开全量原子条款 ID，仅在高频跨篇规则保留单源锚点。
- `S-10`：不扩展 `check-styles-spec.mjs` 规则，不新增 `00-overview.md` `D-*` 自动化评审门禁。
- `.dsh-po-select` 在 `@media (pointer: coarse)` 下暂不扩至 44px 触达区（见 `06-ui.md` §12），留待移动端触控专项评估。
