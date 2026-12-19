# DSH 插件接口勘察（基线 0.2.2-rc.5）

> 状态：draft
> 最后更新：2026-12-19（追加 §0 修订注记：宿主 0.3.0-rc.4 实测）
> 输入材料：`.research/dsh-plugin-report.md`（714 行源码勘察）
> 约定：下文 `DSH/` 指宿主安装目录 `.../node_modules/@deepseek-ai/dsh/`；行号以 0.2.2-rc.5 为准。

本文件记录本插件依赖的宿主接口、可用扩展点与已知限制，是 `docs/spec/04-api.md`、`06-ui.md`、`07-security-nfr.md` 的事实依据。§1.1 的解析链路已用本机 0.2.2-rc.5 安装目录逐文件核对（`dsh-app-boot/lib/index.js` 与 `lib/types/profile.d.ts`）；其余结论来自源码阅读，未经运行时验证，验证项见 §10。

## §0 修订注记（宿主 0.3.0-rc.4 实测，2026-12-19）

> 本文件 §1–§10 的源码结论以 0.2.2-rc.5 为基线；鉴权相关结论已被 0.3.0-rc.4 改写，**冲突处以本节为准**。

- **`connection.requestRejection` 已移除。** `@deepseek-ai/dsh@0.3.0-rc.4` 的安装包源码与 `lib` 都搜不到这个符号；运行时实测插件调用它得到 `503 {"code":"E_INTERNAL","message":"鉴权能力不可用"}`，`/probe` 同时报 `connection.requestRejection 不可用`。现行准入由宿主 `dsh-host-webserver` 在进入 handler 之前完成：路由注册时声明 `auth: 'required'`（`dsh-host-webserver/src/index.ts:635-643` 先 `authorize()`，拒绝时写 401/403/503；`:781` 默认即 `'required'`），官方 `dsh-host-open-in-app` 同样只声明 `auth: 'required'`、不在 handler 里自检。插件 5 条路由因此统一写 `auth: 'required'`，不再自建鉴权。
- **`connection` 的现行公开句柄是 `admit(request)`。** 服务实现为 `dsh-client-connection/src/rpc-host.ts:58` 的 `HostConnectionService`：`admit(request)` 返回 `{ peer }` 或 `{ rejection: 401 | 403 | 503 }`。本插件只在 `/probe` 里可选读取它核对宿主能力（探针项 `connection.admit`）；路由处理本身不依赖 `connection`，`inject` 也只剩 `['webServer']`。
- **缺 `connection` 不再影响插件加载。** 插件照常加载、路由照常注册；`connection.admit` 探针记 fail 或 skipped，模板接口不受影响。

**宿主包路径导航（0.3.0-rc.4）**：宿主子包不在顶层 `node_modules/@deepseek-ai/`，而在 dsh 安装目录自己的依赖里：`.../node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-*/`（本机实测为 `C:\Users\glacier\AppData\Local\fnm_multishells\13356_1797639862932\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\`）。要翻 `dsh-host-webserver`、`dsh-client-connection` 等源码请到这个目录，不要去顶层找。另：`dsh plugin --profile <p> add <DIR>` 装进 profile 的 `node_modules`；用 `file:` 引用时是复制件，改完源码要重新 `add` 并重启宿主才生效，不是热更新。

## §1 宿主版本与包结构

- 宿主包：`@deepseek-ai/dsh`，本插件基线 `0.2.2-rc.5`；`engines.node >= 24.9.0`。
- 宿主按功能拆成多个子包（`dsh-agent`、`dsh-llm`、`dsh-tools`、`dsh-host-webserver`、`dsh-client-ui-conversation`、`dsh-client-ui-renderer` 等）。**服务**通过 Cordis 容器按名字取用；**值**（`defineTool`、`HarnessError`、`schemastery`）可以直接 import，靠宿主的运行时解析表找到，见 §1.1。
- 客户端代码运行在受限沙箱，只能 `require` 白名单模块（见 §5.4），不得 import 宿主 Client 包。

### §1.1 宿主如何解析 `@deepseek-ai/*`

结论：**profile 的 `node_modules` 里没有 `@deepseek-ai/dsh-tools`，但插件代码 import 它能成功**——宿主在进程内替换了 Node 的模块解析器，把「安装目录的依赖闭包」直接映射给所有插件。

链路（`dsh-app-boot`，0.2.2-rc.5）：

1. `profile-boot` 启动时调 `createRuntimeResolution({ installAnchor, profile, home })`，产出不可变的 `RuntimeResolution`（`DSH/node_modules/@deepseek-ai/dsh-app-boot/lib/types/profile.d.ts`）。
2. `collectInstallationScopePackages()` 从 dsh 安装目录自己的 `package.json` 出发做 BFS，沿 `dependencies` / `peerDependencies` / `optionalDependencies` 收集整棵依赖树，记下每个包的 `packageDir`、`declarer`（选中它的那条边的声明者）、`version`，`scope` 记为 `installation`。`@deepseek-ai/dsh` 声明了 `dsh-base`，而 `dsh-base` 又把 `dsh-tools`、`dsh-llm` 等约 100 个 `@deepseek-ai/dsh-*` 全部声明为依赖（`dsh-error` 经 `dsh-llm`、`dsh-jobs-*`、`dsh-terminal` 等间接进来，`dsh-base` 并不直接声明它）——这就是它们出现在解析表里的原因，与 profile 装了什么无关。
3. `collectProfileScopePackages()` 再把 profile 自己声明的包加进来，`scope` 记为 `profile`。最终 `entries` 是「installation 条目在前、profile 条目在后」的优先级序列。
4. `installRuntimeInterception(resolution)` 同时接管 ESM 与 CJS 两条路径：ESM 侧按特性探测分流（源码判据是 `"getOrCreateModuleJob" in esm`，当前 Node 24 命中现代分支）——现代分支只替换 `loader.resolveSync`，legacy 分支才同时替换 `loader.resolve` 与 `loader.resolveSync`；CJS 侧替换 `Module._resolveFilename`。拿内部接口的方式是 `createRequire(import.meta.url)('node-addon-require-builtin')` 再 `requireBuiltin('internal/modules/esm/loader')` 等——即依赖一个原生 addon 取 Node 内部模块。`registerWorkerResolution()` 把同一张表注入 Harness 自己创建的 Worker。
5. 被改写后的解析会把「请求方」当成 `declarer` 的锚点，因此报错栈里的路径会还原成调用方的真实位置（`throwWithImporter` / `throwWithoutCjsAnchor`）。
6. Cordis 侧对应服务是 `PluginPackages`（`ctx.pluginPackages`），暴露 `resolution`、`packageOf(specifier, parentURL)`、`metaOf()`，供插件市场与元数据读取使用。

对本插件的三条直接约束：

- **不能把值导入的宿主包标成 optional peer**。optional 的含义是「缺了也能跑」，但运行时解析表是按安装版本算的：宿主版本不带这个包，`import` 在插件加载阶段就抛 `ERR_MODULE_NOT_FOUND`，整个插件不加载。故 `dsh-tools`、`dsh-error` 必须是普通 peerDependency。`scripts/check-host-deps.mjs` 把这条规则机器化。
- **构建期必须 external**。解析表指向的是宿主那份实体；打进 bundle 会得到第二份定义，`instanceof HarnessError` 之类的判断失效。`SERVER_EXTERNALS` 因此必须与 peer 清单同源。
- **脱离宿主跑不起来**。仓库外的 Node 进程没有这张解析表，`test/` 里 import 插件入口会直接失败。这是 devDependencies 里那批宿主包存在的原因（见 `CONTRIBUTING.md`），也是 `src/server/tool.ts` 只用 `import type`、把 `defineTool` 的调用推到 `tool-host.ts` 的分层动机——纯逻辑单测不必加载宿主运行时图。

另注：`dsh-tools` 自身有 7 个 peer（`cordis`、`dsh-agent`、`dsh-llm`、`dsh-scope`、`dsh-session`、`dsh-system-prompt`、`dsh-user-approval`）。宿主里这些包都在同一张解析表内，所以插件不用管；但在仓库里直接 import 时需要它们全部装在 devDependencies，否则 `dsh-tools` 的 `lib/shared-*.js` 会连环报缺包。

## §2 插件入口、bundle patch 与安装

| 项         | 结论                                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件形态   | npm 包 + `cordis.patch.yml` 插入行；`package.json` 需 `dsh.bundle.patch` 指向该文件                                                             |
| 入口       | `src/index.ts` 导出 `name`、`Config`、`apply(ctx)`；卸载逻辑挂在 `ctx.on('dispose')`                                                            |
| 安装       | 只能通过 `plugin_manager install_bundle(target=<包目录绝对路径>)` 装进 profile；不支持直接改宿主源码                                            |
| 客户端声明 | `package.json` 的 `dsh.client = { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] }`，并导出 `./client` |
| 静态资源   | `./locale/*.json`（中英文案）、`./icon`（≤ 256 KiB）                                                                                            |
| 元数据     | 插件名与简介取自 locale 的 `meta.title` / `meta.description`                                                                                    |
| 版本 pin   | 发布须 pin `@deepseek-ai/dsh-*@0.2.2-rc.5` 与 `@deepseek-ai/cordis@~4.1.0`（peerDependencies）                                                  |

## §3 工具注册

- 注册 API：`ctx.tools.register(definition, options?)`，返回卸载函数。
- **注册时机**：`tools` 服务可能晚于插件就绪。用 `ctx.inject(['tools'], (scope) => …)` 等它就绪（`cordis/lib/types/registry.d.ts:101-109`，是 `ctx.plugin({ inject, apply })` 的简写），在回调里 `scope.effect(() => scope.get('tools').register(def))`：服务变化时 Cordis 卸载并重跑，注销由 effect 接管。不要放进 `export const inject`——那样服务缺失会让整插件不加载，连带 HTTP 路由一起没有。取服务统一走本仓库的 `readService(scope, name)`（`src/index.ts`，就是 `scope.get?.(name)` 的薄包装，缺失返回 `undefined`），别在每处直接 `scope.get?.()`。
- `parameters` 与 `output.schema` 使用 **JSON Schema 风格**（非 zod）；`execute(args, exec)` 返回 `unknown`；`output.render(args, value)` 返回 `ContentBlock[]`。
- 推荐用 `defineTool()` 获得类型推导：`DSH/dsh-tools/lib/types/schema.d.ts:248`。
- 完整样例：`DSH/dsh-tool-todo/src/index.ts:136-189`（含参数、输出、渲染）。
- 工具结果直接回到模型上下文；**不要**用它驱动 UI（UI 走客户端自建通道）。

## §4 配置与本地存储

- 配置：`export const Config = schemastery.z.object({...})`，宿主据此自动渲染设置页；字段支持 `description`、默认值与范围校验。
- 配置读取为运行时快照，不监听变更；修改在下次请求/下次打开卡片时生效。
- 私有数据：`ctx.storageDomain.open(defineDomain({ name, version, tables, global }))`，配合 zod 定义表结构；适合需要跨会话保留的小数据。
- 本插件不使用持久化存储（卡片状态只在客户端内存），仅保留扩展位。

## §5 客户端槽位与渲染约束

### 5.1 可用槽位

| 槽位                      | 用途                         | 关键事实                                                                                                                                                                                                                                                     |
| ------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `conversation.input.left` | 输入框左侧工具区，放优化按钮 | `standardProps` 含 `inputActions: InputActions`（`DSH/dsh-cordis-client-runner/src/client/slot-catalog.ts:1479-1533`，`1520` 行）                                                                                                                            |
| `shell.overlay`           | 根级浮层，放卡片             | `DSH/dsh-client-ui-layout/src/client/index.ts:107`；顶层渲染，`z-index: 20`，容器 `pointer-events: none`、子元素 `auto`；官方 15+ 处使用                                                                                                                     |
| `conversation.composer`   | 整体接管输入区               | 选举式替换（`dsh-client-ui-renderer/src/client/registry.ts:93-96`），`owner` props 仅 `{sessionId, session, pendingInteraction}`（`dsh-client-ui-conversation/src/client/contract/slots.ts:651-659`），**读不到也写不了居民草稿**；官方 4 个用例全是模态场景 |

**槽位选举语义**（`dsh-client-ui-renderer/src/client/scoped-slots.tsx:1451-1479`）：同一 `kind: 'single'` 槽位的 entries 按 `priority` 升序、同优先级保注册序，依次调用 `entry.select(ownerProps)`，第一个返回非 `null` 的渲染，其余不挂载；`select` 抛错被捕获后视为弃权（`chain selector crashed ... treating as declined`），继续下一个。

**结论**：本插件用 `conversation.input.left` 放入口按钮，用 `shell.overlay` 放卡片；不接管 `conversation.composer`。

### 5.2 草稿读写

| 能力     | API                                                                                                                   | 位置                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 读草稿   | `useInput(s => s.draft)`                                                                                              | `slot-catalog.ts:1519`；`InputState` 见 `contract/input.ts:306-326`（`draft` 308、`draftRev` 312、`phase` 319）  |
| 写草稿   | `inputActions.setDraft(text)`                                                                                         | 声明 `contract/input.ts:282`，实现 `input/facade.ts:229-237`：整段替换、合并 undo、光标落结尾、**清除引用 chip** |
| 插入文本 | `inputActions.insertText(text)`                                                                                       | `contract/input.ts:280`；`adjudicating/submitting/sending` 阶段被拒（`input/facade.ts:151-154`）                 |
| 其它     | `insertQuote`、`captureInsertion`、`persistDraft`、`addAttachments`、`removeAttachment`、`pruneAttachments`、`submit` | `contract/input.ts:264-293`；**没有 `getDraft`**                                                                 |

### 5.3 渲染与交互约束

- 浮层用 `react-dom` 的 `createPortal` 挂到 `document.body`：`conversation.input.left` 等输入槽的契约注释明确「fixed overlays must portal to the document body because the docked composer contains them」（`contract/slots.ts:301-340`），且 docked composer 会裁切（`slot-catalog.ts:1482-1483`）。
- Tooltip **自建**：纪律禁止 `require('@deepseek-ai/dsh-client-ui-primitives')`（`practices.md:35`），应照 `skeleton/InputBar.tsx:506-519` 的 markup/CSS/behavior 复刻（定位、`delayMs=500`、hover/focus 触发），类名换插件前缀。
- 样式只取 `--dsw-alias-*` token；组件抛错会让整个 slot 空白，必须加 ErrorBoundary。

### 5.4 客户端可 require 的模块（仅 11 个）

`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`zod`、`@tanstack/react-virtual`、`@deepseek-ai/dsh-client-store`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-dockkit`。
**注意**：`@deepseek-ai/dsh-client-ui-primitives` 虽在平台可加载表内，但 `practices.md:35` 明令不得 `require`；本插件不依赖它，控件自写。

## §6 模型调用

| 能力       | API                                                                                                                                                              | 位置                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 流式生成   | `ctx.llm.stream(GenerateOptions)`                                                                                                                                | `DSH/dsh-llm/lib/types/types.d.ts:538`                                                                   |
| 默认模型   | `ctx.agentDefaultModel.currentSelection()` → `{ provider, model, reasoningEffort? }`                                                                             | 由宿主解析，插件不接触 API key                                                                           |
| system 段  | `ctx.systemPrompt.section({ name, order, text })`                                                                                                                | 用于给 agent 注入说明，不适合放优化结果                                                                  |
| 发送前钩子 | Host waterfall `agent/pre-step`，payload `{ agent, messages, turn, step, signal, modelSelection }`，可返回 `{ kind: 'reject' }` 或 `{ kind: 'enter', messages }` | `DSH/dsh-agent/lib/types/runtime-types.d.ts:340`；可整体替换用户消息，但**没有客户端「按下发送」拦截点** |

**结论**：优化调用直接走 `ctx.llm.stream`，与卡片展示解耦；不使用 `agent/pre-step` 自动改写。

## §7 HTTP 路由、SSE 与鉴权

- 注册：`ctx.webServer.register({ kind: 'exact', path, handler, auth: 'required' })`（`DSH/dsh-host-webserver/lib/types/index.d.ts:39-45`、`188`）。
- handler 签名：`(req: IncomingMessage, res: ServerResponse) => void | Promise<void>`。
- SSE 官方范例：`DSH/dsh-client-hmr/src/index.ts:181-194`；响应头 `text/event-stream`、`no-cache`、`keep-alive`；`res.write()` 推帧，`res.on('close')` 清理。
- 鉴权（0.3.0-rc.4 起）：注册路由时声明 `auth: 'required'`，由宿主 `dsh-host-webserver` 在进入 handler 前准入。0.2.2-rc.5 时代的 `ctx.get('connection').requestRejection(req)` 已被移除，**不要再照抄**，详见 §0。
- 会话 cookie：HttpOnly，名字 `dsh-auth-<base64url(sha256(authority))>`，`Path=/`、`SameSite=Strict`；同源 `fetch` 自动携带。
- 无 CORS 支持：跨源请求不带 cookie，等于天然拒绝。

## §8 命令通道与 Remote/Typert 限制

| 通道          | 可用性                | 说明                                                                                                                                                                                             |
| ------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Typert Remote | 第三方基本不可用      | `@Remote` 只是标记，需 `dsh-typert-generator` 生成 `./typert` 与 `./remote`；npm 仅 `0.0.1-rc.1`，与 0.2.2 版本线不同                                                                            |
| 命令          | 可用                  | 客户端 `ctx.remote.commands.execute(agentId, '/x args', [], signal)` ↔ Host `ctx.commands.register(def)`（`DSH/dsh-commands/src/index.ts:285`）；不经模型，返回 `RemoteResult<CommandExecution>` |
| 自建 HTTP     | 可用，推荐            | 见 §7；不受 Remote 生成管线限制                                                                                                                                                                  |
| 工具调用      | 无 `ctx.tools.invoke` | 客户端不能直接调工具                                                                                                                                                                             |

**命令通道的代价**：结果会渲染成对话流里的命令节点（`CommandNode.outcome{kind,text}`，`client-ui-chat/.../command.ts:50-71`），用户需滚动才看见；`recordInput: true` 还会把参数与结果写入会话记录。故仅作兜底。

## §9 已知限制与坑

1. 第三方不能新增 Remote 命名空间；客户端→Host 只能走命令或自建 HTTP。
2. renderer 目录无内置 portal 原语；浮层用 `react-dom` 的 `createPortal` 自行挂到 `document.body`，并处理层级与定位。
3. `conversation.composer` 接管成本高（需复刻附件、@、队列、审批），且拿不到居民草稿。
4. 客户端沙箱不允许 import 宿主 Client 包；组件异常会导致整个 slot 空白。
5. `setDraft` 会清除引用 chip / quote chip，替换前需确认。
6. docked composer 会裁切浮层；`shell.overlay` 的 `z-index: 20` 压得住主面板，压不住侧栏抽屉。
7. 命令结果进入对话流，噪音大，不适合传输大文本。
8. `agent/pre-step` 只能改消息，不能阻止客户端已发出的请求。
9. 插件与宿主版本强绑定；跨 rc 版本升级需重新验证槽位与类型。
10. 宿主解析 `@deepseek-ai/*` 靠原生 addon 取 Node 内部模块（`node-addon-require-builtin`）并改写 `Module._resolveFilename` 与 ESM loader（现代分支只改 `resolveSync`，legacy 分支另改 `resolve`）。Node 内部结构一变就可能整个启动失败（源码里对 `getOrCreateModuleJob` / `getModuleJobForImport` 做了双分支适配，说明这层已经在跟版本走了）。插件侧无需处理，但别把这份解析表当成稳定 API。

## §10 待运行时验证清单

1. `ctx.tools.register` 的 JSON Schema 是否与宿主校验器完全兼容（`defineTool` 样例为准）。
2. `webServer.register` 的 `kind: 'exact'` 匹配规则（大小写、尾斜杠、query）。
3. ~~`requestRejection` 在插件路由中的实际返回与放行条件。~~ 已随 0.3.0-rc.4 移除而作废，改由 §0 的 `auth: 'required'` 与 `connection.admit` 结论取代（2026-12-19 真实宿主实测）。
4. `shell.overlay` 的 `pointer-events`、层级与宿主抽屉/弹窗的叠加关系。
5. `conversation.input.left` 的 `inputActions` 是否在所有会话状态注入。
6. `useInput` 的更新时机与 `draftRev` 递增语义。
7. `setDraft` 对 chip、undo 栈、光标位置的真实影响。
8. SSE 在宿主开发服务器（Vite）下是否被缓冲；必要时加 `X-Accel-Buffering: no`。
9. `ctx.llm.stream` 的中止语义与错误类型（是否抛 `AbortError`）。
10. 插件 bundle 的客户端产物是否被宿主正确加载（`dsh.client.immediately` 的时序）。
11. `PluginPackages.refresh()` 在插件热重载后是否真的替换掉旧映射（源码注释说「不卸载模块、不清 Node 缓存」，升级插件需自行卸载）。
12. 安装目录里 `dsh-tools` 的 7 个 peer 在解析表中是否始终可见——若某个 profile 的 bundles 触发了 `skippedBundles`，那条依赖边会被跳过。
