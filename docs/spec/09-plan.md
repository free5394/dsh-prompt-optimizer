# 09 实施计划

> 状态：draft
> 最后更新：2026-12-05
> 上游依赖：`04-api.md`、`05-templates.md`、`06-ui.md`、`07-security-nfr.md`、`08-acceptance.md`

本文件把规格拆成可执行任务，给出里程碑、依赖、预估、风险与编码启动条件。编码已在 `src/` 落地；本文件用于任务与里程碑追溯，不再作为启动闸门。

## 1. 里程碑总表

| 里程碑      | 目标                                                       | 交付物                                                     | 预估      |
| ----------- | ---------------------------------------------------------- | ---------------------------------------------------------- | --------- |
| M0 环境就绪 | 构建、安装、测试链路可跑                                   | ACL 修复记录、TS 工具链验证、最小插件安装成功              | 1 人日    |
| M1 插件骨架 | 可被宿主加载的空插件                                       | `package.json`、`cordis.patch.yml`、入口、Config、构建脚本 | 1.25 人日 |
| M2 模板层   | 7 个内置模板 + 用户模板加载                                | 模板模型、渲染、校验、单测                                 | 2.5 人日  |
| M3 服务端   | 三条 HTTP 路由 + SSE + 模型调用                            | `/templates`、`/optimize`、`/reload`、错误映射、接口测试   | 3 人日    |
| M4 工具     | `optimize_prompt` 可用                                     | 工具定义、共用管线、工具测试                               | 1 人日    |
| M5 客户端   | 按钮、卡片、状态机、上下结果、版本链、历史、继续优化、替换 | Client 入口、组件、i18n、错误边界、组件测试                | 7.75 人日 |
| M6 集成验收 | 装进真实 profile 跑通                                      | 安装冒烟、体积检查、手工验收                               | 1.5 人日  |
| M7 文档发布 | 使用说明与发布检查                                         | README、CHANGELOG、发布清单                                | 1 人日    |

合计 **19 人日**（等于 §2 任务明细逐项相加；单人开发，不含返工与外部阻塞）。

## 2. 任务拆分

### M0 环境就绪

| 编号 | 任务                                                                                                                                                                                 | 依赖 | 产出                           | 预估 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------ | ---- |
| T-01 | 确认沙箱权限：git/npm 在 `danger-full-access` 下可写 `.git` 与 `node_modules`；记录最终权限方案                                                                                      | —    | 环境说明（README 开发者章节）  | 0.25 |
| T-02 | 验证 TypeScript 7 工具链：`typescript@7.0.2` → `@typescript/typescript6`（6.0.3）→ `typescript@5.9.3` 三级回退；确认声明发射能力（`--emitDeclarationOnly` 实测可用，结论见 ADR-009） | —    | `tsconfig.json` + 构建脚本草案 | 0.5  |
| T-03 | 最小 hello 插件装进测试 profile：验证 `plugin_manager install_bundle`、`cordis.patch.yml`、`dsh.client` 注入                                                                         | T-01 | 可加载的空插件                 | 0.25 |

### M1 插件骨架

| 编号 | 任务                                                                                                      | 依赖 | 产出            | 预估 |
| ---- | --------------------------------------------------------------------------------------------------------- | ---- | --------------- | ---- |
| T-04 | 编写 `package.json`：name/version/type/exports/files/engines/peerDependencies/dsh 元数据                  | T-02 | `package.json`  | 0.25 |
| T-05 | 编写 `cordis.patch.yml` 与 `src/index.ts` 插件入口（`export const name`、`export const Config`、`apply`） | T-04 | 可加载骨架      | 0.5  |
| T-06 | 建立 `locale/zh.json`、`locale/en.json` 骨架与 `icon/icon.png` 占位（≤ 256 KiB）                          | T-04 | locale 与 icon  | 0.25 |
| T-07 | 测试框架：`node --test` + `tsx`（或 TS 7 等价方案），跑通一个空测试                                       | T-02 | `npm test` 可用 | 0.25 |

### M2 模板层

| 编号 | 任务                                                                           | 依赖       | 产出                                                   | 预估 |
| ---- | ------------------------------------------------------------------------------ | ---------- | ------------------------------------------------------ | ---- |
| T-08 | 定义 `Template` / `MessageTemplate` 类型与运行时校验（手写 validator，零依赖） | T-05       | `src/server/templates.ts`                              | 0.25 |
| T-09 | 录入 7 个内置模板的中英正文（数据文件，不在运行时代码里拼字符串）              | T-08       | `src/server/builtin-templates.ts`                      | 1    |
| T-10 | 变量解析与渲染：`{{var}}`、`\{{` 转义、证据块 JSON 转义、长度校验              | T-08       | `src/server/templates.ts`                              | 0.5  |
| T-11 | 用户模板加载器：目录扫描、mtime 缓存、校验、id 冲突、`errors[]`                | T-10       | `src/server/template-library.ts`                       | 0.5  |
| T-12 | 模板单测：渲染、转义、冲突、坏文件、长度边界                                   | T-10、T-11 | `test/render.test.ts`、`test/template-library.test.ts` | 0.25 |

### M3 服务端

| 编号 | 任务                                                                                               | 依赖             | 产出                     | 预估 |
| ---- | -------------------------------------------------------------------------------------------------- | ---------------- | ------------------------ | ---- |
| T-13 | 路由注册与鉴权中间层：`webServer.register` × 3 + `requestRejection`                                | T-05             | `src/server/routes.ts`   | 0.5  |
| T-14 | `GET /templates`：返回 `TemplateSummary[]` + `errors[]`                                            | T-13、T-11       | 路由实现                 | 0.25 |
| T-15 | `POST /reload`：幂等重扫                                                                           | T-13、T-11       | 路由实现                 | 0.25 |
| T-16 | 模型解析：`modelOverride` 优先，否则 `agentDefaultModel.currentSelection()`；不可用抛 `E_NO_MODEL` | T-05             | `src/server/pipeline.ts` | 0.25 |
| T-17 | SSE 编码器：四类事件、keep-alive、`req.on('close')` abort、帧大小限制                              | T-13             | `src/shared/sse.ts`      | 0.5  |
| T-18 | `POST /optimize` 主流程：校验 → 模板 → 模型 → 流式转发 → 聚合                                      | T-14、T-16、T-17 | 路由实现                 | 0.5  |
| T-19 | 错误映射：7 个错误码（六类用户可见 + `E_ABORTED`），HTTP 状态与文案                                | T-18             | `src/shared/errors.ts`   | 0.25 |
| T-20 | 接口测试：mock `ctx.llm.stream`，覆盖正常/超长/无模型/中止                                         | T-18、T-19       | `test/routes.test.ts`    | 0.5  |

### M4 工具

| 编号 | 任务                                                                      | 依赖       | 产出                                            | 预估 |
| ---- | ------------------------------------------------------------------------- | ---------- | ----------------------------------------------- | ---- |
| T-21 | `optimize_prompt` 工具定义：schema、`output.render`、错误抛出             | T-18       | `src/server/tool.ts`、`src/server/tool-host.ts` | 0.5  |
| T-22 | 抽取共用管线 `prepareOptimize()` + `collectCompletion()`，HTTP 与工具复用 | T-18、T-21 | `src/server/pipeline.ts`                        | 0.25 |
| T-23 | 工具测试：正常、超长、模式不匹配、与 HTTP 结果一致                        | T-22       | `test/tool.test.ts`、`test/tool-host.test.ts`   | 0.25 |

### M5 客户端

> 实现落位说明：状态机（含优化组、版本链、继续优化、历史恢复、`armCountdown`）并入 `src/shared/card.ts`；倒计时展示与卡片界面（模板选择、方向输入、上下对照、版本条、继续优化模态框、历史优化区）并入 `src/client/Card.tsx`；组件级错误边界在 `src/client/ErrorBoundary.tsx`；i18n 在 `src/client/locale.ts`；SSE 解析在 `src/shared/sse.ts`。T-28/T-43/T-44 的产出未单独拆文件、内联在 `src/client/Card.tsx`；T-34 的 ErrorBoundary 已建，非流式回退在 `src/client/api.ts` 按 content-type 判断，自动重试未做（失败只标 `retryable`，由界面的「重试」按钮发起）。

| 编号 | 任务                                                                             | 依赖                 | 产出                                                                       | 预估 |
| ---- | -------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------- | ---- |
| T-24 | Client 入口：注册 `conversation.input.left` 槽位组件，确认 bundle 由宿主注入     | T-05                 | `src/client/index.tsx`                                                     | 0.5  |
| T-25 | 入口按钮：图标、`aria-label`、Tooltip、`phase !== 'plain'` 禁用                  | T-24                 | `src/client/EntryButton.tsx`                                               | 0.25 |
| T-26 | 卡片容器：portal、定位、遮罩、焦点管理                                           | T-25                 | `src/client/Card.tsx`                                                      | 0.5  |
| T-27 | 状态机：8 态迁移、`draftRev` 快照、优化组/版本链/`pendingRun` 不变量、清理副作用 | T-26                 | `src/shared/card.ts`                                                       | 0.75 |
| T-28 | 倒计时：时间戳计算、停止、后台节流                                               | T-27                 | `src/client/Card.tsx`（倒计时内联）                                        | 0.25 |
| T-29 | SSE 客户端：`fetch` + `ReadableStream` 解析、AbortController                     | T-27                 | `src/shared/sse.ts`、`src/client/api.ts`                                   | 0.5  |
| T-30 | 上下结果区（原文固定展开 + 当前选中版本）+ 版本条 + 复制                         | T-29                 | `src/client/Card.tsx`                                                      | 0.75 |
| T-31 | 替换：`setDraft`、`draftRev` 校验、已替换回显                                    | T-30                 | `src/client/Card.tsx`                                                      | 0.25 |
| T-32 | 模板选择器 + 优化方向输入                                                        | T-26                 | `src/client/Card.tsx`                                                      | 0.5  |
| T-33 | i18n：locale 加载、键校验、语言切换                                              | T-24                 | `src/client/locale.ts`                                                     | 0.25 |
| T-34 | 错误边界与降级：组件级 ErrorBoundary、HTTP 失败重试、非流式回退                  | T-29                 | `src/client/ErrorBoundary.tsx`                                             | 0.25 |
| T-35 | 客户端测试：状态机、倒计时、SSE 解析、替换确认、版本/历史/继续优化               | T-27–T-31、T-42–T-44 | `test/card.test.ts`、`test/card-render.test.ts`、`test/client-api.test.ts` | 1    |
| T-42 | 优化组与版本链：新建组、组内追加版本、版本切换、关闭清理                         | T-27                 | `src/shared/card.ts`                                                       | 0.5  |
| T-43 | 继续优化模态框：portal、基于版本预览、方向校验、iterate 模板条件显示、焦点与键盘 | T-26、T-42           | `src/client/Card.tsx`（继续优化模态框内联）                                | 0.5  |
| T-44 | 历史优化区：默认折叠、历史组只读查看/复制、恢复为当前、当前组换入历史            | T-42                 | `src/client/Card.tsx`（历史区内联）                                        | 0.5  |
| T-45 | 补充测试：继续优化、版本切换、历史恢复/只读、有组失败保留、DONE 控件只影响下次   | T-42–T-44            | `test/card.test.ts`                                                        | 0.5  |

### M6 集成验收

| 编号 | 任务                                                                | 依赖 | 产出     | 预估 |
| ---- | ------------------------------------------------------------------- | ---- | -------- | ---- |
| T-36 | 构建与体积：`npm run build`、统计 `dist/` ≤ 200 KB、检查 external   | T-35 | 构建报告 | 0.25 |
| T-37 | 安装到测试 profile：`plugin_manager install_bundle`、重启、入口可见 | T-36 | 安装记录 | 0.5  |
| T-38 | 兼容性矩阵：0.2.2-rc.5 必测；后续 rc 版本记录差异                   | T-37 | 兼容性表 | 0.25 |
| T-39 | 手工验收：执行 `08-acceptance.md` §4 的 10 条冒烟                   | T-37 | 验收记录 | 0.5  |

### M7 文档发布

| 编号 | 任务                                                                                           | 依赖 | 产出                 | 预估 |
| ---- | ---------------------------------------------------------------------------------------------- | ---- | -------------------- | ---- |
| T-40 | 使用说明：安装、配置、模板编写、常见问题                                                       | T-39 | `README.md` 使用章节 | 0.5  |
| T-41 | 发布检查：版本号、CHANGELOG、LICENSE、`files` 白名单、无 `.research/` 与 `docs/spec/` 泄漏进包 | T-40 | 发布清单             | 0.5  |

## 3. 关键路径

```
T-01 → T-02 → T-04 → T-05 → T-08 → T-10 → T-11 → T-13 → T-17 → T-18 → T-22 → T-24 → T-26 → T-27 → T-29 → T-30 → T-35 → T-36 → T-37 → T-39 → T-41
```

`T-42 → T-44 → T-35` 与 `T-42 → T-43 → T-35` 是 T-27 之后的并行分支，不改变最长链。最长链为 M2 模板层与 M5 客户端（版本链、继续优化、历史）；M3 可与 M2 后半段并行，M4 依赖 M3 完成。

## 4. 风险登记

| 编号 | 风险                                                     | 概率 | 影响            | 应对                                                                                                                            |
| ---- | -------------------------------------------------------- | ---- | --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| R-01 | TypeScript 7 无法声明发射或包不可得                      | 低   | 构建失败        | 按 T-02 三级回退（7 → 6.0.3 兼容包 → 5）；源码与 tsconfig 不变；7.0.2 已实测发射 24 个 `.d.ts` 且与 5.9.3 逐字节相同（ADR-009） |
| R-02 | 沙箱 ACL 阻止 `git`/`npm` 写盘                           | 高   | 无法提交/安装   | 全程使用 `danger-full-access`；失败时改用宿主终端执行                                                                           |
| R-03 | `webServer.register` 的 exact 路由行为与文档不符         | 中   | 路由 404        | T-03 阶段先做 spike；必要时改用前缀路由 + 自行匹配                                                                              |
| R-04 | `conversation.input.left` 的 `inputActions` 未按预期注入 | 中   | 无法读草稿/替换 | 退化为「粘贴输入 + 只复制」，登记 OQ-04                                                                                         |
| R-05 | `setDraft` 清空引用 chip 引发用户不满                    | 中   | 体验问题        | 替换前在确认框说明；必要时只保留复制                                                                                            |
| R-06 | SSE 被反向代理缓冲                                       | 低   | 流式变一次性    | 设置 `X-Accel-Buffering: no`；失败自动退 `stream=false`                                                                         |
| R-07 | 工具 JSON Schema 与宿主校验器不兼容                      | 中   | 工具不可用      | 参照 `defineTool` 样例类型；T-03 阶段验证                                                                                       |
| R-08 | 体积超 200 KB                                            | 低   | 不满足 NFR-10   | 零依赖 + tree-shaking；图标内联；按需引入                                                                                       |
| R-09 | 模型首字延迟波动大                                       | 中   | NFR-02 不达标   | 记录实测值；在文档说明为环境相关指标                                                                                            |
| R-10 | 模板正文与上游 AGPL 雷同                                 | 低   | 许可风险        | 合入前相似度抽查；连续 20 字雷同即重写                                                                                          |

## 5. 编码启动条件

以下条件为进入编码阶段的历史闸门，现已全部满足（编码已落地），保留用于追溯：

1. 用户明确下达「开始编写代码」或等价指令。
2. `docs/spec/` 全部文档状态由 `draft` 改为 `approved`（用户逐份确认或一次性确认）。
3. `11-open-questions.md` 中 OQ-02、OQ-03、OQ-04 已完成运行时 spike 验证，结论写入文档。
4. 沙箱权限方案确定（T-01 完成）。
5. TypeScript 7 可用性确认（T-02 已完成，结论见 ADR-009），或用户同意回退 TypeScript 5。
6. 7 个模板正文通过人工审阅（中英对照、无 AGPL 雷同）。

以上条件已全部满足；后续变更按 §7 分支与提交纪律执行。

## 6. 完成定义（DoD）

一个任务视为完成需同时满足：

- 代码通过 `npm run typecheck` 与 `npm run lint`（若配置）。
- 新增/修改逻辑有对应单测，`npm test` 全绿。
- 涉及界面的任务在真实宿主中手工验证一次。
- 不引入第三方运行时依赖。
- 更新对应文档（如接口变更同步 `04-api.md`）。
- 变更以 Conventional Commits 提交，一个任务一个提交或一个主题一个提交。

版本发布 DoD：

- `08-acceptance.md` 中全部 P0 用例通过，P1 用例通过或登记已知偏差。
- `dist/` ≤ 200 KB，`npm pack` 内容符合 `files` 白名单。
- `README.md` 含安装、配置、模板编写、卸载说明。
- `CHANGELOG.md` 记录首版变更。

## 7. 版本与分支

| 项     | 规则                                                                       |
| ------ | -------------------------------------------------------------------------- |
| 版本号 | 首版 `0.1.0`；规格变更不改版本，行为变更升 minor                           |
| 分支   | 在 `dsh-*` / `feat/<主题>` 分支开发，经 PR 合入 `main`，由人工 squash 合并 |
| 提交   | Conventional Commits；中文 summary；不 push、不改历史                      |
| 发布   | 首版只支持本地 `plugin_manager install_bundle`；市场发布另行准备           |

## 8. 与其他文档的关系

- 需求来源：`01-requirements.md`
- 接口与字段：`04-api.md`
- 验收口径：`08-acceptance.md`
- 未定项：`11-open-questions.md`
