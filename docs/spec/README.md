# dsh-prompt-optimizer 规格文档索引

> 状态：维护中（当前实现参考·非权威）
> 最后更新：2026-12-23
> 事实基准：基线 commit `d2a3dae608912853e9e9eaeb7abb6d9ea1b772a2d11dba3edd03243e19d6fcd2`（短哈希 `d2a3dae`），复核日期 2026-12-23
> 行为权威：`docs/requirements.md`（`UR-*` 条目）

本目录是 `dsh-prompt-optimizer` 插件的规格与设计文档，遵循 SDD（Spec-Driven Development，规格驱动开发）。**产品已进入实现阶段：实现位于 `src/`、`test/`；本目录已按基线 `d2a3dae` 的当前源码、locale、运行期行为与测试完成一轮漂移收敛，定位为「当前实现参考」，不是行为权威。** 技术细节仅以伪代码、接口签名、数据结构描述、示例片段呈现，均标注「仅用于说明，不用于实现」。

## 1. 定位与权威关系

- **当前实现参考**：本目录逐篇对照基线 `d2a3dae` 的当前源码、locale 与测试回写，用于查实现细节、接口字段、数据结构、界面稳定行为、验收锚点与历史决策。它与基线实现一致，但**不承担行为权威**。
- **行为权威**：唯一权威是 [`docs/requirements.md`](../requirements.md)（`UR-*`）。其 §1.4 冲突处理原则：事实只认当前源码、运行期行为与测试；疑似实现问题按当前实现记录并标待确认，不按「应该是怎样」改写。
- **冲突时怎么办**：先以 `docs/requirements.md` 与当前源码/测试判定事实，再回写本目录对应篇并登记到 [`12-drift-ledger.md`](12-drift-ledger.md)；不得引用本目录推翻 `docs/requirements.md`。
- **`draft` 页眉的含义**：`draft` 表示「非权威、随源码演进」，不是「未完成」，本轮不改成 `approved`（`09-plan.md` §5 第 2 条已退役）。
- **需求文档头的旧措辞**：`docs/requirements.md` 文档头的关系声明行由 `scripts/check-requirements.mjs` 锁定，仍写「`docs/spec/` 为已漂移的下游草稿，仅作历史留档、不作依据」。那是门禁要求的固定关系行措辞，不随本轮收敛改写；行为权威仍是 `docs/requirements.md`，本目录已收敛为当前实现参考。
- **已知缺口与待确认**：实现缺口登记在 `11-open-questions.md` §5（`I-xx`），未定项/假设登记在 `11-open-questions.md` §1–§2（`OQ-xx`），本轮收敛的漂移条目、待确认源码注释与负责人登记在 `12-drift-ledger.md`（`DR-*`）。三者均不静默删除未关闭项。

## 2. 文档清单

| 编号 | 文档                                           | 定位                             | 主要内容                                                                                                                          |
| ---- | ---------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| —    | [`README.md`](README.md)                       | 维护中·索引                      | 定位与权威关系、文档清单、阅读顺序、编号规则、覆盖矩阵、维护责任与触发矩阵、变更记录                                              |
| 00   | [`00-overview.md`](00-overview.md)             | 当前实现参考                     | 目标、运行环境、范围、不做清单、术语表、与上游关系、关键假设、变更记录                                                            |
| 01   | [`01-requirements.md`](01-requirements.md)     | 当前实现参考（FR 为历史编号）    | 用户故事、FR/NFR、优先级、待确认业务规则、与 `docs/requirements.md` 的对应、漂移收敛记录                                          |
| 02   | [`02-flows.md`](02-flows.md)                   | 当前实现参考                     | 状态定义、主/自动开始/停止/继续优化/替换/关闭流程、TM-01..TM-31 状态迁移表、异常边界                                              |
| 03   | [`03-data-model.md`](03-data-model.md)         | 当前实现参考                     | 配置项、客户端 CardState/PendingRun/DraftSnapshot、渲染视图模型、SSE 帧、错误码、数据契约                                         |
| 04   | [`04-api.md`](04-api.md)                       | 当前实现参考                     | 通用约定、`/templates` `/optimize` `/reload` 路由、错误模型、工具契约、Config、包与宿主接口                                       |
| 05   | [`05-templates.md`](05-templates.md)           | 当前实现参考·模板历史留档        | 模板数据模型与归一化、内置清单、变量与渲染、双语策略、用户模板加载/校验、许可隔离                                                 |
| —    | [`templates/`](templates/) 下 7 份内置模板正文 | 历史留档·与源码逐字同步          | `user-basic` `user-pro` `user-plan` `system-basic` `system-format` `system-analytical` `iterate-general`                          |
| 06   | [`06-ui.md`](06-ui.md)                         | 当前实现参考（已按基线源码重写） | 入口、卡片布局、状态按钮矩阵、三区、键盘焦点、文案表（87 键）、样式约束、模板选择、设置页、响应式、国际化、继续优化界面、单源索引 |
| 07   | [`07-security-nfr.md`](07-security-nfr.md)     | 当前实现参考                     | 信任模型、鉴权、输入限额、输出处理、Prompt Injection 防护、隐私、许可隔离、错误边界、性能、日志、威胁清单、与 NFR 对应            |
| 08   | [`08-acceptance.md`](08-acceptance.md)         | 历史验收留档·已按基线复核        | AC/TC 回归锚点、历史需求可追溯矩阵、人工冒烟清单、判定规则、§6 自动化覆盖绑定                                                     |
| 09   | [`09-plan.md`](09-plan.md)                     | 历史实施计划（M0–M7 已执行）     | 里程碑、任务拆分 T-xx、关键路径、风险 R-xx、已退役的启动闸门、DoD、版本与分支                                                     |
| 10   | [`10-adr.md`](10-adr.md)                       | 历史决策留档·含实现注记          | ADR-001…ADR-013 的决策理由、状态与取代关系、2026-12-23 实现注记                                                                   |
| 11   | [`11-open-questions.md`](11-open-questions.md) | 当前实现参考·台账                | 未定项 OQ-xx、技术假设 OQ-02/03/04、编码第 0 步核验、已关闭残留、实现缺口台账 I-01…I-13                                           |
| 12   | [`12-drift-ledger.md`](12-drift-ledger.md)     | 维护中·漂移台账                  | 本轮漂移收敛的汇总统计、逐文档条目（原表述/现表述/证据/状态）、未关闭项与待确认项、验证记录                                       |

> 说明：`templates/` 下 7 份模板正文的标题、id、mode、变量与源码 `src/server/builtin-templates.ts` 逐字同步，由 `test/templates-sync.test.ts` 校验；它们的页眉保留「历史留档」字样，表示不承担行为权威。

## 3. 阅读顺序

1. **先读 [`docs/requirements.md`](../requirements.md)**：行为权威。至少读 §1.4 冲突处理原则与 §14 防再次漂移机制。
2. [`00-overview.md`](00-overview.md)：范围、术语表（区域头、优化组、版本条、`draftChanged` 等）与关键假设。
3. [`06-ui.md`](06-ui.md)：客户端界面的稳定结构、交互不变量、文案表与样式约束；改 `src/client/**` 前必读。
4. [`01-requirements.md`](01-requirements.md) → [`02-flows.md`](02-flows.md) → [`03-data-model.md`](03-data-model.md) → [`04-api.md`](04-api.md)：从 FR 条目到状态机、数据结构、HTTP/工具契约。
5. [`05-templates.md`](05-templates.md) 与 `templates/`：模板数据模型、渲染规则与 7 份内置正文。
6. [`07-security-nfr.md`](07-security-nfr.md)：鉴权、限额、隐私、日志、错误边界与性能。
7. [`08-acceptance.md`](08-acceptance.md)：历史 AC/TC 回归锚点；自动化覆盖是否成立以 §6 为准。
8. [`09-plan.md`](09-plan.md) 与 [`10-adr.md`](10-adr.md)：历史任务/里程碑与决策理由（编号作引用锚点，不作启动闸门）。
9. [`11-open-questions.md`](11-open-questions.md)：`OQ-xx` 未定项、`I-xx` 实现缺口。
10. [`12-drift-ledger.md`](12-drift-ledger.md)：本轮漂移收敛条目、未关闭项、负责人、影响文档与验证记录。

## 4. 编号规则

| 前缀           | 含义                                       | 定义位置                                          | 规则与约束                                                                                      |
| -------------- | ------------------------------------------ | ------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `US-xx`        | 用户故事                                   | `01-requirements.md` §1                           | 历史编号，只增不复用                                                                            |
| `FR-xx`        | 功能需求（历史编号，live 43 条）           | `01-requirements.md` §2                           | 只增不复用、不重编号；`FR-34` 为已移除占位；现行行为以 `UR-*` 为准                              |
| `NFR-xx`       | 非功能需求（历史编号 NFR-01…14）           | `01-requirements.md` §3、`07-security-nfr.md` §12 | 只作旧规格交叉索引；现行以 `docs/requirements.md` 的 `UR-NFR-*` 为准                            |
| `S-xx`         | 场景/范围条目                              | `00-overview.md` §3                               | 与 `E_*` 错误码的映射由 `scripts/check-spec-errors.mjs` 校验                                    |
| `D-xx`         | 决策与不做项                               | `00-overview.md` §3–§4                            | 历史编号，不复用                                                                                |
| `AC-xx`        | 验收标准                                   | `08-acceptance.md` §1                             | 历史验收锚点，只增不复用；覆盖结论以 §6 为准                                                    |
| `TC-xx`        | 测试用例                                   | `08-acceptance.md` §2                             | 历史测试锚点，只增不复用                                                                        |
| `T-xx`         | 实施任务                                   | `09-plan.md` §2                                   | 历史任务锚点，不表示待办                                                                        |
| `R-xx`         | 风险                                       | `09-plan.md` §4                                   | 历史风险锚点                                                                                    |
| `TM-xx`        | 状态迁移（TM-01..TM-31）                   | `02-flows.md` §8                                  | 与 `src/shared/card.ts` 的相位/迁移由 `scripts/check-spec-card-transitions.mjs` 比对            |
| `ADR-xxx`      | 架构决策记录                               | `10-adr.md`                                       | 编号一经分配不复用；决策理由不改写，偏差只写「实现注记」                                        |
| `OQ-xx`        | 未定项/技术假设                            | `11-open-questions.md` §1–§2                      | 未定项与已定项都写明口径；关闭不改号                                                            |
| `I-xx`         | 已知实现缺口（I-01…I-13）                  | `11-open-questions.md` §5                         | 定义只写本节，其它文档只引用编号；关闭用删除线保留记录，不删行                                  |
| `E-xx`         | 异常与边界场景                             | `02-flows.md` §9                                  | 与 `E_*` 错误码区分：`E-xx` 是场景，`E_*` 是错误码                                              |
| `E_*`          | 错误码（如 `E_ABORTED`、`E_MODEL_FAILED`） | `03-data-model.md` §5、`04-api.md` §6             | 与源码 `ERROR_CODES` 的码集合由 `scripts/check-spec-errors.mjs` 比对                            |
| `DR-<文档>-NN` | 漂移台账条目（如 `DR-04-01`）              | `12-drift-ledger.md`                              | 本轮新增；状态取「已关闭」「待确认」「保留跟进」之一，编号不复用                                |
| `UR-<域>-NN`   | 行为需求（权威）                           | `docs/requirements.md`                            | 不在 `docs/spec/` 定义；域取 ENTRY/OPEN/TPL/RUN/STOP/CLOSE/DIR/ITER/ORIG/RESULT/HIST/ERR/NFR/NG |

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
| 安全、隐私、日志、性能与错误边界         | `07-security-nfr.md`；`08-acceptance.md` §6                                           | `src/client/ErrorBoundary.tsx`、`src/server/http.ts`、`src/server/host.ts`、`src/server/tool.ts`、`src/server/tool-host.ts`                                                                                 | `test/tool.test.ts`、`test/tool-host.test.ts`、`test/index.test.ts`（错误边界无命中单测，见 I-10）                                                     |
| 宿主接口、包清单、模型工具契约           | `04-api.md` §7、§9、§10；`00-overview.md` §2、§8                                      | `src/server/host.ts`、`src/server/tool.ts`、`src/server/tool-host.ts`、`package.json`、`cordis.patch.yml`                                                                                                   | `scripts/check-spec-host-deps.mjs`、`scripts/check-host-deps.mjs`、`scripts/check-peers.mjs`、`test/host-smoke-assert.test.ts`                         |
| 界面样式、响应式、三区视觉不变量         | `06-ui.md` §5、§8、§12；`10-adr.md` ADR-013（含实现注记）                             | `src/client/styles.ts`、`src/client/card/Region.tsx`、`src/client/card-layout.ts`                                                                                                                           | `scripts/check-styles-spec.mjs`、`scripts/check-styles-indent.mjs`、`test/card-layout.test.ts`、`test/ui-probe-assert.test.ts`                         |
| 验收与自动化覆盖绑定                     | `08-acceptance.md` §3、§6                                                             | `test/*.test.ts`                                                                                                                                                                                            | `pnpm run verify:full`（`verify` + `probe:quality`）                                                                                                   |
| 漂移收敛、未关闭项与维护触发             | `12-drift-ledger.md`；本文件 §6                                                       | 基线 `d2a3dae` 的源码、locale、测试                                                                                                                                                                         | `pnpm run lint` 中的 `scripts/check-spec-*.mjs` 系列与 `scripts/check-requirements.mjs`                                                                |

## 6. 维护责任与触发矩阵

| 触发变更                                   | 必须同步的规格文档                                                                                                                      | 门禁/验证                                                                                                                            | 责任人                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| 卡片交互、状态机、相位迁移、版本链         | `06-ui.md` §3–§4；`02-flows.md` §8 的 TM 行；`03-data-model.md` §2；`01-requirements.md` 对应 FR；`12-drift-ledger.md`                  | `scripts/check-spec-card-state.mjs`、`scripts/check-spec-card-transitions.mjs`、`scripts/check-spec-tables.mjs`、`test/card.test.ts` | 变更作者回写；Spec 评审复核                                       |
| HTTP 路由、请求/响应字段、SSE 帧、错误码   | `04-api.md` §3–§6；`03-data-model.md` §4–§5；`00-overview.md` S-09；`01-requirements.md` FR-27；`09-plan.md` T-19；`12-drift-ledger.md` | `scripts/check-spec-errors.mjs`、`test/routes.test.ts`、`test/sse.test.ts`、`test/client-api.test.ts`                                | 变更作者回写                                                      |
| 配置项增删改名                             | `03-data-model.md` §1；`01-requirements.md` FR-24；`06-ui.md` §11；`04-api.md` §8；`12-drift-ledger.md`                                 | `scripts/check-spec-config.mjs`、`scripts/check-docs-counts.mjs`、`test/config-form.test.ts`                                         | 变更作者回写                                                      |
| 模板数据模型、内置模板正文、用户模板加载   | `05-templates.md`；`templates/<id>.md`；`04-api.md` §3、§5；`12-drift-ledger.md`                                                        | `test/templates-sync.test.ts`、`test/template-library.test.ts`、`test/template-parse.test.ts`、`scripts/check-spec-paths.mjs`        | 变更作者回写；模板正文与源码同一变更                              |
| 文案键增删改、双语值                       | `06-ui.md` §7 文案表；`locale/zh.json`、`locale/en.json`；`12-drift-ledger.md`                                                          | `scripts/check-locale-keys.mjs`、`test/locale.test.ts`、`scripts/check-styles-indent.mjs`                                            | 变更作者回写                                                      |
| 样式类名、尺寸、锚点、响应式断点           | `06-ui.md` §5、§8、§12；`10-adr.md` 对应 ADR 的实现注记                                                                                 | `scripts/check-styles-spec.mjs`、`scripts/check-probe-selectors.mjs`、`pnpm run verify:ui`（涉及 `src/client/**` 时）                | 变更作者回写；UI 探针证据同步                                     |
| 宿主接口、peer 依赖、包清单                | `04-api.md` §9–§10；`00-overview.md` §2；`07-security-nfr.md` 相关条目                                                                  | `scripts/check-spec-host-deps.mjs`、`scripts/check-host-deps.mjs`、`scripts/check-peers.mjs`                                         | 变更作者回写                                                      |
| 需求条目（`docs/requirements.md`）变化     | 先改权威需求；再同步本目录受影响篇与 `12-drift-ledger.md`；未定/缺口同步 `11-open-questions.md`                                         | `scripts/check-requirements.mjs`、`pnpm run verify:full`                                                                             | 需求所有者定口径；文档整合者回写规格                              |
| 发现实现缺口、文案与行为不符、源码陈旧注释 | 不改源码；在 `11-open-questions.md` §5 增/改 `I-xx`；在 `12-drift-ledger.md` 记「待确认」并写负责人与影响                               | `pnpm run lint`（`check-spec-paths` 等）；缺口修复后同一变更关闭条目                                                                 | 发现者登记；后续实现任务修复                                      |
| 规格结构、索引、台账、跨文档一致性         | 本文件；`12-drift-ledger.md`；必要时跨文档小修                                                                                          | `pnpm run format:md -- <files>`、`pnpm run verify:full`                                                                              | 文档整合者（docs-integrator）维护索引与台账；captain/独立评审复核 |
| 合并/发布前                                | 全部受影响文档                                                                                                                          | `pnpm run format:all` 后 `pnpm run verify:full`                                                                                      | 变更作者；CI `quality` job                                        |

**维护原则**（与 `docs/requirements.md` §14 M1–M8 对齐）：

- 单一事实来源：行为只认源码、运行期与测试；规格只做实现参考。
- 稳定 ID：只增不复用、不重编号；删除只在变更记录写「xxx 移除」。
- 行为改动同一变更内更新规格与验收锚点；符号改名或移动时同步单源引用。
- 已移除行为不留正文，只在变更记录保留历史。
- 疑似问题按现状记录并标待确认，不按「应该是」改写。
- 未关闭项（`I-xx`、`OQ-xx`、`DR-*` 待确认/保留跟进）不得静默删除；关闭须给证据、日期与关闭人。

## 7. 写作约定

- 规格只描述可验证的行为、结构与契约；实现片段标注「仅用于说明，不用于实现」。
- 引用仓库路径用反引号包裹，且必须真实存在（`scripts/check-spec-paths.mjs` 校验 `docs/spec/*.md` 中的 `src/`、`test/`、`scripts/` 路径；带 `:行号` 后缀会被剥离后校验）。
- Markdown 表格必须有数据行、不得被空行截断（`scripts/check-spec-tables.mjs`）；表格单元格内的竖线需转义或改写。
- 历史编号（FR/NFR/AC/TC/T/R）只作锚点；历史论证不改写，与当前实现的偏差写「实现注记」。
- 现行行为需求只写 `docs/requirements.md`（`UR-*`）；`docs/spec/` 不新造 `UR-*`，不引用 `docs/spec/` 作为行为依据。
- 规格 Markdown 只由 `pnpm run format:md` 排版（Prettier 忽略文档）；改完先格式化再跑门禁。
- 新增未定项/缺口/漂移条目分别登记 `OQ-xx` / `I-xx` / `DR-<文档>-NN`，并写明负责人、影响文档与关闭条件。

## 8. 变更记录

| 日期       | 变更                                                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-17 | 初版索引：文档清单、阅读顺序、编号规则、写作约定、需求基准与相关材料                                                                                                                                                                                                                                           |
| 2026-12-23 | 基线 `d2a3dae` 全量漂移收敛：重写本索引（定位与权威关系、文档清单含 12 台账、阅读顺序、编号规则、覆盖矩阵、维护责任与触发矩阵、变更记录）；新增 `12-drift-ledger.md`；00–11 与 `templates/` 共 19 份按源码回写；跨文档统一 `draftChanged` 口径、历史区开合不重置、优化区静态标题行、04 章节顺序与 ADR 实现注记 |
| 2026-12-23 | t5 独立验证修复：按源码复核修正 01/03/04/05/07/08/09/10/11 与台账的偏差（失败/停止落点、SSE 仅 `delta` 帧限长、用户模板（字符串型与数组型）system 插值风险、logger 两类告警、AC/TC 口径、实现落位）；新增 `I-12`、`I-13`，重开 DR-04-06/DR-07-01 为保留跟进，收窄 I-03                                         |
| 2026-12-23 | t9 复验修复：用户模板隔离范围扩到全部用户模板（字符串型与数组型，07 §1/§5、05 §4、11 I-13、DR-07-06/DR-11-10）；DR-10-04 现表述更正为仍渲染「当前优化组 N」标题行+内联版本条（仅模板/方向参数回显与元信息行退役）；台账 §7 按 t5 原始编号 V-01…V-11 对齐并另设 V-12；§2 文档清单 I-xx 范围改为 I-01…I-13       |
