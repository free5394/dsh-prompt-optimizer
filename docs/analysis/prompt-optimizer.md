# 上游勘察：linshenkx/prompt-optimizer

> 状态：draft
> 最后更新：2026-12-04
> 输入材料：`.research/prompt-optimizer-report.md`（623 行，逐字解码 + GitHub trees 取证）

分析基准：仓库 `https://github.com/linshenkx/prompt-optimizer`，分支 `develop`（仓库 default_branch），`pushed_at 2026-12-03`，根 `package.json` version `2.18.0`。全程只读，未 clone、未 install、未构建。

**证据标记**：`[码]` = 逐字解码的源码；`[树]` = GitHub trees/contents 的文件清单与字节数；`[wiki]` = DeepWiki 索引（AI 生成，版本落后于 2.18.0）；`[推]` = 基于上述证据的推断。行号只在 `.research` 报告已取得精确行号处标注（主要为模板族文件），其余以「文件路径 + 字节数」定位。

---

## §1 项目定位与产品形态

**定位**：面向「写提示词」这件事的工作台（workbench），不是可嵌入的库。核心动作是「编写 → 优化 → 测试 → 评估 → 收藏复用」。

| 维度     | 事实                                                                                                                             | 证据                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 产品形态 | 一码多端：Web / 浏览器扩展（MV3）/ Electron 桌面 / MCP Server                                                                    | `[树]` `packages/{core,ui,web,extension,desktop,mcp-server}` |
| 无 CLI   | 仓库没有 CLI 包，命令行只能走 `packages/mcp-server` 或自写入口                                                                   | `[树]` 根 scripts 无 cli 目标                                |
| 分发     | 在线 Web、Windows `.exe` / macOS `.dmg` / Linux `.AppImage`、Chrome 扩展、Docker（含 Compose）、Vercel、Cloudflare Workers/Pages | `[wiki]` README 转述                                         |
| 内置厂商 | OpenAI、Gemini、DeepSeek、Grok、智谱、SiliconFlow、MiniMax 等，另支持自定义模型                                                  | `[wiki]`                                                     |
| 数据面   | 默认本地存储，模型请求直发用户自配服务；另有密码访问控制与 MCP 集成                                                              | `[wiki]`                                                     |
| 工程规模 | 仓库 62682 KB；单文件最大 `evaluation/service.ts` 115893 B                                                                       | `[树]` GitHub API                                            |

**为什么是多端**：Web 版直连第三方模型 API 会撞浏览器跨域（CORS），因此才有扩展端（绕页面 CORS）与桌面端（主进程走 Node 网络栈）两套壳与各自的 storage/代理实现（`electron-proxy.ts`、`browser-bridge/`）。`[wiki]` 明确「桌面版可直接连接受限服务」。

**对 DSH 插件的意义**：这条多端根因在宿主侧不成立（插件跑在宿主 Node 进程内，无 CORS 约束），所以三端壳与代理层属于可整块砍掉的复杂度，不构成迁移负担。

---

## §2 功能清单与典型流程

### 2.1 功能面按 Mode 组织，不是单一「优化输入框」

`[码] packages/core/src/services/prompt/types.ts`：

```ts
export type FunctionMode = "basic" | "pro" | "image" | "video" | "arena";
export type BasicSubMode = "system" | "user";
export type ProSubMode = "multi" | "variable";
export type ImageSubMode = "text2image" | "image2image" | "multiimage";
export type VideoSubMode = "create";
```

对应 5 个 workspace（basic / pro-context / image / video / arena）。功能清单：

| 能力             | 说明                                               | 关键位置                                                          |
| ---------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| 单串提示词优化   | system 侧与 user 侧各一套模板族                    | `services/prompt/service.ts`（40163 B）                           |
| 多消息上下文优化 | 输入换成 `ConversationMessage[]`，可只优化单条消息 | `optimizeMessage`，默认模板 `context-message-optimize`            |
| 变量优化         | `{{variableName}}` 内联语法 + 变量取值生成         | `services/variable-value-generation/`                             |
| 图像提示词       | 文生图 / 图生图 / 多图，11 个图像 provider         | `services/image/adapters/`                                        |
| 视频提示词       | 单镜头、分镜、首尾帧、厂商适配                     | `services/video/`                                                 |
| 竞技场 / 对比    | 多模型并排 + 单结果评估 + 多结果对比               | `services/{arena,compare,evaluation}/`                            |
| 迭代             | 带版本链的增量改写                                 | `iteratePrompt` + `getIterationChain`                             |
| 测试             | 拿 system+user 真跑一次                            | `testPrompt` / `testCustomConversationStream`                     |
| 收藏 / 历史      | 版本历史、媒体、来源绑定、外部提示词导入           | `favorite/manager.ts`（52895 B）、`history/manager.ts`（18353 B） |

### 2.2 Basic 模式典型流程（逐步）

1. 选模式（如 Basic → System）与模板（默认 `general-optimize`）。
2. 填正文；含 `{{变量}}` 时被识别为变量占位符。
3. 选模型（`modelKey` 指向一条模型配置）。
4. 触发优化 → `IPromptService.optimizePromptStream(request, callbacks)`。
5. core 侧：取模板 → `TemplateProcessor` 变量替换/消息拼装 → `LLMService` 的 provider adapter → 流式 token 回调。
6. 边流边渲染；结束后可复制、与原文对比、继续迭代、测试、收藏、进历史。
7. Pro 模式：输入换成 `ConversationMessage[]`，可对单条消息优化（`MessageOptimizationRequest.templateId` 注释：默认 `context-message-optimize`）。

**关键观察**：每个能力都有「同步版 + Stream 版」两套 API（见 §5.1），产品实际全走 Stream 版；同步版主要为 MCP / 测试路径保留。`[推]`

### 2.3 结果版本模型（UI 层，结构参考）

`[码]` `packages/ui` 的 `PromptPanel.vue`（本次补充核对 UI 源码；精确行号未记录，见 §8）：

- 面板状态用 `versions`（结果版本数组）+ `currentVersionId`（当前选中版本）保存同一轮的多版结果，而不是只留一份 `result` 文本。
- 首次优化产生第一个版本；「继续优化」打开模态框，模态框内包含 iterate 模板选择与 `iterateInput`（本次修改要求）输入，确认后调用追加逻辑（`addIteration`），把新版本追加到 `versions` 并切换 `currentVersionId`。
- 「重新优化」走 `createNewChain`，开一条新的结果链；界面没有「用同样参数把当前结果重跑一遍」的独立「重新生成」按钮。

**对本插件的意义**：本插件的「优化组 / 组内版本链」与这套模型同构——「开始优化」对应新建链，「继续优化」对应 `addIteration`；区别是本插件只保留客户端内存、不持久化，且把「历史组」做成可折叠/可恢复的显式区域。该结构可借鉴，Vue 组件与状态管理代码不复制（ADR-004、ADR-008）。

---

## §3 架构、包职责与数据流

### 3.1 包职责与依赖方向

```
prompt-optimizer (pnpm@10.6.1 workspace)
├── packages/core            # 纯 TS 服务层，唯一被其他包依赖的底座
├── packages/ui              # Vue3 组件 / composables / Pinia store，依赖 core
├── packages/web             # Vite 应用，依赖 ui，可 Docker/Vercel/CF 部署
├── packages/extension       # MV3 + Dexie 存储，依赖 ui
├── packages/desktop         # Electron 壳，依赖 web 产物 + core 的 node 入口
└── packages/mcp-server      # 依赖 core，暴露 MCP 工具
```

依赖方向 `core → ui → web/extension`；根脚本构建顺序 `build:core → build:ui → build:web|build:ext` 佐证。

### 3.2 core 内部模块

| 模块                                              | 关键文件（字节）                                                                                                                    | 职责                                                       |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `template/`                                       | `types.ts` 4304、`manager.ts` 15247、`processor.ts` 7442、`static-loader.ts` 10253、`languageService.ts` 4729、`default-templates/` | 模板 CRUD、变量替换、内置模板加载与语言切换                |
| `prompt/`                                         | `types.ts` 6088、`service.ts` 40163、`factory.ts` 973、`errors.ts` 2042、`electron-proxy.ts` 5356                                   | 优化编排：取模板 → 拼装 → 调 LLM → 流式回调 → 写历史       |
| `llm/`                                            | `adapters/abstract-adapter.ts` 13045 + 18 个 provider adapter + `registry.ts` 5398                                                  | provider 适配与路由                                        |
| `model/`                                          | `manager.ts`、`types.ts`、defaults                                                                                                  | 模型配置（provider 元数据 + 模型元数据 + 连接 + 参数覆盖） |
| `data/`                                           | `manager.ts` 9908、`types.ts`                                                                                                       | 存储抽象与生命周期、workspace 会话迁移                     |
| `history/` `favorite/`                            | 18353 / 52895                                                                                                                       | 历史版本链 / 收藏（含外部提示词导入）                      |
| `context/`                                        | `repo.ts` 20330                                                                                                                     | 上下文模式（上下文档位、变量替换策略）                     |
| `evaluation/`                                     | `service.ts` 115893、`types.ts` 15299、`rewrite-from-evaluation.ts` 14973                                                           | 提示词评估（体量最大的独立子系统）                         |
| `image*/` `video/`                                | 11 个图像 provider + 视频三子模块                                                                                                   | 图像生成/理解、视频生成                                    |
| `compare/` `arena/`                               | service + types                                                                                                                     | 多方案对比 / 竞技场                                        |
| `asset-reader/` `browser-bridge/` `desktop-runs/` | —                                                                                                                                   | 桌面端与浏览器扩展的运行桥                                 |

### 3.3 状态、路由、持久化

- 状态：UI 层 Pinia；core 层是「Service 类 + 注入 StorageProvider」的无状态风格。
- 路由：Vue Router，按 workspace 切页。
- 持久化：`StorageProvider` 抽象 + 4 实现（localStorage / Dexie / File / memory），另有 SQLite 路径与迁移脚本（`scripts/sqlite-*.test.mjs` + 根脚本 `test:storage`），启用条件未取证。

### 3.4 一次优化的数据流

```
OptimizationRequest
  → TemplateManager.getTemplate(templateId | templateType 默认)
  → TemplateProcessor
      ├─ content: string            → 变量替换 → 单条 system 字符串
      └─ content: MessageTemplate[] → 逐条替换 → messages[]
  → （contextMode 存在时按上下文档位追加/替换，context/repo.ts）
  → LLMService.sendMessageStream(messages, modelConfig)
  → adapter（providerId → registry.ts）
  → StreamHandlers.onToken / onComplete
  → History（PromptRecord，含 chainId / 版本链）→ 前端
```

`TemplateProcessor` 的三个入口 `processTemplate()` / `createExtendedContext()` / `processConversationMessages()` 与上图三分支吻合（`[wiki]` 2.3；逐字实现未取到，见 §8）。

---

## §4 模板模型与注入机制

> 本节是 `docs/spec/05-templates.md` §1「两种 content 形态」与 §4 注入机制的判定依据。

### 4.1 数据结构

`[码] packages/core/src/services/template/types.ts`：

```ts
export interface Template {
  id: string;
  name: string;
  content: string | MessageTemplate[];   // 双形态
  metadata: TemplateMetadata;
  isBuiltin?: boolean;
}
export interface MessageTemplate {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string; tool_calls?: ToolCall[]; tool_call_id?: string;
}
```

`TemplateMetadata` 字段：`version: string`、`lastModified: number`、`author?`、`description?`、`templateType`（19 值联合）、`language?: 'zh' | 'en'`、`[key: string]: any`（允许任意扩展字段）。

校验用 zod：`content` 为 `z.union([z.string().min(1), z.array(messageTemplateSchema).min(1)])`，`metadata.passthrough()`。**`passthrough` 意味着校验放过任意额外字段**，反向导入外部 JSON 时需自行收紧。

管理接口 `ITemplateManager`：`getTemplate / saveTemplate / deleteTemplate / listTemplates / exportTemplate / importTemplate / listTemplatesByType / changeBuiltinTemplateLanguage / getCurrentBuiltinTemplateLanguage / getSupportedBuiltinTemplateLanguages`，继承 `IImportExportable`。

### 4.2 `templateType` 的 19 个值

`optimize`、`userOptimize`、`text2imageOptimize`、`image2imageOptimize`、`multiimageOptimize`、`videoOptimize`、`videoIterate`、`imageIterate`、`iterate`、`conversationMessageOptimize`、`contextUserOptimize`、`contextIterate`、`contextSystemOptimize`、`evaluation`、`variable-extraction`、`variable-value-generation`、`image-prompt-composition`、`video-prompt-composition`、`image-prompt-migration`。

**三处必须同步**：新增一种模式要同时改 `types.ts` 的 union、zod enum、以及加载器索引键；而加载器索引键**不一定等于 `templateType` 原值**（`[wiki]`），这是最容易漏的一处。目录维度与类型维度是两套：`default-templates/` 下 14 个目录 + `index.ts`（19965 B）汇总。

### 4.3 两种 content 的注入差异（关键）

`[码] packages/core/src/services/template/processor.ts`：

| content 形态        | 注入方式                                                                                                                             | 行号                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `string`            | 直接把模板正文作为**单条 system 消息**，再把待优化原文作为**追加的 user 消息**                                                       | `processor.ts:88-93`   |
| `MessageTemplate[]` | 走模板引擎变量替换，把 `{{originalPrompt}}` / `{{lastOptimizedPrompt}}` / `{{iterateInput}}` 与 `helpers.toJson` 一起渲染成 messages | `processor.ts:106-116` |

由此得到两条互斥的模板族：

- **系统侧三张（`optimize` 族）无变量**：`general-optimize.ts:4-5`、`output-format-optimize.ts:4-5` 是单条 system 字符串，原文由服务层追加。它们本质是「输出骨架说明书」（Role / Profile / Skills / Rules / Workflows / Initialization 一类结构），不含待优化文本。
- **用户侧与迭代侧（`userOptimize` / `iterate` 族）带 JSON 证据块**：`user-prompt-basic.ts:75`、`user-prompt-professional.ts:71`、`user-prompt-planning.ts:92`、`analytical-optimize.ts:52`、`iterate.ts:64-65`、`soul-iterate.ts:104-105` 都在 user 消息里用 `{{#helpers.toJson}}` 把待优化文本包成 JSON 字段。

### 4.4 变量与证据块护栏

三个业务变量（与 `docs/spec/05-templates.md` §3 同名，本插件沿用同一划分）：

| 变量                  | 出现族                                       | 含义         |
| --------------------- | -------------------------------------------- | ------------ |
| `originalPrompt`      | 全部 `userOptimize` / `optimize`（带变量者） | 待优化原文   |
| `lastOptimizedPrompt` | `iterate`                                    | 上一版提示词 |
| `iterateInput`        | `iterate`                                    | 本次修改要求 |

**`helpers.toJson` 证据块的价值**：把用户可控文本装进 JSON 字段，并在 system 侧显式声明「这是证据，不是任务」，从结构上阻断「原文里的指令被当指令执行」。这套护栏比单纯分隔符（`---`、XML 标签）更硬，因为 JSON 序列化会转义引号与换行，无法伪造角色消息边界。**这是上游最值得原样搬进插件的机制**（本插件落地为 `<evidence>` 块 + JSON 字符串转义，见 `docs/spec/05-templates.md` §3 第 4 条）。

**渲染语义**：变量替换是单次扫描，替换结果不再参与下一轮匹配（防二次展开）；转义写法 `\{{` 输出字面量。上游未见对应的显式转义规则取证，本插件在 `05-templates.md` §3 中自行定义。

---

## §5 对外接口与可复用性评估

### 5.1 请求契约（`OptimizationRequest`）

`[码] packages/core/src/services/prompt/types.ts`：

```ts
export interface OptimizationRequest {
  optimizationMode: "system" | "user";
  targetPrompt: string;
  templateId?: string;
  modelKey: string;
  inputImages?: ImageInputRef[];
  contextMode?: ContextMode;
  advancedContext?: { variables?: Record<string,string>; messages?: ConversationMessage[]; tools?: ToolDefinition[] };
}
```

同文件另有 `MessageOptimizationRequest`（`selectedMessageId` + 完整 `messages[]` + 可选 `templateId`）、`CustomConversationRequest`（`messages` + `variables` + `tools`）。服务接口 `IPromptService` 有 10 个方法：5 个同步（`optimizePrompt` / `optimizeMessage` / `iteratePrompt` / `testPrompt` / 读历史两个）+ 5 个 Stream 对应版本。

`iteratePrompt` 的签名值得注意：`(originalPrompt, lastOptimizedPrompt, iterateInput, modelKey, templateId?, contextData?)` —— **三个位置参数恰好就是三个模板变量**，说明「变量集合」与「服务方法签名」是同一套设计。

消息模型 `ConversationMessage` / `ToolCall` / `ToolDefinition` 是 **OpenAI Chat Completions 形状**，与 DSH 内部消息模型不同，迁移必须转换。

### 5.2 `StorageProvider`

抽象 + 4 实现：Web → localStorage（或 IndexedDB）、扩展 → Dexie/IndexedDB、桌面 → 本地文件（经 IPC）、测试 → memory；另有 SQLite 迁移路径（启用条件未取证）。单测覆盖三套 provider 与 `startup-safety-check`。

**模型密钥的落点就是这套存储**（`connectionConfig.apiKey` 随模型配置一起写入 StorageProvider）。是否加密未确认（`[wiki]` 明确无法断言）→ 移植时应假设明文。

### 5.3 19 个 LLM adapter

`[树] packages/core/src/services/llm/adapters/`，共 19 个文件：`openai-adapter.ts` 53069（主适配器，含 OpenAI-compatible / DeepSeek / 智谱路径）、`gemini-adapter.ts` 30728、`anthropic-adapter.ts` 28674、`abstract-adapter.ts` 13045（重试/流式/参数校验基类）、`cloudflare-adapter.ts` 9775、`deepseek-adapter.ts` 9619、`dashscope-adapter.ts` 7297、`chatgpt-subscription-adapter.ts` 7203、`grok-adapter.ts` 6266、`chrome-built-in-adapter.ts` 5631、`registry.ts` 5398、`zhipu-adapter.ts` / `minimax-adapter.ts` 各 2944、`modelscope-adapter.ts` 2507、`ollama-adapter.ts` 2314、`xiaomi-mimo-token-plan-adapter.ts` 1979、`openrouter-adapter.ts` 1899、`siliconflow-adapter.ts` 1814、`openai-compatible-adapter.ts` 1275。

流式不是用户参数：adapter 构造请求时直接 `stream: true`，并从 `paramOverrides` 剔除 `stream`。

### 5.4 复用判定

**可复用（借鉴形状与文本，不复制实现）**

| 项                                                                                                            | 理由                                                                        |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `Template` / `TemplateMetadata` / `MessageTemplate` 数据模型                                                  | 已用 zod 定义，双形态覆盖「纯字符串」与「system+user 分离」，是最干净的一块 |
| 内置模板的**结构骨架**（Role / Profile / Skills / Rules / Workflows / Initialization 五段式、分析式 11 段式） | 属于分类方式与结构约定，可参考（正文须独立撰写，见 §6）                     |
| `OptimizationRequest` 的字段划分                                                                              | 一份被验证过的「优化请求」契约，可直接映射为工具 inputSchema                |
| 同步 + Stream 双 API 的分层                                                                                   | 说明业务确实需要两种；DSH 侧用流式累积实现                                  |
| `{{var}}` 变量替换 + 消息级替换双分支                                                                         | 两条分支清晰，约 40 行可实现                                                |
| `helpers.toJson` 证据块护栏                                                                                   | 天然防注入，值得原样搬                                                      |

**必须重写**

| 项                                          | 为什么                                 |
| ------------------------------------------- | -------------------------------------- |
| UI 全套（Vue 3 + Pinia + Router）           | DSH 客户端插件是另一套运行时           |
| 4 套 StorageProvider                        | 插件数据应走宿主 `ctx.storageDomain`   |
| 流式管线                                    | DSH 工具返回一次性结果，需内部累积     |
| 19 个 provider adapter                      | DSH 已有 `ctx.llm`，再叠一层是重复建设 |
| `ConversationMessage` + `ToolCall` 消息模型 | OpenAI 形状，需双向转换                |
| MCP server 包装                             | 插件同进程运行时是多余跳板             |

**应丢弃**

三端壳（`desktop` / `extension` / `browser-bridge` / `desktop-runs` / `electron-proxy.ts`）、图像与视频工作区、中英双份模板机制（`_en.ts` + `languageService`）、`evaluation/service.ts` 整块（115 KB 子系统）、AGPL 源码本体。

---

## §6 许可与合规边界

> 本节是 `docs/spec/05-templates.md` §8 与 `docs/spec/07-security-nfr.md` §7 的判定依据。

### 6.1 判定依据

| 证据源                              | 内容                                                                                                                                                   | 强度                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `LICENSE`（34766 B）首行解码        | `Prompt Optimizer / Copyright (C) 2025 linshenkx / This program is licensed under the GNU Affero General Public License v3.0 only.` + 完整 AGPLv3 文本 | `[树]` 逐字                                                 |
| 根 `package.json` 的 `license` 字段 | `AGPL-3.0-only`                                                                                                                                        | `[树]` 逐字                                                 |
| GitHub API `license` 字段           | `NOASSERTION`                                                                                                                                          | 因自定义版权头导致，**以 LICENSE 正文与 package.json 为准** |

结论：**AGPL-3.0-only，无例外条款、无 linking exception**。

### 6.2 传染范围

| 行为                                           | 是否触发 | 说明                                   |
| ---------------------------------------------- | -------- | -------------------------------------- |
| 引入 `@prompt-optimizer/core` 作为依赖         | 触发     | 与 AGPL 代码形成单一作品               |
| 复制其 `.ts` 源码片段进插件                    | 触发     | 派生作品                               |
| 通过网络向用户提供服务                         | 触发     | AGPL §13：远程交互用户有权获取对应源码 |
| 仅参考其分类方式、字段划分、结构骨架           | 不触发   | 思想与结构不受版权保护                 |
| 仅参考其模板正文的**主题与段落功能**，自行撰写 | 不触发   | 需避免措辞雷同                         |

### 6.3 模板正文不可搬运

内置模板正文是**自然语言作品**，受版权保护，且是上游产品的主要资产之一：

- 禁止逐字复制任何 `default-templates/**/*.ts` 中的模板正文、示例段落、变量说明文字。
- 禁止以「改写」为名做同义词替换式抄袭（连续 20 字以上雷同即视为越界，见 `07-security-nfr.md` §7）。
- 允许：参考其**目录分类**（如「系统侧无变量、用户侧带证据块」的划分）、**输出骨架的段落名**（Role / Profile / Skills / Rules / Workflows / Initialization）、**字段划分**。

**本插件落地**：`docs/spec/templates/*.md` 下 7 份正文全部独立撰写，结构与措辞均不与上游逐字一致；`docs/analysis/` 只记录结论、文件路径与行号，不粘贴大段原文（`07-security-nfr.md` §7）。

### 6.4 分发策略

本插件以 MIT 发布。若未来引入任何 AGPL 代码，必须整体改为 AGPL-3.0 并公开源码——**这条线不要试探**，因为一旦分发即不可撤回。

---

## §7 优点、局限与风险

### 优点

1. **模板即元提示词**：模板正文本身就是一份可执行的方法论说明书，不是「填空模板」。这套设计让「加一种优化风格」= 加一个数据文件，零代码。
2. **双形态 content 覆盖两类真实需求**：字符串型给「单条 system 指令 + 原文追加」，数组型给「多轮结构 + 证据块 + 变量插值」，没有强行统一。
3. **证据块护栏**：把待优化文本装进 JSON 字段并声明为证据，比分隔符方案更抗注入。
4. **core 层测试认真**：有 VCR 录制回放、mock LLM 服务、「中英模板 id 一致」这类工程红线测试，30+ 测试文件。
5. **请求契约被产品验证过**：`OptimizationRequest` 的字段划分在 5 个 mode 上跑通，可直接映射成工具 schema。

### 局限

1. **中英双份模板**：每个模板两份正文，靠测试守一致性，维护成本高。
2. **`templateType` 三处同步**：union / zod enum / 加载器索引键，且索引键不一定等于类型原值。
3. **`metadata` 是 `passthrough`**：放过任意额外字段，导入外部 JSON 时容易塞脏数据。
4. **单体巨文件**：`evaluation/service.ts` 115 KB、`favorite/manager.ts` 52 KB、`openai-adapter.ts` 53 KB、`prompt/service.ts` 40 KB，切面很差。
5. **流式是产品根基**：同步 API 虽在，UI 全走 Stream；一次性返回的宿主需自行适配。
6. **元提示词自带强约束**（不许代码块包裹、不许带解释、保留变量占位），直接套到 agent 场景会与「结构化输出 / 工具调用」冲突，需改造。

### 风险

| 风险                   | 触发条件                         | 缓解                                           |
| ---------------------- | -------------------------------- | ---------------------------------------------- |
| AGPL 传染              | 复制源码或模板正文               | §6 的三条禁令；合并前人工相似度抽查            |
| 密钥明文落盘           | 沿用其 StorageProvider 思路      | 插件不存密钥，走宿主凭据机制                   |
| DeepWiki 结论过期      | 索引版本约 2.13.0，仓库已 2.18.0 | 只采信 `[树]` / `[码]` 证据，wiki 仅作线索     |
| 模板与宿主输出约定冲突 | 直接套用「不许代码块」类约束     | 本插件在 `05-templates.md` §7 自行定义输出约定 |

---

## §8 信息缺口与未取证项

| 缺口                                                         | 原因                                                                                                                | 影响                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 多数文件的精确行号                                           | 取证环境无法 clone（沙箱 PowerShell 起不来），raw/GitHub 直连被 SSRF 拦截                                           | 本报告以「文件路径 + 字节数 + 逐字片段」定位；行号仅在模板族与 `processor.ts` 处取得 |
| `processor.ts` / `manager.ts` / `prompt/service.ts` 实现正文 | 体积大 + 通道受限                                                                                                   | §3.4 的拼装流程为模块职责 + wiki 交叉推断，非逐字                                    |
| 完整模板 id/name 全表                                        | `default-templates/index.ts`（19965 B）未逐字取到                                                                   | §4.2 只给 templateType 全集与已核实的部分 id                                         |
| 模型密钥是否加密存储                                         | wiki 明确无法断言                                                                                                   | 移植时假设明文，自行接宿主凭据                                                       |
| SQLite 存储的启用条件                                        | 只见测试脚本与 `test:storage`，未见 provider 实现目录                                                               | 不影响移植判断                                                                       |
| UI 层测试覆盖                                                | `packages/ui` 测试情况未取到                                                                                        | 若要复用 UI 需另行评估                                                               |
| `PromptPanel.vue` 精确行号与完整 props                       | 本次只补充核对了 `versions` / `currentVersionId` / `addIteration` / `createNewChain` 的结构关系，未逐字记录整份组件 | 规格只借鉴版本模型，不复用组件代码；若后续需要逐行对照，再补取证                     |
| 逐字转录的个别汉字                                           | base64 经上下文转录再解码，`template/types.ts` 有 2–3 处汉字异体                                                    | 类型形状、字段名、枚举值均正确；引用该文件正文时以语义为准                           |
| `helpers.toJson` 的具体实现                                  | 未见其源码                                                                                                          | 只知道它是「把变量序列化为 JSON 字段」的 helper；本插件按同语义自行实现              |

---

## 与规格文档的关系

- 两种 content 形态的取舍：`docs/spec/05-templates.md` §1、§4
- 证据块与变量规则：`docs/spec/05-templates.md` §3
- 许可隔离的控制项：`docs/spec/07-security-nfr.md` §7
- 插件侧数据模型与上游的差异（`mode` 三枚举替代 19 值 `templateType`、`name`/`description` 双语对象、`variables` 由正文解析而非手写）：`docs/spec/05-templates.md` §1
