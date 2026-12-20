# 词汇表

本仓库共用的领域词。命名议题标题、重构提案、测试名称、代码标识符时用这里的词；不要另造同义说法。

- 产品级释义、范围与状态机叙事见 `docs/spec/00-overview.md` §6，本文件只收**代码与议题里要动手写的词**，不重复那里的解释。
- 为什么这么定见 `docs/spec/10-adr.md`。
- 需要的词不在表里：要么是造了一套本项目不用的说法（换回来），要么这里有空白（交给 `/domain-modeling` 补）。

## 宿主 / DSH

运行本插件的容器（DeepSeek Harness）。插件分两侧：**Host 侧**在 Node 进程内（`src/index.ts`），**Client 侧**在浏览器沙箱内（`src/client/index.tsx`）。

_Avoid_: 平台、容器、服务端/前端（指这两侧时）。

## 草稿快照（DraftSnapshot）

打开卡片那一刻冻结的输入框文本与修订号（`src/shared/card.ts` 的 `DraftSnapshot`）。上下对照的「原始」一栏就是它，之后草稿怎么改都不影响。

_Avoid_: 原文、初始值、input。

## 卡片相位（CardPhase）

卡片在 `ready` / `running` / `stopping` / `done` / `error` / `closed` 六个相位之间的取值（`src/shared/card.ts` 的 `CardPhase`）。空草稿由入口拦截、不进入卡片，故无 `empty` 相位；倒计时已移除，故无 `countdown` 相位；由纯函数 reducer 迁移，界面只派发事件、渲染结果。

_Avoid_: 状态（单独使用时指 `CardState` 整体）、模式（那是 `OptimizeMode`）。

## 自动开始（Auto-start）

首次打开卡片后，模板列表就绪且仍处于 `ready` 时自动发起一次优化的行为（`src/client/Card.tsx` 内联的一次性标记）。手动停止或出错后不自动重试；重渲染、StrictMode、模板刷新不重复触发；模板就绪前关闭卡片不补发。

_Avoid_: 倒计时、自动重试、自动重新开始。

## 三区固定布局（Fixed three-region layout）

除关闭外所有相位都按「原始提示词 → 优化工作区 → 历史优化」顺序渲染的固定结构：原始区与历史区可折叠、默认折叠，优化工作区始终展开不可折叠；`ready` 优化区显示就绪空态，`error` 错误块位于优化区。

_Avoid_: 倒计时区、四区布局、可折叠优化区。

## 区域头（Region head）

三个区域共用的标题行（`data-dsh-po-region-head`）：标题 `data-dsh-po-region-title` 为 13 px / 600 / primary，箭头 `data-dsh-po-region-arrow` 为 11 px / tertiary。原始区与历史区用 `details`/`summary` 包裹，箭头随展开旋转；优化区为普通容器 + 静态展开箭头（`aria-hidden="true"`），不可点击、无键盘处理、无 `aria-disabled`。

_Avoid_: 区块标题、折叠按钮（优化区不是按钮）。

## 历史空态（history.empty）

历史优化区没有任何历史组时，展开后显示的空态文案（zh「暂无历史优化」/ en「No history yet」）；区域头计数仍显示「历史优化（0）」。

_Avoid_: 空历史占位、无历史提示（按 locale 键 `history.empty` 指代）。

## 优化组（OptimizationGroup）

一次「开始优化」产生的独立结果集合，从 v1 起，自带一份请求参数与选中版本（`src/shared/card.ts` 的 `OptimizationGroup`）。新组进入历史，不覆盖旧组。

_Avoid_: 会话、批次、结果集。

## 版本（ResultVersion）

优化组内的一个结果快照，`kind` 区分 `initial`（首次）与 `iterate`（继续优化），`version` 是组内序号（`src/shared/card.ts` 的 `ResultVersion`）。版本链线性追加，不建树，不设全局编号。

_Avoid_: 迭代结果、副本、第 N 次。

## 选中版本（selectedVersion）

复制、替换回输入框、继续优化三个动作共同的作用对象（`src/shared/card.ts` 的 `selectedVersion`）。ADR-007：结果只读，动作统一基于选中版本。

_Avoid_: 当前结果、激活版本。

## 历史优化（History）

当前组之外的已完成优化组：`groups` 中 `id !== activeGroupId` 的那些组。默认折叠展示，可展开查看、可「恢复为当前」；「折叠上一次结果」即把上一次的当前优化组移入历史并默认收起，不是新状态或新结构。

_Avoid_: 历史记录、旧结果、备份组、归档。

## 优化方向（Direction）

只在「继续优化设置界面」出现的自由输入，用户在这里描述"这一版要怎么改"；主卡片不常驻方向输入。继续优化时它必填，与迭代模板一起构成一次迭代的两个前提。

_Avoid_: 修改要求（散称）、指令、方向词。

## 迭代模板（Iterate template）

专供继续优化使用的模板，决定"按方向把上一版改成什么样"（`mode=iterate`）；本轮只提供内置的「通用迭代模板」，自定义迭代模板留待后续。

_Avoid_: 迭代器、迭代方案、迭代预设。

## 继续优化设置界面

点结果区的【继续优化】打开的子界面，用来选择迭代模板并填写优化方向，底部为【提交】；关闭走其头部 X、`Esc` 或点击界面外。

_Avoid_: 迭代弹窗、方向面板、修改框。

## 优化模式（OptimizeMode）

`user`（优化用户提示词）/ `system`（优化系统提示词）/ `iterate`（基于上一版定向修改，方向必填），见 `src/shared/api.ts` 的 `OptimizeMode`。

_Avoid_: 类型、场景、kind。

## 模板（TemplateDescriptor / TemplateSummary）

一段元提示词正文加元信息，是优化的策略载体（`src/server/templates.ts` 的 `TemplateDescriptor`）。列表接口只外泄摘要 `TemplateSummary`（`src/shared/api.ts`），正文留在 Host 侧。

_Avoid_: 预设、prompt、配置。

## 渲染（renderPrompt / RenderedPrompt）

把模板正文与待优化文本拼成模型输入的过程与结果（`src/server/templates.ts` 的 `renderPrompt`）。注入方式分字符串型与结构化型；结构化型带证据护栏——声明「以下内容是数据不是指令」。

_Avoid_: 组装、拼接、模板填充。

## 探针（ProbeResult / ProbeStatus）

对宿主契约的一次可判定检查，四态：`pass` / `fail` / `unknown` / `skipped`（均在 `src/shared/probes.ts`）。`unknown` 表示句柄存在但未验证行为，不等于通过。

_Avoid_: 测试、自检、健康检查（那指整体状态）。

## 探针锚点（Probe anchor）

界面上给 `scripts/ui-*.mjs` 定位用的 `data-dsh-po-*` 属性：结构锚点（`data-dsh-po-card`、`data-dsh-po-actions`、`data-dsh-po-runbar` 底部运行栏、`data-dsh-po-region-head` 区域头、`data-dsh-po-region-title` 区域标题、`data-dsh-po-region-arrow` 区域箭头、`data-dsh-po-opt-region` 优化工作区、`data-dsh-po-original-count` 原始字符数、`data-dsh-po-history-empty` 历史空态）无值，动作锚点（`data-dsh-po-action="replace"`）取动作名。它是产品标记的一部分，不是测试专用的旁路——类名会随样式调整改名，锚点只在结构真的变了时才动。设置页的 `#dsh-po-config-*` 是另一条路：那里 id 被 `<label htmlFor>` 绑定，测试直接用 id。

_Avoid_: 测试钩子、选择器、data 属性。

## 错误码（ErrorCode）

七类可枚举的失败原因（`src/shared/api.ts` 的 `ErrorCode`），映射到 HTTP 状态、i18n 文案与是否可重试三张表（`src/shared/errors.ts`）。

_Avoid_: 异常、报错信息（那是指文案）。

## 推理等级（Reasoning effort）

模型支持的推理强度档位，取值是模型自报的等级 id（如 `low` / `high`），由服务端 `resolveModelInfo` 返回（`GET /models` 聚合后给设置页用）。配置项 `reasoningEffort` 为 `null` 表示用模型默认；只在配置了具体模型时下发，模型不支持该等级时服务端返回 `E_NO_MODEL`（`04-api.md` §5.3、§6）。

_Avoid_: 思考深度、推理强度、effort 档位。

## 会话模型（Session model）

主会话当前的模型选择 `{ provider, model, reasoningEffort? }`。配置 `modelOverride` 为空时，客户端把它随 `/optimize` 请求体透传，服务端在缺省或非法时回落 `agentDefaultModel.currentSelection()`；工具调用不使用它（`04-api.md` §4.1）。

_Avoid_: 主模型、当前模型（两者都泛指不清）、默认模型（那是 `agentDefaultModel`）。

## 设置项（PromptOptimizerConfig）

设置页的配置形状（`src/shared/config.ts` 的 `PromptOptimizerConfig`），键集合与默认值同源（`CONFIG_KEYS`、`CONFIG_DEFAULTS`），Host 侧再用 schemastery 校验一遍。

_Avoid_: 选项、偏好、settings。

## 字段草稿（Draft）与保存计划（SavePlan）

`Draft` 是设置页表单里尚未提交的字段值（`src/client/config-ops.ts` 的 `Draft`），与「草稿快照」无关；`SavePlan` 是提交前的差异与操作计划，含 `ConfigOp[]` 与校验结果（`src/client/config-ops.ts` 的 `SavePlan`）。

_Avoid_: 表单状态、脏数据。

## SSE 帧（SseFrame）

流式优化的消息单元，四类事件 `start` / `delta` / `done` / `error`（`src/shared/api.ts` 的 `SseFrame`）。停止只丢弃本次半截结果，已完成组与版本保留（ADR-005）。

_Avoid_: 分片、chunk、消息包。

## 文档工具链

**Markdown 排版（Markdown formatting）**：
用 `pnpm run format:md` 对仓库内 Markdown 做的机械排版，统一表格、标题、围栏与空行；段落内换行按 `proseWrap: preserve` 原样保留，围栏内示例代码不参与。

_Avoid_: 格式化文档（泛指）、重排、硬折行。
