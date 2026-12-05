# 未推送提交审核：feat: 实现宿主契约探针与配置表单

> 生成时间：2026-12-04 16:30:01 +0800
> 审核对象：本地仓库 `D:\dev\works\github\free5394\dsh-prompt-optimizer`
> 审核分支：`dsh-c8e955aa-f24f`（worktree），与本地 `main` 同指 `cf1bb05`
> 审核人：DSH 会话 `lead`；工作方式：审查 + 本地门禁复跑（不改动受版本控制文件）

## 1. 审核范围

| 项目     | 内容                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 范围口径 | 本地尚未推送到远端的提交，即 `origin/main..HEAD`                                                                                                        |
| 工作方式 | 审查 + 本地门禁复跑（不改动受版本控制文件）                                                                                                             |
| 端点     | 基点 `origin/main` = `aee9c6c`；顶端 `HEAD` = `cf1bb05`                                                                                                 |
| 提交数   | 1                                                                                                                                                       |
| 文件变更 | 34 个文件，+3805 / −13                                                                                                                                  |
| 说明     | 工作分支 `dsh-c8e955aa-f24f` 未配置 upstream，因此以本地 `main` 与 `origin/main` 的差集作为「未推送」口径；本地 `main` 与工作分支指向同一提交，范围一致 |

**验证环境**：Windows 11、Node v24.15.0、pnpm 12.23.0、TypeScript 5.9.3、oxlint 1.96.0。
**验证执行**：本次审核在 worktree 内安装依赖后复跑了本地门禁，命令与结果见 §6.2；实测范围以 §6.2 为准，其余结论为读码推断。

**未覆盖**：`docs/spec/01,02,05,07,08,09,10` 等未改动文件；`icon/icon.png`（二进制）；`pnpm-lock.yaml`（机器生成，仅核对存在性）；UI 运行时行为（见 §6.3）。

## 2. 提交列表

| #   | 提交      | 标题                             | 作者     | 时间                      | 文件 |
| --- | --------- | -------------------------------- | -------- | ------------------------- | ---- |
| 1   | `cf1bb05` | feat: 实现宿主契约探针与配置表单 | free5394 | 2026-12-04 14:59:28 +0800 | 34   |

提交正文：新增可安装的 DSH 插件骨架、输入框入口按钮、草稿浮层与十五项宿主契约探针；补齐设置页七项配置表单、真实宿主证据与规格回写。

对应工单：[工单 #1](https://github.com/free5394/dsh-prompt-optimizer/issues/1)（核实日期 2026-12-04，状态 CLOSED，`closedAt` = `2026-12-04T06:59:50Z`，即 14:59:50 +0800）。提交信息本身未引用 issue/规格编号，提交正文与 `docs/spikes/host-contract-probes.md:8` 所称「issue #1」之间仍缺提交级链接，评审追溯需人工补齐。

## 3. 主要变更

**服务端（`src/index.ts`、`src/server/probes.ts`）**

- 声明七字段 `schemastery` `Config`，全部字段带 `.volatile()`；`readConfigDefaults()` 逐字段 `.get()` 解包，读不到回落共享常量。
- 注册两条只读探针路由：`GET /dsh-prompt-optimizer/probe`（15 项中的 7 项服务端结果）与 `GET /dsh-prompt-optimizer/probe/stream`（3 帧 SSE、间隔 120 ms）。
- 鉴权复用宿主 `connection.requestRejection`；JSON 响应统一带 `cache-control: no-store`。

**客户端（`src/client/*`）**

- `EntryButton`：`conversation.input.left` 槽位入口，`phase !== 'plain'` 时禁用；500 ms 延迟 Tooltip，hover 与 focus 都触发。
- `DraftCard`：portal 到 `document.body`，`computeLayout` 以 `[data-composer-card]` 为锚，上方空间 ≥240 px 时向上展开；焦点初值关闭按钮、Tab 循环、Esc 关闭；挂载即跑 8 项 DOM 探针 + SSE 探针，支持「重新运行」与「写入探针草稿」。
- `ConfigForm`：注册到 `plugins.bundle.config`，通过 `ctx.configForms.get('dsh-prompt-optimizer')` 读写；按字段构造 `set`/`unset` 操作，仅提交与当前值不同的字段。
- `probe-runner.ts`：服务端 JSON 过滤、`[data-composer-input]` 的 `innerText` 读取（`'\n'` 归一为空串）、SSE 逐帧计时与缓冲判定。
- `locale/zh.json`、`locale/en.json` 各 55 个扁平键 + `meta`，两文件键集合完全一致（实测）。

**构建与本地工具**

- `scripts/build.mjs`：服务端 ESM（external 宿主包）+ 客户端 CJS 包装成 `window.__ModuleLoader__.load({id, factory})`；核对包名后输出 `dist/index.js` 9,248 B（9.2 KB）、`dist/client.js` 54,281 B（54.3 KB）。
- `scripts/ui-probe.mjs`、`ui-config-probe.mjs`、`ui-inspect.mjs`：Edge headless 一次性 UI 证据采集。

**文档**

- 新增 `docs/spikes/host-contract-probes.md`：15 项探针结果、安装生命周期、配置契约偏差 3 条、OQ-02/03/04/05 回写、复现命令。
- 回写 `docs/spec` 5 份：00-overview §8 改为实测结果；03/04/06 说明 `.volatile()` 与插件自渲染设置页；11-open-questions §2 改为实测结果。

## 4. 发现的问题与风险

定级口径：

- **P1**：影响交付物可信度或工单核心结论，合入前应修。
- **P2**：不影响本轮结论成立，但会造成用户可见缺陷或后续返工，建议同批修。
- **P3**：观察项与清理项，可另开清理工单，不阻塞合入。

### P1 应修（影响工单 #1 交付物的可信度）

**P1-1 401/403 响应可能被降级成 `unknown`，抹掉工单 #1 要验证的鉴权结论（未复现，防御性）**
`src/client/probe-runner.ts:65-70`

```ts
const payload: unknown = await response.json()
if (response.status === 401 || response.status === 403) { /* fail 记录 */ }
```

`response.json()` 在状态判断之前执行。若宿主/网关对探针路由返回 401/403 且响应体不是 JSON（HTML 错误页、空体），`json()` 抛错落入 `catch`，7 项服务端探针全部变成 `unknown`「探针请求失败」。

定级理由：触发即吞掉工单核心结论——「鉴权确实生效」与「网络异常」落进同一个 `unknown`，而这正是 `connection.requestRejection` 探针存在的目的。本轮同源请求全部放行，未观测到非 JSON 的 401/403 响应体（见 §6.3），因此按防御性缺陷定级。

建议：先判 `response.status`，再 `await response.json().catch(() => undefined)`。

**P1-2 文档证据描述超出探针实际校验范围**
`docs/spikes/host-contract-probes.md:34` 记录 `connection.requestRejection` 为 pass，证据写作「同源浏览器请求放行；方法存在且调用成功」；但 `src/server/probes.ts:52-53` 只判断 `requestRejection` 是函数，**从未调用**它。

同一问题覆盖四条服务端存在性判据——它们实际都只验证「句柄是函数」：

| 探针                          | 探针实际校验                                            | 文档证据（`host-contract-probes.md`）             |
| ----------------------------- | ------------------------------------------------------- | ------------------------------------------------- |
| `webServer.register`          | `typeof === 'function'`（`src/server/probes.ts:46-47`） | 「为函数，探针路由返回 200」（:33）               |
| `connection.requestRejection` | `typeof === 'function'`（`:52-53`）                     | 「同源浏览器请求放行；方法存在且调用成功」（:34） |
| `llm.stream`                  | `typeof === 'function'`（`:57-61`）                     | 「为函数」（:35）                                 |
| `tools.register`              | `typeof === 'function'`（`:101-104`）                   | 「为函数」（:38）                                 |

其中 `webServer.register` 与 `connection.requestRejection` 两条另有脚本观测（探针路由返回 200、同源请求放行），观测结果被写进了同一栏，读者无法区分哪条证据来自代码、哪条来自手工观测。

影响：该文档定位是「可复核证据」，一旦证据与代码不符，后续工单会依据错误前提推进（例如误以为鉴权链路已验证、误以为工具已真正注册）。

建议：把「探针输出」与「脚本/手工观测」分列两栏；四条存在性判据的证据文案统一写「`ctx.X.Y` 为函数」，脚本观测（路由 200、同源放行）另记一栏。

### P2 建议修

**P2-3 配置保存的成功/失败提示会被 revision 更新立即清掉**
`src/client/ConfigForm.tsx:78-83` 的 effect 依赖 `[snapshot.revision, snapshot.value]`，命中后执行 `setStatus('idle')`；而 `save()` 在 `ConfigForm.tsx:151` 才 `setStatus('saved' | 'failed')`。宿主接受写入后必然推进 revision，于是 `role="status"` 提示（`ConfigForm.tsx:203-205`）几乎在同一帧被复位。
旁证：提交内 `scripts/ui-config-probe.mjs:90-91` 保存后读取 `[role="status"]`，本地证据 `.scratch/ui-probe/config-evidence.json`（绝对路径 `D:\dev\works\github\free5394\dsh-prompt-optimizer\.scratch\ui-probe\config-evidence.json`，已被 `.gitignore` 忽略）记录 `savedMessage: []`、`countdownAfterSave: "6"`——字段值已落盘，提示文本为空。
影响：用户点「保存」后没有任何持久反馈，只能靠字段值是否回填判断。
建议：成功/失败状态改为不随 revision 复位（例如仅 `update()` 复位），或用独立的 `useRef` 记录本次提交的结果并在 `revision` 变化时保留 3 秒。

**P2-4 revision 变化会静默丢弃未保存编辑**
同一处的 effect（`ConfigForm.tsx:78-83`）在 `snapshot.revision` 任何变化时用宿主值覆盖本地 `draft`。多标签页或另一入口写入配置时，用户正在编辑的内容直接消失且无提示。
建议：`draft` 仅在「未修改（`draft` 与 `snapshot.value` 等价）」时同步，或检测到本地已修改时提示「配置已在别处更新」。

**P2-5 `modelOverride` 的 `unset` 判断与 `configEvidence` 口径不一致，可能产生多余写操作**
`src/client/ConfigForm.tsx:135-138`

```ts
if (field.key === 'modelOverride' && value === null) {
  if (current[field.key] !== null) ops.push({ op: 'unset', path: [field.key] })
```

实测（`node` + schemastery 3.19.0）：`z.union([z.string(), z.const(null)]).default(null).volatile()` 的字段在缺省时 `.get()` 返回 `undefined` 而非 `null`，`JSON` 序列化得到 `{}`。因此 `current.modelOverride` 是 `undefined`，`undefined !== null` 恒真 → 每次保存都会附带一条空的 `unset`。提交内 `src/server/probes.ts:34-36` 已针对同一现象做归一化（`config.modelOverride ?? null`），`ConfigForm` 未同步该口径。
影响（仅就已观测到的部分）：产生多余写操作。宿主对「清除不存在路径」的判定未复现，见 §6.3。
建议：改用 `(current[field.key] ?? null) !== null`，与 `configEvidence` 保持同一口径。

**P2-6 `useInput.draftRev` 探针只是可读性检查，证据文案与实现不符**
`src/client/probe-runner.ts:142-148` 的判据是 `Number.isInteger(draftRev) && draftRev >= baseline`，几乎恒真；`EntryButton.tsx:26` 的 `useRef(draftRev)` 只在入口按钮挂载时取值，其真实含义是「插件加载时的 rev」，而证据文案写作「draftRev 打开时=…」（`probe-runner.ts:146`）。真正的递增验证由 `inputActions.setDraft` 探针完成（`DraftCard.tsx:173-188`）。
影响：卡片上会出现一条几乎必然 pass、语义又被文案写错的记录；该条只应算作「`draftRev` 字段可读」的检查，不构成递增验证。
建议：定位改为「`useInput.draftRev` 可读且为整数」的存在性检查，文案写「`draftRev` 可读=N（整数校验通过）」，递增验证仍由 `setDraft` 探针承担；探针总数保持 15 项，不因此增减。

**P2-7 探针路由无 HTTP 方法校验，鉴权缺失时 fail-open**
`src/index.ts:88-93` 的 `rejectRequest` 在 `connection.requestRejection` 不存在时返回 `undefined`，调用方即视为放行；两个 handler（`src/index.ts:133-143`、`146-173`）也不校验 `req.method`。
影响：任何方法（POST/PUT）都能触发探针并拿到宿主内部服务存在性、默认配置、模型选择等诊断信息；若宿主降级或改掉 `requestRejection`，路由即无鉴权。
建议：只接受 `GET`（否则 405），并在 `requestRejection` 缺失时返回 503 而非放行。

**P2-8 规格文档内部自相矛盾：§2 已实测，§3 仍标「待验证」**
`docs/spec/11-open-questions.md:19-37` §2（第 21 行起）已把 OQ-02/03/04 改为「已于 2026-12-04 实测」，但 §3「待验证清单（编码第 0 步）」（第 29 行起）7 条原样保留，其中第 1/2/3/4/6/7 条（第 31–34、36、37 行）正是本轮 spike 已给出结论的项（`setDraft` 行为、`useInput` 时机、`draftRev` 递增、`overlay` pointer-events、`requestRejection` 放行、SSE 缓冲）。
建议：§3 逐条标注「已验证（见 spike）」或收敛为剩余项（chip 清除、双会话切换）；同时 `docs/spec/00-overview.md:121-127` §9 变更记录只到 2026-12-04 的两次交互/结果模型改动，未补本次「spike 实测回写」一行，与历史惯例不符。

**P2-9 客户端缺少可重复的测试**
`test/` 下 19 例全部覆盖 `src/shared/*` 与 `src/server/probes.ts` 的纯函数（实测 19/19 pass）；`ConfigForm` 的校验与 ops 构造、`DraftCard.computeLayout`、`probe-runner.fetchServerProbes`/`runDomProbes` 的解析分支均无单测，仅靠一次性 headless 脚本验证，回归无法在 CI 里复现。
建议：至少为 `computeLayout`（纯函数，易测）、`fetchServerProbes`（可注入 `fetch` 桩）、`ConfigForm` 的 ops 构造抽出的纯函数补测。

**P2-10 探针标题硬编码中文，英文界面下不翻译**
`src/shared/probes.ts:38-54` 的 `PROBE_TITLES` 为中文常量，`DraftCard.tsx:299` 直接渲染；状态徽标走了 `t('status.*')`，标题没走。EN locale 下卡片出现中英混排。
建议：标题改为 `card.probe.<id>` 键并在两份 locale 中补齐；探针固定样本 `PROBE_DRAFT`（`DraftCard.tsx:28`）同理。

### P3 观察与清理

| #     | 位置                                                     | 问题                                                                                                                                                                               | 建议                               |
| ----- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| P3-11 | `src/shared/probes.ts:68-77`                             | `CLIENT_PROBE_IDS` 无人引用（`probe-runner.ts:30` 的 `KNOWN_IDS` 用的是 `SERVER_PROBE_IDS ∪ PROBE_TITLES` 键集）                                                                   | 删除或改为单一来源                 |
| P3-12 | `src/shared/probes.ts:116-120`                           | `describeDraft` 仅被测试引用，生产代码未使用                                                                                                                                       | 删除，或在卡片上真正使用           |
| P3-13 | `src/client/EntryButton.tsx:121`、`styles.ts:256`        | `data-dsh-po-draft-source` 节点与样式无任何读取方（DOM 对照实际读的是 `[data-composer-input]`）                                                                                    | 删除                               |
| P3-14 | `locale/zh.json:21,28-31,58-59`、`locale/en.json` 同位置 | `card.summary`、`card.portal`、`card.overlapOk`、`card.overlapBad`、`card.draftMatch`、`config.boolean.on/off` 共 7 个键无引用                                                     | 删除或接入                         |
| P3-15 | `src/server/probes.ts:47`、`:66`                         | 证据文案「路由已注册」只证明了 `register` 是函数；`0.2.2-rc.5` 版本号硬编码进运行时证据                                                                                            | 文案与实际校验对齐，版本号从宿主读 |
| P3-16 | `src/client/DraftCard.tsx:209-217`                       | `aria-modal="true"` 但背景未 `inert`/`aria-hidden`；Esc 在 document 冒泡阶段处理（`:145-148`），宿主若在捕获阶段处理会双触发；`ConfigForm.tsx:194` 的 hint 未用 `aria-describedby` | 补背景隔离与描述关联               |
| P3-17 | `src/client/styles.ts`（全文）                           | 无 `@media`：配置网格两列无窄屏断点；无 `prefers-reduced-motion`；tooltip `white-space: nowrap` + `max-width: 260` 在长文案下溢出                                                  | 补一条窄屏断点与动效降级           |
| P3-18 | `src/client/DraftCard.tsx:123-132`                       | 布局只在 `resize`/`scroll` 重算，锚点因布局变化（侧栏展开等）移动时不更新                                                                                                          | 加 `ResizeObserver`                |
| P3-19 | `src/client/DraftCard.tsx:177`                           | `writeDraft` 的 80 ms 定时器未在卸载时清理，回调会向已卸载组件 setState 并再发一次探针请求                                                                                         | 存 id 并在 effect 清理             |
| P3-20 | `src/client/ConfigForm.tsx:109-129`                      | `Number('')` 为 `0`，清空 `countdownSeconds` 输入框会静默保存为 0；`text` 字段 trim 后允许空串写入（`defaultTemplateId`、`templateDir` 无必填校验）                                | 空值显式拒绝或回填默认值           |
| P3-21 | `src/client/probe-runner.ts:201-206`                     | 帧数依赖服务端字符串 `event: probe`（无空格写法会让帧数归零）；80 ms 缓冲阈值无出处                                                                                                | 定义共享帧格式常量并注释阈值来源   |
| P3-22 | `src/index.ts:31-32`                                     | 注释称「profile 补丁里的 `name` 与包名一致」，实际 `name = 'prompt-optimizer'`，包名 `dsh-prompt-optimizer`                                                                        | 修正注释或对齐命名                 |
| P3-23 | `package.json:47,52,55`                                  | `build`/`prepack` 用 `npm run` 与 pnpm 混用；`@deepseek-ai/schemastery` 列为 `dependencies`（宿主自带同包，存在双副本风险）；无 `packageManager` 字段                              | 统一包管理器，评估改 peer          |
| P3-24 | 仓库层                                                   | `oxlint` 无配置文件（默认 96 条规则），未启用 React Hooks 等规则；`test` 脚本依赖 `test/*.test.ts` 由 Node 自行展开                                                                | 落一份 lint 配置                   |

## 5. 审核结论

**结论：可合入，附小修条件。**

依据：

1. 工程门禁全绿（实测）：`tsc --noEmit` 无错误、`oxlint src test scripts` 0 warning / 0 error、`node --import tsx --test test/*.test.ts` 19/19 pass、`pnpm run build` 正常产出 `dist/index.js` 与 `dist/client.js`。
2. 核心假设的证据按强度三分：**10 项行为实测**（`agentDefaultModel.currentSelection` 调用并记录返回值、`schemastery.Config` 默认值逐项比对、`slot.conversation.input.left`、`slot.shell.overlay` 计算样式、`useInput.draft` 逐字符比对、`inputActions.setDraft` 写回并观察 `draftRev` 递增、`portal.card` 父节点、`card.positioning` 矩形、`sse.stream` 逐帧计时；其中 `useInput.draftRev` 仅覆盖字段可读性，见 P2-6）；**4 项仅句柄存在性**（`webServer.register`、`connection.requestRejection`、`llm.stream`、`tools.register`，其中前两条另有脚本观测：探针路由返回 200、同源请求放行，见 P1-2）；**1 项 fail 已定退路**（`llmModels` 在 0.2.2-rc.5 不存在，降级为 `ctx.llm.stream`，已写进规格与 spike）。安装/卸载/重装生命周期、配置持久化、SSE 未被缓冲另有记录；属「假设被证伪并已调整」，不是隐藏债。
3. 未发现阻断级缺陷：不存在语义错误导致功能不可用的问题；主要风险集中在**证据可信度**（P1-1、P1-2、P2-6、P3-15）与**配置保存反馈**（P2-3、P2-4、P2-5）。

合入前最小清单（3 条，均为小改动）：

1. `probe-runner.ts:65-70` 先判状态后解析响应体（P1-1）。
2. `docs/spikes/host-contract-probes.md:33-38` 修正四条存在性判据的证据口径，并把「探针输出」与「脚本观测」分列（P1-2）。
3. `ConfigForm.tsx` 保存提示不随 revision 复位；`modelOverride` 判断改用 `?? null`（P2-3、P2-5）。

其余 P2/P3 不阻塞合入：P2-8（规格 §3 收敛与 §9 变更记录）随后续清理工单处理，其余作为观察项。

## 6. 覆盖清单与验证记录

### 6.1 覆盖清单

| 文件                                  | 结论     | 备注                                                                                                                 |
| ------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `cordis.patch.yml`                    | reviewed | 插入行 `id`/`name` 均为 `dsh-prompt-optimizer`，与 `package.json` 一致                                               |
| `package.json`                        | reviewed | 见 P3-23；`dsh.bundle.patch` 与 `dsh.client.platform/inject` 齐备                                                    |
| `pnpm-lock.yaml`                      | skipped  | 机器生成，未逐行核对                                                                                                 |
| `pnpm-workspace.yaml`                 | reviewed | 仅 `autoInstallPeers`/`allowBuilds`，无 `packages` 字段                                                              |
| `tsconfig.json`                       | reviewed | strict + `noUncheckedIndexedAccess`，`allowImportingTsExtensions` 适配 `.ts` 后缀导入                                |
| `tsconfig.build.json`                 | reviewed | 仅声明产出 `dist/types`，与 `package.json#types` 对齐                                                                |
| `icon/icon.png`                       | skipped  | 二进制资产                                                                                                           |
| `locale/zh.json`                      | reviewed | 55 键 + `meta`；与 `en.json` 键集合一致（实测）                                                                      |
| `locale/en.json`                      | reviewed | 同上                                                                                                                 |
| `src/index.ts`                        | reviewed | 见 P1-2 关联、P2-7、P3-22                                                                                            |
| `src/server/probes.ts`                | reviewed | 见 P1-2、P3-15；`configEvidence` 已正确处理 `default(null)` 的 `undefined`                                           |
| `src/shared/config.ts`                | reviewed | 默认值与 `docs/spec/03` 一致                                                                                         |
| `src/shared/probes.ts`                | reviewed | 见 P3-11、P3-12、P2-10                                                                                               |
| `src/client/index.tsx`                | reviewed | 三个槽位注册与 `configForms` 注入一致                                                                                |
| `src/client/EntryButton.tsx`          | reviewed | 见 P2-6、P3-13                                                                                                       |
| `src/client/DraftCard.tsx`            | reviewed | 见 P3-16、P3-18、P3-19、P2-10                                                                                        |
| `src/client/Tooltip.tsx`              | reviewed | 视口内 clamp 与 portal 正确                                                                                          |
| `src/client/ConfigForm.tsx`           | reviewed | 见 P2-3、P2-4、P2-5、P3-16、P3-20                                                                                    |
| `src/client/probe-runner.ts`          | reviewed | 见 P1-1、P2-6、P3-21                                                                                                 |
| `src/client/locale.ts`                | reviewed | 直接 import 两份 JSON，`meta` 被 `flatten` 过滤，单一来源                                                            |
| `src/client/styles.ts`                | reviewed | 全部使用 `--dsw-alias-*` token；见 P3-17                                                                             |
| `src/client/types.ts`                 | reviewed | 宿主类型最小面与 `dsh-client-ui-settings` 的 `ConfigFormSnapshot` 字段一致（已核对宿主 d.ts）                        |
| `scripts/build.mjs`                   | reviewed | 输出名与 `exports` 对齐（实测产物 `dist/client.js`）                                                                 |
| `scripts/ui-probe.mjs`                | reviewed | Edge 路径硬编码（本地工具，见 P3 备注）                                                                              |
| `scripts/ui-config-probe.mjs`         | reviewed | 同上；未断言保存提示文本（P2-3 旁证）                                                                                |
| `scripts/ui-inspect.mjs`              | reviewed | 19 行诊断脚本：遍历三个设置路由抓 `innerText` 并截 `settings.png` 到 `.scratch/`（gitignored），不触碰受版本控制文件 |
| `test/probes.test.ts`                 | reviewed | 覆盖 `probeResult`/`summarizeProbes`/`draftsMatch`/`describeDraft`/`CONFIG_DEFAULTS`                                 |
| `test/server-probes.test.ts`          | reviewed | 覆盖缺服务、抛错、默认值漂移、`parseServerProbes` 过滤                                                               |
| `docs/spikes/host-contract-probes.md` | reviewed | 见 P1-2、P2-8                                                                                                        |
| `docs/spec/00-overview.md`            | reviewed | §8 实测结果回写正确；§9 缺本次记录（P2-8）                                                                           |
| `docs/spec/03-data-model.md`          | reviewed | `.volatile()` 契约与代码一致                                                                                         |
| `docs/spec/04-api.md`                 | reviewed | 设置页渲染方式与代码一致                                                                                             |
| `docs/spec/06-ui.md`                  | reviewed | 同上                                                                                                                 |
| `docs/spec/11-open-questions.md`      | reviewed | §2 实测回写正确；§3 待验证清单未同步（P2-8）                                                                         |

### 6.2 验证命令与结果（本次实测）

| 命令                                              | 结果                                                                                                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile --ignore-scripts` | 成功；`dependencies` 1 个、`devDependencies` 8 个                                                                                                                                                          |
| `pnpm run typecheck`（`tsc --noEmit`）            | exit 0                                                                                                                                                                                                     |
| `pnpm run lint`（`oxlint src test scripts`）      | 19 文件 96 规则，0 warning / 0 error                                                                                                                                                                       |
| `pnpm test`                                       | 19 tests / 9 suites，19 pass / 0 fail（多次重跑，单次 291–471 ms）                                                                                                                                         |
| `pnpm run build`                                  | `dist/index.js` 9,248 B（9.2 KB）、`dist/client.js` 54,281 B（54.3 KB）                                                                                                                                    |
| schemastery 行为探针（临时脚本）                  | `new Config({})` 的 `modelOverride.get()` 返回 `undefined`；`maxInputChars: 500`、`countdownSeconds: 61`、`stream: 'yes'` 均抛校验错误；`modelOverride: 'a'`（非 `provider/model` 形式）**被 schema 接受** |

> 补充：`modelOverride: 'a'` 被 schema 接受意味着 `provider/model` 格式只在 `ConfigForm.tsx:122` 的正则里强制，直接写 settings 或其它入口可绕过。若后续有服务端消费该字段，建议把正则下沉为 `z.string().pattern(...)`。

### 6.3 未在本轮复现的项

- **UI 运行时行为**：15 项探针的浏览器侧结果、卡片定位/焦点/SSE 分块，引用提交内 `docs/spikes/host-contract-probes.md` 记录，未在本次审核重跑。复现需先初始化 profile 并启动服务：

  ```powershell
  dsh --profile po-web --from-default-profile web --dump-config
  dsh plugin --profile po-web add .
  dsh --profile po-web --port 3099 --no-open
  node scripts/ui-probe.mjs "http://127.0.0.1:3099/?token=<TOKEN>" .scratch/ui-probe
  node scripts/ui-config-probe.mjs "http://127.0.0.1:3099/?token=<TOKEN>" .scratch/ui-probe
  ```

- **P1-1 的非 JSON 401/403 路径**：本轮同源请求全部放行，未观测到响应体为 HTML 或空体的 401/403。
- **P2-5 的宿主侧后果**：`unset` 指向不存在的路径时宿主是否判为保存失败，需实际对宿主 `settings` 服务发一次「清除不存在路径」的写入才能定论；本轮只确认了多余写操作的存在条件。
