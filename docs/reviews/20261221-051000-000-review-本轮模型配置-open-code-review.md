# 本轮「设置页默认模型与推理等级」open-code-review（OCR）审核报告

- 评审对象：基点 `91d8948` → 对象 `ab481a6`（分支 dsh-0c552048-ad8e），共 10 个提交、51 个文件（+2824/−274）
- 评审角色：ocr-reviewer（open-code-review 轴，只读评审；不修改 src/test、不提交、不推送）
- OCR 原始结果：`.scratch/review/ocr-本轮模型配置.json`（未改动；去除 thinking 字段的评论清单另存 `.scratch/review/ocr-comments-clean.json`）

## 1. OCR 命令与覆盖

执行的 OCR 命令（原生模式，区间对比 + Analysis）：

```
ocr review --audience agent --analysis --format json \
  --from 91d8948 --to ab481a6 \
  --background "dsh-prompt-optimizer 插件「设置页默认模型与推理等级」任务：新增配置项 reasoningEffort、设置页模型/等级两个原生下拉（三态降级）、GET /models 路由（60s 缓存）、/optimize 请求体 reasoningEffort 与 sessionModel 透传、prepareOptimize 按 source 区分 http/tool、工具只读配置、verify:ui:host 启动前构建与插件加载断言、规格回写与 ADR-013、探针/断言扩展、交付证明约定。" \
  --output .scratch/review/ocr-本轮模型配置.json
```

- 退出码 0；`review_status: complete`；session `d60a3974-8bfc-4fd4-bbc7-0c93296f012a`
- Review 用量：26 个文件、36 条评论、约 201 万 tokens、耗时 16m8s
- Analysis：`execution_status: completed`、`declared_completion: complete`（约 78 万 tokens）
- 评论分布：low 27 条、medium 9 条、high/critical 0 条

**覆盖缺口（manifest.coverage）**：选中 26 个文件全部完成（reused/failed/waived 均为空），另有 25 个变更文件被排除：

- 全部 `docs/**` 与 `AGENTS.md`、`CONTRIBUTING.md`、`GLOSSARY.md`：`unsupported_ext`（OCR 不审 Markdown）
- 全部 `test/*.ts`（13 个）：`default_path`（默认路径排除）

即：本轮的规格回写（04-api、08-acceptance、ADR-013 等）与全部测试改动未进入 OCR 逐行审查。规格矛盾（见 Analysis）由 OCR 的 Analysis 阶段跨文件读出，非 Review 逐行产物；测试质量只能靠单测执行结果与后续人工/交叉审核覆盖。

## 2. OCR Analysis（原样转写）

以下为 OCR Analysis 的 Markdown 原样转写（保留标题、表格与列表；未作删改）：

### 结论

本次对比在 dsh-prompt-optimizer 插件中落地「设置页默认模型与推理等级」：新增第 6 项配置 `reasoningEffort`、设置页模型/等级两个原生下拉（三态降级）、`GET /models` 路由（60 秒缓存），并让 `/optimize` 请求体携带 `reasoningEffort` 与 `sessionModel`，模型路由从「配置覆盖 → 宿主默认」变为「配置覆盖 → 会话模型 → 宿主默认」。改动与规格（04-api §2/§4/§5.3、08-acceptance AC-M1–M4）一致，单测覆盖面完整；主要遗留问题是 04-api §4 字段表与代码在「配置等级 vs 请求体等级谁优先」上表述矛盾，以及降级文本框路径下旧的 `reasoningEffort` 值无法通过 UI 清除的边缘行为。

### 行为变化（Before / After）

| 场景                   | Before                                                                  | After                                                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 设置页模型字段         | 纯文本框，手填 `provider/model`（非法格式拒绝保存）                     | 清单可用时原生 `<select>`，按 provider `<optgroup>` 分组、首项「跟随主会话默认（当前：…）」；清单失败/为空时仍降级回文本框并显示降级说明                                                                 |
| 推理等级配置           | 不存在（配置共 5 项）                                                   | 新增 `reasoningEffort`（默认 `null`=模型默认），与模型同排一格的下拉；未选具体模型时置灰，切到无等级模型时清值并置灰，清单降级时隐藏                                                                     |
| `GET /models`          | 路由不存在                                                              | 新路由：聚合 `llm.listProviders/listModels/resolveModelInfo`，单条失败记入 `failures` 不阻断其余；无 llm/缺接口/枚举抛错一律 200 + 空清单；按 `llm` 句柄身份缓存 60 秒                                   |
| `/optimize` 模型路由   | `modelOverride` 非空用覆盖（非法不回退），否则宿主 `currentSelection()` | 优先级变为「配置覆盖 → 请求体 `sessionModel`（仅 http 来源）→ 宿主默认」                                                                                                                                 |
| `/optimize` 请求体     | 只校验既有字段                                                          | 新增 `reasoningEffort`（非空字符串）与 `sessionModel`（含非空 provider/model，可带等级）校验，非法返回 `E_BAD_REQUEST`；配置模型时服务端还用 `resolveModelInfo` 校验等级，不支持返回 `E_NO_MODEL`（409） |
| 卡片发起请求           | 请求体只有 mode/templateId/stream/prompt                                | 打开卡片时快照主会话模型选择（宿主 `useProjection('modelSelection')`，pending 优先于 lastUsed），随每次请求透传 `sessionModel`；仅在配置了具体模型时携带配置的 `reasoningEffort`                         |
| 工具 `optimize_prompt` | 与 HTTP 共用管线                                                        | `prepareOptimize` 按 `source: 'tool'` 区分：忽略请求体里的 `sessionModel`/`reasoningEffort`，只读配置；配置了等级时同样随 `llm.stream` 下发并校验                                                        |

### 机制与兼容性要点

- **等级解析顺序**：配置模型时取「请求体 `reasoningEffort` ?? 配置 `reasoningEffort`」；跟随会话时取「`sessionModel.reasoningEffort` ?? 宿主默认选择的等级」。客户端只在 `modelOverride` 非空时把配置等级放进请求体，所以正常 UI 流程里两者一致；但第三方调用者可以在请求体里覆盖配置等级。注意 04-api §4 字段表写的是「服务端以配置的推理等级为优先，其次用本字段覆盖」，与同节「解析」段落和代码/测试（请求体优先，`test/routes.test.ts` 断言 body `low` 覆盖配置 `high`）相互矛盾。
- **`supportsEffort` 的严格口径**：配置模型 + 配置等级时，若 `resolveModelInfo` 返回的 `reasoning.efforts` 为空或缺失，直接视为不支持并返回 `E_NO_MODEL`（注释声明「宿主未返回等级信息时视为不支持」）。默认 `reasoningEffort: null` 的存量配置不受影响；只有通过新 UI 显式保存了等级的配置才会进入这条新失败路径。
- **降级文本框的等级残留**：模型清单降级为文本输入时等级下拉被隐藏（`kind: 'effort'` 渲染 null），但 `parseDraft` 仍会从草稿保留非空的 `reasoningEffort`。若配置里已有 `modelOverride` + 等级，用户在降级模式下把模型改成另一个不支持该等级的模型，保存后服务端会以 `E_NO_MODEL` 拒绝每次优化，而 UI 没有提供清除等级的入口；同理清空模型只 unset `modelOverride`，等级作为孤儿值留在配置里（服务端跟随会话时会忽略它，无直接危害）。
- **缓存语义**：`GET /models` 缓存按 `llm` 句柄身份失效，无手动失效入口（`clearModelsCache` 仅测试使用）；宿主侧 60 秒内新增/移除模型或瞬时失败都会以旧清单/空清单呈现，设置页会相应降级到文本输入最长 60 秒。
- **存量兼容**：旧配置缺 `reasoningEffort` 键时，`configFromValues`/`readRuntimeConfig`/`configEvidence` 均按 `?? null` 归一化，探针期望值同步到 6 键，不会误报漂移；宿主未提供 `useProjection` 时回退旧 `ConnectedButton` 路径，不透传 `sessionModel`，服务端照旧回落 `currentSelection()`；宿主缺 `listProviders/listModels` 时 `/models` 退回默认模型单条。
- **验证脚本**：`verify:ui:host` 现在先 `pnpm run build` 再起宿主（修复全新 worktree 中宿主 import 不到 `dist/` 导致所有路由 404、15 秒后才超时的旧问题），并新增 `assertPluginLoaded`（`/templates` 返回 404 即刻抛出宿主 err log 里的 import 失败行）；host-smoke 与 ui-config 断言扩展到 `/models`、模型/等级控件形态与 AC-M3/M4 请求体取证。
- **范围外改动**：`AGENTS.md` 新增「改动完成并通过验证后可直接提交（按类型拆分提交），不必等用户另行指示」的流程约定，属团队工作流策略变更，随本功能一并进入，需维护者确认是否有意在此 PR 中定稿。

### 验证与限制

- 单测（源码审查，未在本环境执行）：`test/models-route.test.ts` 覆盖聚合、单条失败、缺接口降级、缓存命中与 405；`test/optimize.test.ts` 覆盖新字段校验与两级解析函数；`test/routes.test.ts` 覆盖等级随 `llm.stream` 下发、不支持等级 409、sessionModel 透传；`test/tool.test.ts` 覆盖工具忽略请求体新字段；`test/config-form.test.ts` 覆盖下拉三态、分组、同排布局、切换清值与 unset 操作序列。
- 未验证项：所有测试均为源码内断言，本次对比没有真实宿主执行记录。宿主集成面——`useProjection('modelSelection')` 投影的真实形状、`llm.listProviders/listModels/resolveModelInfo` 是否存在且签名一致、宿主 `llm.stream` 接受 `reasoningEffort` 选项——只有规格声明（04-api §10「稳定」），需真机 `pnpm run verify:ui:host` 确认。
- 04-api §4 字段表与「解析」段落的优先级矛盾未在本对比中修正。

### Pre-merge maintainer decisions

- **文档修正（建议必改）**：04-api §4 `reasoningEffort` 字段表的「服务端以配置的推理等级为优先，其次用本字段覆盖」与代码（`resolveReasoningEffort` 取 `requested ?? config.reasoningEffort`）、解析段落及 `test/routes.test.ts` 断言矛盾；按实际实现（请求体优先）改写表格措辞，避免后续调用方按表格语义实现。
- **验收检查（真机）**：在有真实模型的宿主上跑 `pnpm run verify:ui:host`，通过条件：设置页模型/等级下拉按 provider 分组渲染，保存模型+等级后 ui-config 探针捕获的 `/optimize` 请求体带该 `reasoningEffort`，host-smoke 的 `/models` 未带会话 401、带会话 200 且 `providers`/`failures` 为数组。
- **已知边缘（可接受或后续修）**：降级文本框路径下旧的 `reasoningEffort` 无法通过 UI 清除，换模型后可能持续 `E_NO_MODEL`；如接受，建议至少在降级说明中提示用户该情况。

## 3. 逐条核实（Step 3）

把 36 条 OCR 评论（含 low）全部当作待核实 claim，区分 Reproduced / Uncertain。核实手段限于：只读源码/规格/测试文件、grep 定位、以及一条最小复现脚本（`node` 直调 `prepareOptimize`，脚本已删、未进仓库）。未自动修复任何项。

**判定口径**：源码可直接检视的事实判 Reproduced（含「结构成立但影响属推演」的注明）；需要真实宿主运行时序或跨运行组合才能坐实的判 Uncertain，并写明缺什么证据。

### 3.1 Reproduced（34 条）

#### OCR-00（low/documentation，src/shared/config.ts:21-22）

- OCR claim（原样）：接口注释未说明 `reasoningEffort` 的生效前提。规格（03-data-model.md）明确该值「仅在指定具体模型（modelOverride 非空）时生效」，与 `modelOverride` 的注释粒度保持一致可避免使用方误以为它会独立生效。
- OCR 建议（原样）：
  > /** 推理等级；仅在 `modelOverride` 非空时生效，null 表示跟随模型默认。 */
  > readonly reasoningEffort: string | null
- 核实结论（R）：源码观察：`docs/spec/03-data-model.md:20` 明确「仅在指定具体模型（modelOverride 非空）时生效」；`src/shared/config.ts:21-22` 注释只写「null 表示跟随模型默认」，未写生效前提。事实成立，属文档改进建议。

#### OCR-01（low/documentation，scripts/host-smoke.mjs:22-25）

- OCR claim（原样）：文件头部注释与常量注释没有随本次改动更新：注释仍写「插件注册的两条只读路由」，但实际已有 templates/probe/models 三条；开头的流程清单（1~4）也缺少新增的「带会话访问 /models」步骤。注释与实现不一致会误导后续维护者。
- OCR 建议（原样）：
  > /** 插件注册的三条只读路由（与 `src/index.ts` 的路径常量一致）。 */
  > const TEMPLATES_PATH = '/dsh-prompt-optimizer/templates'
  > const PROBE_PATH = '/dsh-prompt-optimizer/probe'
  > const MODELS_PATH = '/dsh-prompt-optimizer/models'
- 核实结论（R）：源码观察：`scripts/host-smoke.mjs:22` 注释仍写「插件注册的两条只读路由」，而紧随其后的常量已是 templates/probe/models 三条（22-25 行）；文件头流程清单（10-13 行）也只列 1~4 步、缺「带会话访问 /models」步骤。

#### OCR-02（low/maintainability，scripts/verify-ui-host.mjs:190-193）

- OCR claim（原样）：URL 路径 `/dsh-prompt-optimizer/templates` 在这里内联硬编码，而 `scripts/host-smoke.mjs` 与 `src/index.ts` 中同一契约路径都提取了常量（TEMPLATES_PATH 等）。建议同样提取成文件级常量，避免插件路由路径变化时此处的加载断言悄悄失效（虽然它只用于 404 检测，路径写错会导致断言永远通过，失去保护意义）。
- OCR 建议（原样）：
  > /** 插件只读路由之一，用于探活插件是否被宿主加载（与 host-smoke.mjs 的常量一致）。 */
  > const TEMPLATES_PATH = '/dsh-prompt-optimizer/templates'
  >
  > // ...
  > const response = await fetch(`${origin}${TEMPLATES_PATH}`, {
  > redirect: 'manual',
  > signal: AbortSignal.timeout(5000),
  > })
- 核实结论（R）：源码观察：`scripts/verify-ui-host.mjs:190-193` 内联硬编码 `/dsh-prompt-optimizer/templates`；`scripts/host-smoke.mjs` 与 `src/index.ts` 确有同名常量。判断项（一致性建议）。

#### OCR-03（low/maintainability，src/server/routes.ts:45-48）

- OCR claim（原样）：`clearModelsCache` 当前只有 `test/models-route.test.ts` 在用，生产路径没有任何调用方。这意味着模型清单缓存只能等 60s TTL 自然过期，`POST /reload` 等运维动作不会主动失效它；若宿主在 TTL 内新增了模型，设置页下拉最长会滞后一分钟。建议确认这是有意为之（注释里写明取舍），或在 reload 处理里调用它。
- 核实结论（R）：grep 证实：`clearModelsCache` 仅在 `src/server/routes.ts:46` 定义、`test/models-route.test.ts:114` 使用，生产代码零调用方。缓存失效只能等 60s TTL。

#### OCR-04（low/maintainability，src/server/host.ts:22-34）

- OCR claim（原样）：`LlmReasoningEffortInfo` 与 `LlmResolvedModelInfo.reasoning` 的形状和 `shared/api.ts` 里的 `ModelEffort` / `ModelReasoning` 完全相同，却各自独立定义且无类型关联；两侧字段后续演进（如增加 `defaultEffort` 语义差异）容易漂移不同步。`host.ts` 本已从 `../shared/api.ts` 导入 `ModelRoute`，建议让 host 侧类型直接复用 shared 定义（或用 `Pick`/别名），收敛为单一来源。
- OCR 建议（原样）：
  > import type { ModelEffort } from '../shared/api.ts'
  >
  > /** 宿主 `resolveModelInfo` 的返回里本插件读取的部分。 */
  > export interface LlmResolvedModelInfo {
  > readonly reasoning?: {
  > readonly efforts: readonly ModelEffort[]
  > readonly defaultEffort?: string
  > }
  > }
- 核实结论（R）：源码观察：`src/server/host.ts:22-34` 的 `LlmReasoningEffortInfo` 与 `src/shared/api.ts:105-113` 的 `ModelEffort`/`ModelReasoning` 字段完全同构（id/name、efforts/defaultEffort），且 host.ts 已 import `../shared/api.ts` 的 `ModelRoute`。判断项（收敛单一来源）。

#### OCR-05（low/maintainability，src/server/confige-schema.ts:39-43）

- OCR claim（原样）：`reasoningEffort` 的 schema 只约束为 `string`，空串或任意空白字符串都能被设置页持久化。非法值仅在「配置模型覆盖 + 宿主支持 resolveModelInfo」时才会被管线层的 `supportsEffort` 拦截；跟随会话默认（`modelOverride === null`）时，`resolveReasoningEffort` 会把配置里的等级静默丢弃，无效配置既不生效也无提示，排查困难。建议至少加非空约束（`z.string().min(1)`），若等级值域可枚举则用枚举约束。
- OCR 建议（原样）：
  > reasoningEffort: describe(
  > z.union([z.string().min(1), z.const(null)]),
  > CONFIG_DEFAULTS.reasoningEffort,
  > '推理等级；null 表示跟随模型默认',
  > ),
- 核实结论（R）：源码观察：`src/server/confige-schema.ts:39-43` schema 为 `z.union([z.string(), z.const(null)])`，无非空约束；配合 `src/server/optimize.ts` 的 `resolveReasoningEffort`（modelOverride 为 null 时直接忽略配置等级）确证「无效配置静默不生效」路径存在。

#### OCR-06（low/documentation，scripts/host-smoke-assert.ts:22-25）

- OCR claim（原样）：HostSmokeEvidence 的接口文档注释里，被排除在类型外的诊断字段示例只列了 `templatesBodySnippet`、`probeBodySnippet`，本次新增的 `modelsBodySnippet`（host-smoke.mjs 非 200 时采录）没有同步更新。按该注释自身的设计意图（诊断字段留给人工看、不进类型），应把新字段补进示例，避免注释与实际采集口径再次漂移。
- OCR 建议（原样）：
  > - 只声明判定真正读的字段：探针多写的诊断字段（`templatesBodySnippet`、
  > - `modelsBodySnippet`、`probeBodySnippet`）留给人工看，不进类型——类型里挂着却永不读，
  > - 就是「采集了不判定」的温床。
  >   */
- 核实结论（R）：源码观察：`scripts/host-smoke-assert.ts:20-25` 注释的排除示例只列 `templatesBodySnippet`/`probeBodySnippet`；`scripts/host-smoke.mjs` 新增采集 `modelsBodySnippet`（models 非 200 分支）。

#### OCR-07（low/maintainability，scripts/verify-ui-host.mjs:189-194）

- OCR claim（原样）：assertPluginLoaded 只发一次请求且没有网络错误兜底：若此刻宿主恰好出现瞬时网络错误（连接被重置等，而非 404），fetch 会直接抛出 AbortError/网络错误，被 main 的 catch 捕获后报出的是泛化错误信息，既丢失了本函数精心准备的「宿主未加载插件 + err log 提示」诊断，也可能在宿主刚就绪时偶发误报。建议对非 404 的判定保留，但对网络异常加一次短重试（或捕获后视作「待确认」再查一次），让加载断言更稳。
- OCR 建议（原样）：
  > async function assertPluginLoaded(origin) {
  > let response
  > try {
  > response = await fetch(`${origin}/dsh-prompt-optimizer/templates`, {
  > redirect: 'manual',
  > signal: AbortSignal.timeout(5000),
  > })
  > } catch {
  > // 瞬时网络错误不等同于插件未加载：稍等后重试一次再下结论。
  > await sleep(500)
  > response = await fetch(`${origin}/dsh-prompt-optimizer/templates`, {
  > redirect: 'manual',
  > signal: AbortSignal.timeout(5000),
  > })
  > }
  > if (response.status !== 404) return
- 核实结论（R）：源码观察：`scripts/verify-ui-host.mjs:189-194` 无 try/catch，单次 fetch，网络异常会直达 main 的 catch。判断项（健壮性建议，非确认缺陷）。

#### OCR-08（low/maintainability，src/client/EntryButton.tsx:80-86）

- OCR claim（原样）：ProjectedButton 与 ConnectedButton 对 phase/draft/draftRev 的三段 useInput 订阅完全重复，后续新增订阅字段需同步改两处。建议提取公共订阅逻辑（如自定义 hook useInputFields(useInput) 或让 ConnectedButton 接受可选的 selection 参数），仅保留投影订阅的差异部分。
- OCR 建议（原样）：
  > function useInputFields(useInput: SnapshotSelectorHook<InputState>) {
  > const phase = useInput((state) => state.phase)
  > const draft = useInput((state) => state.draft)
  > const draftRev = useInput((state) => state.draftRev)
  > return { phase, draft, draftRev }
  > }
- 核实结论（R）：源码观察：`src/client/EntryButton.tsx` 的 `ProjectedButton`（80-86 行区域）与 `ConnectedButton`（~66 行区域）对 phase/draft/draftRev 的三段 useInput 订阅逐字相同。

#### OCR-09（low/maintainability，src/client/EntryButton.tsx:218-224）

- OCR claim（原样）：有效性判断只校验 `!== ''`，未处理纯空白字符串：空白 reasoningEffort 会被判定有效并随请求体下发，空白 modelOverride 也会作为 modelLabel 渲染。建议对字符串先 trim 再判断，与配置侧「非空字符串」的语义保持一致。
- OCR 建议（原样）：
  > const override = typeof runtime.modelOverride === 'string' ? runtime.modelOverride.trim() : ''
  > const effort = typeof runtime.reasoningEffort === 'string' ? runtime.reasoningEffort.trim() : ''
  > const reasoningEffort = override !== '' && effort !== '' ? effort : undefined
- 核实结论（R）：源码观察：`src/client/EntryButton.tsx:218-224` 只判 `!== ''`，未 trim。注意配置保存路径 `parseDraft`（`src/client/config-ops.ts`）有 trim，因此空白值主要来自宿主快照直透路径，触发面窄；事实成立、影响低。

#### OCR-10（low/maintainability，src/client/index.tsx:73-76）

- OCR claim（原样）：对 reasoningEffort 仅做 `typeof === 'string'` 校验即采纳宿主快照的任意字符串（含空白），无效值会一路下发到服务端触发「配置的推理等级不可用」报错而非回落默认。虽然服务端有 supportsEffort 兜底，但客户端可在此处收窄（如 trim 后判空），把无效配置提前降级为「跟随模型默认」，避免用户请求直接失败。
- OCR 建议（原样）：
  >       reasoningEffort:
  >         typeof value.reasoningEffort === 'string' && value.reasoningEffort.trim() !== ''
  >           ? value.reasoningEffort.trim()
  >           : fallback.reasoningEffort,
- 核实结论（R）：源码观察：`src/client/index.tsx:73-76` 对 reasoningEffort 仅 `typeof === 'string'` 即采纳，未 trim。与服务端 `supportsEffort` 校验衔接后，空白值会在服务端报「配置的推理等级不可用」。

#### OCR-11（low/maintainability，scripts/ui-config-assert.ts:95-97）

- OCR claim（原样）：CONFIG_FIELD_LABELS 按 `config.field.` 前缀从 zh.json 反查并隐式依赖词典内容作为期望集合。目前 zh.json 的 6 个键与 ConfigForm 渲染的 6 个字段一一对应（已核对），但 ConfigForm 中还存在 `translate('config.field.' + issue.field)` 这类非字段标签的用法；将来任何人往 locale 加一个仅用于错误提示/占位符的 `config.field.*` 键，断言期望就会静默变化，产生与 UI 无关的假失败。建议改为显式键名清单（如 `['config.field.defaultTemplateId', ...]`）再 map 成文案，既保留「改文案不用改断言」，又不把无关键混进期望集合。
- OCR 建议（原样）：
  > /** 设置页渲染字段的词典键；只列真实渲染字段，避免 locale 新增提示键污染期望集合。 */
  > const CONFIG_FIELD_KEYS = [
  > 'config.field.defaultTemplateId',
  > 'config.field.templateDir',
  > 'config.field.maxInputChars',
  > 'config.field.stream',
  > 'config.field.modelOverride',
  > 'config.field.reasoningEffort',
  > ] as const
  >
  > const CONFIG_FIELD_LABELS = CONFIG_FIELD_KEYS.map((key) => ZH_DICT[key] ?? key)
- 核实结论（R）：源码观察：`scripts/ui-config-assert.ts:95-97` 用 `key.startsWith('config.field.')` 反查；当前 6 键与 ConfigForm 渲染字段一一对应（已核对 zh.json:37-42 区域与 FIELDS），隐式依赖成立，判断项。

#### OCR-12（low/maintainability，scripts/ui-config-assert.ts:66-70）

- OCR claim（原样）：OptimizeRequestEvidence 声明了 readonly mode 与 templateId，但 evaluateConfigEvidence 的断言逻辑从未读取它们（已正则确认 0 个读取点），只在探针 fulfill mock 里用于构造响应，属于「声明了却永不读」的死类型字段。若确为留给人工排查的诊断用途，建议加注释说明；否则应从接口中移除，与文件头部「只声明判定真正读的字段」的约定保持一致。
- 核实结论（R）：grep 证实：`scripts/ui-config-assert.ts` 断言逻辑（evaluateConfigEvidence）只读 `request.prompt`/`request.reasoningEffort`/`request.sessionModel`（AC-M3 段），`mode`/`templateId` 仅在 `OptimizeRequestEvidence` 接口声明（66-70 行），确为「声明了却永不读」。

#### OCR-13（low/bug，scripts/ui-config-probe.mjs:123-124）

- OCR claim（原样）：这里的 20s 定时器在 Promise.race 结束后不会被清除；若 captured 先 settle，setTimeout 仍会在 20s 后触发一次无意义的 resolve，且 captured Promise 在未捕获到请求时永不 settle，属于悬挂异步资源。虽然进程随后退出影响有限，但建议保存 timer id 并在 race 后 clearTimeout，必要时给 captured 加最终兜底 settle，避免 route 回调在 unroute 前后再次调用已废弃的 resolveBody。
- OCR 建议（原样）：
  > let clearCaptureTimeout
  > const timeout = new Promise((resolve) => {
  > const timer = setTimeout(() => resolve(undefined), 20_000)
  > clearCaptureTimeout = () => clearTimeout(timer)
  > })
  > const optimizeRequestBody = (await Promise.race([captured, timeout])) ?? null
  > clearCaptureTimeout?.()
- 核实结论（R）：源码观察：`scripts/ui-config-probe.mjs:123-124` 的 20s timeout Promise 在 race 后不清理；captured 若未捕获请求永不 settle。进程随后退出，实际影响有限。

#### OCR-14（low/maintainability，scripts/ui-config-assert.ts:19-21）

- OCR claim（原样）：模块顶层 readFileSync + JSON.parse 没有任何错误处理：locale/zh.json 缺失、路径变动或 JSON 非法时会在模块加载阶段抛出异常，报错堆栈与「词典缺失」这一真实原因相距较远，难以定位。建议包一层 try/catch，失败时给出明确错误信息（或至少 fail-fast 时说明是 zh.json 加载失败），并考虑校验 `config.field.*` 键确实存在，避免静默退化为空数组导致断言全量假失败。
- 核实结论（R）：源码观察：`scripts/ui-config-assert.ts:19-21` 模块顶层 `readFileSync + JSON.parse`，无错误处理。

#### OCR-15（low/maintainability，scripts/ui-config-probe.mjs:243-246）

- OCR claim（原样）：新增采集逻辑大量依赖固定 waitForTimeout（80/300/400/600ms）等待下拉切换、保存回写等异步生效：慢速 CI 上可能采集到中间态（如保存回写未完成就读 inputValue，导致 savedModelValue/savedEffortValue 被误判为空），快速环境又白白拖慢探针。建议对关键状态改用可轮询等待，例如保存后轮询 `[role="status"]` 出现成功文案、或用 expect-poll 等待 inputValue 达到期望值，固定 sleep 只保留给无状态信号的间隙。
- OCR 建议（原样）：
  >         await section.locator('[data-dsh-po-config-save]').click()
  >         await page
  >           .locator('[role="status"]')
  >           .filter({ hasText: /已保存|保存成功/ })
  >           .first()
  >           .waitFor({ timeout: 5_000 })
  >           .catch(() => {})
  >         await page.waitForTimeout(200)
  >         evidence.savedModelValue = await model.inputValue().catch(() => null)
  >         evidence.savedEffortValue = await effort.inputValue().catch(() => null)
- 核实结论（R）：源码观察：`scripts/ui-config-probe.mjs` 采集逻辑大量固定 waitForTimeout（80/300/400/600ms 等，240-246、268-282 行区域）。判断项（CI 稳定性建议）。

#### OCR-16（low/bug，src/client/ConfigForm.tsx:478-480）

- OCR claim（原样）：当已选模型在清单中但 `reasoning.efforts` 为空、且草稿残留非空 `reasoningEffort`（例如该模型曾在服务端暴露过等级，后清单变更移除）时：`effortDisabled` 为真使 `effortMissing` 恒为 false，不会补临时项；受控 select 的 `value={effort}` 找不到任何匹配 option，浏览器渲染为空白选中态。用户看到的等级控件为空，但保存时 `parseDraft` 仍会把这个残留等级原样写回，显示与实际保存值不一致。建议在 `effortOptions.length === 0 && effort !== ''` 时也补一个同值临时项（可 disabled），或在此场景直接清空草稿等级。
- OCR 建议（原样）：
  >             const effortDisabled = disabled || current === '' || effortOptions.length === 0
  >             const effortMissing =
  >               !effortDisabled && effort !== '' && !effortOptions.some((item) => item.id === effort)
  >             // 模型没有任何等级选项且残留等级非空时，同样补一个临时项，
  >             // 避免受控 select 因 value 无匹配 option 而渲染成空白选中态。
  >             const effortOrphanVisible = effortOptions.length === 0 && effort !== ''
- 核实结论（R）：源码观察：`src/client/ConfigForm.tsx:478-480` `effortDisabled` 含 `effortOptions.length === 0`，此时 `effortMissing` 恒 false（480 行 `!effortDisabled && ...`），不补临时 option；受控 select `value={effort}` 无匹配 option 时渲染空白选中态。逻辑链完整成立，未做真机渲染验证。

#### OCR-17（low/bug，src/client/ConfigForm.tsx:463-470）

- OCR claim（原样）：降级文本模式下模型字段直接走通用 `update(field.key, ...)`，用户清空模型（跟随会话默认）时不会像下拉模式的 `changeModel('')` 那样连带清空 `reasoningEffort`，导致一个孤儿等级随保存写入（modelOverride 已 unset 但 reasoningEffort 仍在）。两条编辑路径对「清除模型」的语义不一致，建议在文本模式的 onChange 里对空串做同样的等级清理。
- OCR 建议（原样）：
  >                     <input
  >                       id={id}
  >                       type="text"
  >                       value={current}
  >                       disabled={disabled}
  >                       aria-describedby={hintId}
  >                       onChange={(event) =>
  >                         event.target.value === ''
  >                           ? changeModel('')
  >                           : update(field.key, event.target.value)
  >                       }
  >                     />
- 核实结论（R）：源码观察：`src/client/ConfigForm.tsx:463-470` 降级文本模式 onChange 走 `update(field.key, ...)`，而下拉模式清模型走 `changeModel('')`（282-288 行，会连带清 reasoningEffort）。两路径语义不一致成立；保存后孤儿等级在服务端被 `resolveReasoningEffort` 忽略（modelOverride 为 null 时），无直接危害。

#### OCR-18（low/maintainability，src/client/ConfigForm.tsx:189-210）

- OCR claim（原样）：该模型清单加载 effect 与上方模板清单加载 effect（第 168-187 行）结构几乎完全相同：cancelled 标记、loading 置位、`void load().then(成功, 失败)`、空清单降级为 failed。建议抽出一个 `loadList(load, apply)` 之类的公共 effect 工具函数，两处各传各自的 state setter，减少后续字段扩展时的重复维护成本。
- OCR 建议（原样）：
  > // 模型清单只取一次；失败或没有任何模型时模型字段降级为文本输入、等级控件隐藏。
  > // （与上方模板清单加载共用同一「取一次 + 失败降级」模式，可进一步抽成公共 effect。）
  > useEffect(() => {
  > let cancelled = false
  > const load = models ?? fetchModelList
  > setModelState('loading')
  > void load().then(
  > (response) => {
  > if (cancelled) return
  > const hasModels = response.providers.some((provider) => provider.models.length > 0)
  > setModelList(response)
  > setModelState(hasModels ? 'ready' : 'failed')
  > },
  > () => {
  > if (cancelled) return
  > setModelList(undefined)
  > setModelState('failed')
  > },
  > )
  > return () => {
  > cancelled = true
  > }
  > }, [models])
- 核实结论（R）：源码观察：`src/client/ConfigForm.tsx:168-187`（模板清单 effect）与 189-210（模型清单 effect）结构逐段相同。

#### OCR-19（low/maintainability，src/client/ConfigForm.tsx:481-484）

- OCR claim（原样）：`effortHint` 的第一个分支把「已选模型但清单里该模型无等级」与「当前值不在清单（missing）导致 selectedModel 为 undefined」两种情况都显示为 `config.effort.unavailable`（『该模型没有可选的推理等级』），后者实际含义是模型本身未知而非无等级，文案略有误导。可区分 `selectedModel === undefined` 的情况复用 `config.modelUnavailable` 或补充更准确的文案。
- 核实结论（R）：源码观察：`src/client/ConfigForm.tsx:481-484` `current !== '' && effortOptions.length === 0` 时统一显示 `config.effort.unavailable`；当 `current` 不在清单（missing）时 selectedModel 为 undefined 同样落进该分支。事实成立。

#### OCR-20（low/documentation，src/client/index.tsx:59-61）

- OCR claim（原样）：本次新增 reasoningEffort 字段后，此处实际透传的字段已从四个变为五个（maxInputChars、defaultTemplateId、stream、modelOverride、reasoningEffort），上方注释「只取 RuntimeConfig 的四个字段」已与实现不符，建议同步更新为「五个字段」，避免后续维护者按注释遗漏字段。
- OCR 建议（原样）：
  >     // 只取 RuntimeConfig 的五个字段，并保留末端的 typeof 语义：宿主快照里
  >     // 数字即使是 NaN/Infinity 也照原样透传（与设置页保存路径的 Number.isFinite
  >     // 归一不同），modelOverride / reasoningEffort 只接受字符串，其余一律回落默认值。
- 核实结论（R）：源码观察：`src/client/index.tsx:59-61` 注释写「四个字段」，代码实际透传五个（含 modelOverride、reasoningEffort）。

#### OCR-21（low/maintainability，src/server/host.ts:73-76）

- OCR claim（原样）：`ModelSelection`（extends ModelRoute + 可选 reasoningEffort）与 `shared/api.ts` 新增的 `SessionModel` 形状完全相同，属于同一变更里并行引入的第二组重复类型（与 LlmReasoningEffortInfo/ModelEffort 的重复同类）。host.ts 本就 import 了 `../shared/api.ts`，建议直接 `export type ModelSelection = SessionModel`（或用 Pick 派生），避免两处定义随字段演进漂移——例如后续给会话选择加字段时，宿主适配层会静默丢失。
- OCR 建议（原样）：
  > /** 会话模型选择：provider/model 加可选的推理等级。 */
  > export type ModelSelection = SessionModel
- 核实结论（R）：源码观察：`src/server/host.ts:73-76` `ModelSelection extends ModelRoute + reasoningEffort?` 与 `src/shared/api.ts:100-102` `SessionModel` 形状相同。判断项。

#### OCR-22（low/style，src/server/optimize.ts:103-107）

- OCR claim（原样）：`parseSessionModel` 对 provider/model 只做 `length === 0` 判断，纯空白字符串（如 `" "`）能通过校验，之后被透传给 `llm.stream` 才在宿主侧失败，报错点位后移且提示不直观；`reasoningEffort` 同样接受纯空白。同文件里 `prompt`/`direction` 均先 trim 再判空，建议对齐这一口径（trim 后判空），让错误在 400 阶段就收敛。
- OCR 建议（原样）：
  > const body = value as Record<string, unknown>
  > if (typeof body.provider !== 'string' || body.provider.trim().length === 0) return null
  > if (typeof body.model !== 'string' || body.model.trim().length === 0) return null
  > const effort = body.reasoningEffort
  > if (effort !== undefined && (typeof effort !== 'string' || effort.trim().length === 0)) return null
- 核实结论（R）：源码观察：`src/server/optimize.ts:103-107` parseSessionModel 只判 `length === 0`；同文件 prompt/direction 均先 trim（45、60 行）。事实成立，影响：空白值会走到 llm.stream 阶段才失败。

#### OCR-23（low/maintainability，src/server/routes.ts:180-180）

- OCR claim（原样）：降级分支（宿主未提供 listProviders/listModels）里，`currentSelection()` 现在可能携带 `reasoningEffort`（ModelSelection 新增字段），但此处只取 provider/model 并硬编码 `reasoning: { efforts: [] }`，把等级信息丢弃了。非降级路径会透出 `defaultEffort` 供设置页预选，两条路径行为不一致；建议降级时把 `selection.reasoningEffort` 映射为 `defaultEffort`，让 UI 在降级模式下也能正确显示当前等级。
- OCR 建议（原样）：
  >           models: [
  >             {
  >               id: selection.model,
  >               name: selection.model,
  >               reasoning: {
  >                 efforts: [],
  >                 ...(selection.reasoningEffort === undefined
  >                   ? {}
  >                   : { defaultEffort: selection.reasoningEffort }),
  >               },
  >             },
  >           ],
- 核实结论（R）：源码观察：`src/server/routes.ts:180` 降级分支硬编码 `reasoning: { efforts: [] }`，未把 `selection.reasoningEffort` 映射为 `defaultEffort`；非降级路径（readModelInfo）会透出 defaultEffort。两条路径行为不一致成立。

#### OCR-24（low/style，locale/en.json:40-40）

- OCR claim（原样）：新增的 locale 键命名风格不一致：本次新增的多数键采用层级嵌套式（`config.model.loading`、`config.model.followDefault`、`config.effort.default`、`config.effort.unavailable`），而 `config.modelUnavailable` 是扁平式，与同批次的 `config.modelUnavailable` 对应的模板侧 `config.templateUnavailable` 属历史遗留风格。新键建议归入 `config.model.*` 层级（如 `config.model.unavailable`），与 `config.effort.unavailable` 保持对称，便于后续维护与键名检索。zh.json 中同名键存在同样的问题。
- OCR 建议（原样）：
  > "config.model.unavailable": "Model list unavailable; type provider/model.",
- 核实结论（R）：源码观察：`locale/zh.json:40` 与 `locale/en.json:40` 的 `config.modelUnavailable` 为扁平键，同批次新键多为 `config.model.*`/`config.effort.*` 层级式。判断项（命名一致性）。

#### OCR-25（low/maintainability，src/client/ConfigForm.tsx:430-433）

- OCR claim（原样）：`effortId` / `effortHintId`（以及 `config.field.reasoningEffort` 的翻译）在 `model` 分支内部硬编码字符串 `'dsh-po-config-reasoningEffort'`，而其它字段统一用 `dsh-po-config-${field.key}` 从 `FIELDS` 派生 id。虽然 `reasoningEffort` 也在 `FIELDS` 里，但其渲染被合并进 `model` 分支，id 变成手写字符串；若未来 `FIELDS` 改名或测试通过 `field.key` 拼接选择器，两处会漂移。建议从 `FIELDS` 里按 key 找到 effort 条目派生 id（或抽成小函数），保持与其它字段一致的单一来源。
- OCR 建议（原样）：
  >           if (field.kind === 'model') {
  >             const current = String(draft.modelOverride ?? '')
  >             const effortId = `dsh-po-config-reasoningEffort` // 与 `dsh-po-config-${field.key}` 口径一致，可由 FIELDS 派生
  >             const effortHintId = `${effortId}-hint`
- 核实结论（R）：源码观察：`src/client/ConfigForm.tsx:430-433` `effortId = 'dsh-po-config-reasoningEffort'` 硬编码，其余字段 id 由 `dsh-po-config-${field.key}` 派生。

#### OCR-26（low/documentation，scripts/ui-config-assert.ts:10-14）

- OCR claim（原样）：文件头部声明的模块约束「纯函数、无 IO，便于逐条单测」已被本次新增的模块顶层 readFileSync 打破：import 本模块即读磁盘，单测无法独立于 locale/zh.json 内容运行（词典一改，单测期望就漂移）。这不是已确认的错误处理问题，而是自述约束与实现的矛盾。建议把词典读取改为惰性加载 + 可注入（如 evaluateConfigEvidence 接受可选的词典参数，默认从 ZH_DICT 取），或更新头部注释说明这一取舍。
- 核实结论（R）：源码观察：`scripts/ui-config-assert.ts:10-14` 头注释声明「纯函数、无 IO」，19-21 行模块顶层 readFileSync 与之矛盾。

#### OCR-27（medium/maintainability，scripts/host-smoke.mjs:87-100）

- OCR claim（原样）：templates（步骤 3）、models（步骤 4）、probe（步骤 5）三段「GET → 记录 status → 200 时 JSON.parse 提取计数/错误 → 非 200 时记录 body 摘录」的逻辑几乎完全重复，只有提取字段不同。现在新增 models 已经复制了第三份，后续再加路由还会继续膨胀。建议提取一个辅助函数统一采集证据。
- OCR 建议（原样）：
  > /**
  >
  > - GET 一个只读路由并采集证据：status 必记；200 时解析 JSON 并按 pick 提取字段
  > - （非数组记 null）；解析失败记 `<prefix>Error`；非 200 时记 `<prefix>BodySnippet`。
  >   */
  >   async function collectRouteEvidence(path, headers, prefix, pick) {
  >   const res = await get(new URL(path, origin), headers)
  >   evidence[`${prefix}Status`] = res.status
  >   const text = await res.text()
  >   if (res.status !== 200) {
  >   evidence[`${prefix}BodySnippet`] = text.slice(0, 200)
  >   return
  >   }
  >   try {
  >   const body = JSON.parse(text)
  >   for (const [key, value] of Object.entries(pick(body))) {
  >   evidence[`${prefix}${key}`] = value
  >   }
  >   } catch (error) {
  >   evidence[`${prefix}Error`] = `200 响应不是 JSON：${String(error?.message ?? error)}`
  >   }
  >   }
  >
  > await collectRouteEvidence(TEMPLATES_PATH, headers, 'templates', (body) => ({
  > Count: Array.isArray(body?.templates) ? body.templates.length : null,
  > }))
  > await collectRouteEvidence(MODELS_PATH, headers, 'models', (body) => ({
  > ProvidersCount: Array.isArray(body?.providers) ? body.providers.length : null,
  > FailuresCount: Array.isArray(body?.failures) ? body.failures.length : null,
  > }))
- 核实结论（R）：源码观察：`scripts/host-smoke.mjs` templates（步骤 3）、models（87-100 行）、probe（步骤 5）三段「GET→记录 status→200 解析→非 200 记 body 摘录」结构相同。判断项（medium，重复度真实存在）。

#### OCR-28（medium/bug，src/server/routes.ts:142-145）

- OCR claim（原样）：modelsHandler 用 `void collectModels(deps).then(...)` 发起异步收集但没有 `.catch`。collectModels 内的异常路径并未全部覆盖：`deps.llm()` 自身抛错、降级分支里 `deps.defaultModel()?.currentSelection()` 抛错、宿主 `listProviders()` 返回非数组导致后续迭代报错等，都会形成 unhandled rejection，且 `res` 既不响应也不关闭，客户端请求会一直挂起。同文件 `optimizeHandler` 已有 `.catch → sendError(E_INTERNAL)` 的兜底模式，建议对齐复用，保证任何异常下都有响应。
- OCR 建议（原样）：
  >     void collectModels(deps)
  >       .then((body) => {
  >         if (!canRespond(res)) return
  >         sendJson(res, 200, body)
  >       })
  >       .catch((error: unknown) => {
  >         if (!canRespond(res)) return
  >         sendError(res, 'E_INTERNAL', messageOf(error))
  >       })
- 核实结论（R）：源码观察：`src/server/routes.ts:142-145` `void collectModels(deps).then(...)` 无 `.catch`；`deps.llm()`（148 行区域）在 collectModels 内同步调用，宿主注入异常时 rejection 未处理，res 既不响应也不关闭。对照同文件 optimizeHandler（~115-120 行）确有 `.catch → sendError(E_INTERNAL)`。结构事实成立；「实际会挂起」依赖宿主 deps 抛错，真实宿主未实测。

#### OCR-29（medium/performance，src/server/routes.ts:192-205）

- OCR claim（原样）：provider 循环与每条模型的 `resolveModelInfo` 调用均为串行 await，各条目之间相互独立；provider/模型数量多时 `GET /models` 首次冷读延迟按条目数线性叠加（`readModelInfo` 每次都是独立请求），容易超时并长时间占用宿主连接。可对 provider 层用 `Promise.all` 并行（失败项已逐条记入 failures，语义不变），model 层同理。另外并发多个 `/models` 请求时缓存没有 in-flight 去重，会重复触发多轮全量读取，可考虑缓存未命中时复用同一个进行中的 promise。
- OCR 建议（原样）：
  > const out = await Promise.all(
  > providers.map(async (provider) => {
  > try {
  > const models = await llm.listModels(provider.id)
  > const entries = await Promise.all(
  > models.map((model) => readModelInfo(llm, provider.id, model, failures)),
  > )
  > return { id: provider.id, name: provider.name, models: entries }
  > } catch (error) {
  > failures.push({ id: provider.id, message: messageOf(error) })
  > return { id: provider.id, name: provider.name, models: [] as ModelInfo[] }
  > }
  > }),
  > )
  > return { providers: out, failures }
- 核实结论（R）：结构证实：`src/server/routes.ts:192-205` provider 循环与每条模型 `readModelInfo`（内部各调一次 `llm.resolveModelInfo`）均为串行 await；缓存无 in-flight 去重（146-159 行：缓存未命中各自重读）。冷读延迟随条目数线性叠加属代码结构事实；实际耗时未在真实宿主实测，性能影响归 Uncertain。60s 缓存可缓解重复成本。

#### OCR-30（medium/bug，src/server/pipeline.ts:127-132）

- OCR claim（原样）：`supportsEffort` 在宿主 `resolveModelInfo` 未返回 `reasoning.efforts` 或返回空数组时一律判定不支持，而该分支会直接以 `E_NO_MODEL` + 「配置的推理等级不可用」拒绝请求。也就是说：只要用户在配置里设置了 `reasoningEffort`，而宿主/模型未声明等级清单（很多模型本就不区分等级），所有优化请求都会被拦截，属于潜在的功能性回归，空数组无法区分「模型明确不支持」和「宿主未声明」。同时这里复用 `E_NO_MODEL`（映射 409 / `error.noModel`）与实际原因不符，前端只能拿到模型不可用的通用提示。建议：`efforts` 为空时放行（交给宿主兜底）或至少新增独立错误码区分「等级不可用」。
- OCR 建议（原样）：
  > /** 模型是否声明支持该推理等级；宿主未返回等级信息时不做拦截（交给宿主兜底）。 */
  > function supportsEffort(
  > info: { readonly reasoning?: { readonly efforts: readonly { readonly id: string }[] } },
  > effort: string,
  > ): boolean {
  > const efforts = info.reasoning?.efforts
  > if (efforts === undefined || efforts.length === 0) return true
  > return efforts.some((item) => item.id === effort)
  > }
- 核实结论（R）：已运行时复现：最小脚本构造 `resolveModelInfo` 返回 `reasoning: { efforts: [] }`、配置 `modelOverride: 'prov/mdl'` + `reasoningEffort: 'high'`，调用 `src/server/pipeline.ts` 的 `prepareOptimize`（source='tool'）返回 `{"ok":false,"code":"E_NO_MODEL","message":"配置的推理等级不可用"}`；对照组去掉配置等级则 `ok:true`。确证：宿主未声明等级清单（很多模型不区分等级）+ 用户显式保存过等级时，所有优化请求被拒。触发面核对：`src/server/pipeline.ts:101` 仅在 `config.modelOverride !== null && llm.resolveModelInfo !== undefined` 时进入，`supportsEffort`（127-132 行）对 `efforts === undefined || length === 0` 一律 false。test/ 无「空 efforts + 配置等级」场景（grep 无匹配）。

#### OCR-32（medium/bug，scripts/ui-config-probe.mjs:85-89）

- OCR claim（原样）：captureOptimizeRequest 内的 editor.waitFor / entry.waitFor / waitForSelector 等 locator 操作没有任何异常保护，调用点（line 275 `Object.assign(evidence, await captureOptimizeRequest())`）也没有 try/catch。一旦页面加载慢、工作区菜单未出现或入口按钮 15s 内未渲染，这里抛出的异常会穿过整个 try 块直达 finally，跳过后续 AC-M4 恢复取证与整条降级路径采集，一次瞬态 UI 抖动就会丢失全部证据并产生大量误导性断言失败。建议在此函数内部兜底，失败时记录原因并返回 optimizeRequestBody: null，让断言侧通过「未捕获到请求体」这一条失败项暴露问题。
- OCR 建议（原样）：
  > const editor = page.locator('[data-composer-input][contenteditable="true"]')
  > try {
  > await editor.waitFor({ timeout: 20_000 })
  > await editor.click()
  > await page.keyboard.type(OPTIMIZE_PROBE_PROMPT)
  > await page.waitForTimeout(400)
  > } catch (error) {
  > logs.push(`captureOptimizeRequest: editor unavailable: ${error.message}`)
  > await page.unroute(OPTIMIZE_ROUTE)
  > return { optimizeRequestBody: null }
  > }
- 核实结论（R）：源码观察：`scripts/ui-config-probe.mjs:72-100` captureOptimizeRequest 内 editor.waitFor/entry.waitFor/waitForSelector 均无 try/catch，275 行调用点也无保护，异常将穿过 try 块直达 finally。结构性事实成立；「瞬态抖动丢失全部证据」为推演，未实测。

#### OCR-33（medium/maintainability，scripts/ui-config-assert.ts:125-126）

- OCR claim（原样）：本次引入 ZH_DICT 的设计目标就是「文案改了断言不用改」，但新增的 MODEL_FALLBACK_HINT 仍硬编码「模型清单」。zh.json 中已有 `config.modelUnavailable`（值为「模型清单不可用，可直接填写 provider/model。」），且 ConfigForm 渲染该提示时正是用这个键，应改为从 ZH_DICT 反查（可断言包含完整译文或其稳定前缀），否则文案一旦调整断言会假失败，与本改动的设计初衷自相矛盾。
- OCR 建议（原样）：
  > /** 模型清单降级提示：直接反查 locale，文案改动不必同步断言。 */
  > const MODEL_FALLBACK_HINT = ZH_DICT['config.modelUnavailable'] ?? '模型清单不可用'
- 核实结论（R）：源码观察：`scripts/ui-config-assert.ts:126` `MODEL_FALLBACK_HINT = '模型清单'` 硬编码；zh.json:40 `config.modelUnavailable` =「模型清单不可用，可直接填写 provider/model。」含该子串。需注意既有 `FALLBACK_HINT = '模板清单'`（124 行区域）采用同一子串策略，本条是「与 ZH_DICT 反查设计不一致」而非独立新缺陷；改反查会把断言绑死到单键（该字样还出现在 config.model.loading），取舍需维护者决定。

#### OCR-34（medium/bug，src/client/ConfigForm.tsx:74-78）

- OCR claim（原样）：`currentModel` prop 在整个代码库中没有任何调用方传入：生产装配点 `src/client/index.tsx` 的 `plugins.bundle.config` slot inject 只返回 `{ form, templates }`，`models` 至少还能靠缺省的真实请求兜底，而 `currentModel` 缺省恒为 `undefined`，导致「跟随主会话默认（当前：…）」这条 UX 永远不会出现，新功能实际处于休眠状态。此外即使将来有人以普通函数形式传入，`ConfigForm` 也没有订阅 `modelSelection` 投影——`sessionModel` 是在渲染期直接 `currentModel?.()` 读取外部可变数据，宿主模型切换不会触发本组件重渲染，标签会一直显示过期值（对比 `EntryButton.tsx` 的 `ProjectedButton` 是通过 `useProjection` hook 订阅的）。建议在 `index.tsx` 里参考 `ProjectedButton` 的做法读取投影并订阅，或让 `ConfigForm` 接收投影 hook 而非一次性 getter。
- OCR 建议（原样）：
  > /**
  >
  > - 当前主会话的模型选择读取 hook（订阅 `modelSelection` 投影），用于
  > - 「跟随主会话默认（当前：…）」文案；缺省只显示通用文案。
  >   */
  >   readonly useSessionModel?: () => string | undefined
- 核实结论（R）：grep 证实：`currentModel` 在 `src/client/` 中仅出现在 `ConfigForm.tsx`（78 行 prop 声明、110 行解构、256 行调用），生产装配点 `src/client/index.tsx:120-131` 的 slot inject 只返回 `{ form, templates }`，无任何调用方传入。另证实 ConfigForm 未订阅 `modelSelection` 投影（256 行渲染期直读 `currentModel?.()`），即使将来传入也会读过期值（对照 EntryButton 的 ProjectedButton 用 useProjection 订阅）。「跟随主会话默认（当前：…）」文案实际永不出现。真实宿主 UI 未实测，但装配代码为确定性事实。

### 3.2 Uncertain（2 条）

#### OCR-31（medium/bug，src/client/EntryButton.tsx:83-86）

- OCR claim（原样）：选择器在投影层直接取 `pending ?? lastUsed`，但 toSessionModel 只认完整条目：当 pending 存在而 provider/model 缺失或非法时（切换模型的半途态），收窄结果为 undefined，不会回落到 lastUsed，「跟随主会话默认」会静默失效（请求体丢失 sessionModel，服务端改用宿主默认模型，可能与 lastUsed 不一致）。若产品语义允许，建议在收窄失败时回落 lastUsed。
- OCR 建议（原样）：
  > const selection = useProjection(
  > 'modelSelection',
  > (value) => {
  > const pending = toSessionModel(value?.pending)
  > return pending ?? toSessionModel(value?.lastUsed) ?? null
  > },
  > )
- 核实结论（U）：源码观察证实机制：`src/client/EntryButton.tsx:83-86` 投影取 `pending ?? lastUsed`，`toSessionModel`（51-63 行）对 provider/model 缺失返回 undefined，不回落 lastUsed；此时请求体不带 sessionModel，服务端回落 `currentSelection()`。但「切换模型半途态 pending 非法」是否实际发生取决于宿主投影的实现与用户操作时序，本次未能在真实宿主观察，无法判定触发概率。

#### OCR-35（medium/bug，scripts/ui-config-probe.mjs:273-277）

- OCR claim（原样）：探针把 modelOverride/reasoningEffort 保存进宿主配置（跨运行持久：verify-ui-host 的 prepareProfile 对已存在 profile 直接复用），但 AC-M4 的「恢复默认」步骤只在 savedEffortValue 非空且前面全部成功时才执行，且不在 finally 里。上一次运行若在保存模型/等级之后、恢复之前抛异常（如 captureOptimizeRequest 无保护、maxInput 步骤异常），配置会残留为具体模型+等级；下一次运行采集 modelValueInitial/effortDisabledInitial 时读到残留值，AC-M2 三条初始态断言全部假失败，且报错文案（「首次打开时应选中跟随主会话默认」）完全指不到真实原因。建议在采集初始态证据前主动复位配置（如先保存一次空 modelOverride），或把恢复步骤放进 finally 保证幂等。
- OCR 建议（原样）：
  >     // 模型与等级仍处于已保存状态：驱动入口按钮，拦截真实宿主 /optimize 请求体（AC-M3）。
  >     if (typeof evidence.savedEffortValue === 'string' && evidence.savedEffortValue !== '') {
  >       try {
  >         Object.assign(evidence, await captureOptimizeRequest())
  >       } finally {
  >         // 无论取证成败都把配置恢复默认：宿主 profile 跨运行持久，残留值会污染
  >         // 下一次运行的 AC-M2 初始态取证（modelValueInitial 不再是 ''）。
  >         await restoreDefaultModel()
  >       }
  >     }
- 核实结论（U）：机制证实：`scripts/ui-config-probe.mjs:273-296` 恢复默认在 `if (savedEffortValue 非空)` 分支内、不在 finally；`scripts/verify-ui-host.mjs` 的 prepareProfile 对已存在 profile 直接复用（patchProfilePackage 前 existsSync 分支）。上次运行在保存后、恢复前异常会让配置残留跨运行。但实际触发需要一次中途失败 + 下次重跑的组合，本次无真实宿主两次运行的证据，判 Uncertain；机制与建议（恢复放 finally 或采集前主动复位）成立。

## 4. 最严重项与汇总

| 严重度        | 条数 | 说明                                                  |
| ------------- | ---- | ----------------------------------------------------- |
| critical/high | 0    | 无                                                    |
| medium        | 9    | OCR-27/28/29/30/31/32/33/34/35（见 3.1/3.2 对应条目） |
| low           | 27   | 文档同步、重复结构、trim 口径、断言设计等判断项为主   |

**最严重项：OCR-30（medium/bug，已运行时复现）** —— `src/server/pipeline.ts:127-132` 的 `supportsEffort` 对「宿主未返回 `reasoning.efforts` 或返回空数组」一律判不支持，并以 `E_NO_MODEL` +「配置的推理等级不可用」拒绝请求。已用最小脚本确证：只要用户在设置页显式保存过推理等级，而所用模型未声明等级清单（很多模型本就不区分等级），所有优化请求都会被拦截，属功能性回归；且空数组无法区分「模型明确不支持」与「宿主未声明」。建议方向（OCR 原样）：efforts 为空时放行交给宿主兜底，或新增独立错误码。

次严重：OCR-34（medium/bug，装配事实）—— `currentModel` prop 无任何生产调用方，`src/client/index.tsx` 的 slot inject 只传 `{ form, templates }`，「跟随主会话默认（当前：…）」文案实际永不出现，新功能该支线处于休眠状态；且 ConfigForm 不订阅投影，直读会显示过期值。OCR-28（modelsHandler 无 `.catch`，异常时请求挂起）与 OCR-32/35（探针取证无异常保护、配置残留跨运行污染）为测试基础设施健壮性问题。

**Analysis 阶段额外指出（需维护者裁决）**：

1. `docs/spec/04-api.md:120` 字段表写「服务端以配置的推理等级为优先，其次用本字段覆盖」，与代码 `resolveReasoningEffort`（请求体优先：`requested ?? config.reasoningEffort`，`src/server/optimize.ts`）及解析段落（04-api.md:123）、`test/routes.test.ts` 断言矛盾；建议按实现改写表格。
2. 降级文本框路径下旧 `reasoningEffort` 无法经 UI 清除（OCR-17 关联），换模型后可能持续 `E_NO_MODEL`；如接受该边缘，建议在降级说明中提示。
3. `AGENTS.md` 新增「改动完成并通过验证后可直接提交」的工作流约定随本功能一并进入，需维护者确认是否有意在此 PR 定稿。

**未验项声明**：

- 所有复现均为源码观察或本机最小脚本（未起真实 DSH 宿主）；OCR-31/35 的运行时触发概率、OCR-29 的实际冷读延迟、OCR-34 的真机 UI 表现需真机 `verify:ui:host` 佐证。
- 全部 `test/**` 与 `docs/**` 未进入 OCR 审查（见 §1 覆盖缺口）。
- 本报告仅核实与报告，未自动修复任何 finding；后续修复由 captain 裁决派发。
