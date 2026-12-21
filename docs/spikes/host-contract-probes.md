# 宿主契约探针实录（DSH 0.2.2-rc.5）

> 日期：2026-12-04
> 环境：Windows 11、Node v24.15.0、DSH 0.2.2-rc.5
> 测试 profile：`po-web`（由 `dsh --profile po-web --from-default-profile web --dump-config` 初始化）
> 测试服务：`dsh --profile po-web --port 3099 --no-open`

本文件是 issue #1 的运行时证据记录。探针分两层：服务端 `GET /dsh-prompt-optimizer/probe` 读取 Cordis 服务句柄，客户端在真实浏览器中读取槽位、DOM 与 `useInput` 状态；SSE 由浏览器 `fetch` 逐帧计时。每行证据按「行为实测 / 句柄存在性 / 脚本观测」标注强度，图例见 §2；只验证句柄是函数的项不据此声称行为正确。原始 JSON 与截图位于 `.scratch/ui-probe/`（本地工作区，已加入 `.gitignore`）。

## 1. 安装生命周期

| 步骤 | 命令                                                      | 结果                                                                                                                                                   |
| ---- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 安装 | `dsh plugin --profile po-web add .`                       | pnpm link 到本仓库；`dsh --profile po-web --dump-config` 出现 `# == dsh-prompt-optimizer` 与 `- id: dsh-prompt-optimizer / name: dsh-prompt-optimizer` |
| 卸载 | `dsh plugin --profile po-web remove dsh-prompt-optimizer` | dump-config 输出 `patch: entry "dsh-prompt-optimizer" not found`，插件条目消失                                                                         |
| 重装 | `dsh plugin --profile po-web add .`                       | dump-config 再次出现条目，且之前的 `config.countdownSeconds: 6` 保留                                                                                   |

插件管理器详情页显示「提示词优化」v0.1.0、状态「运行中」、代码来源 `link:D:\dev\works\github\free5394\dsh-prompt-optimizer`；设置页配置区显示完整 7 项。截图为 `.scratch/ui-probe/plugin-detail.png`、`.scratch/ui-probe/plugin-config.png`。

## 2. 客户端与宿主契约探针

自动化脚本：`scripts/ui-probe.mjs`（Edge headless，`playwright-core`）。原始结果：`.scratch/ui-probe/evidence.json` 与 `card-open.png`、`card-empty.png`、`card-closed.png`。

证据类型图例（每一行只标一种，证据强度依次递减）：

- **行为实测**：探针读取真实值并对其内容做断言（返回值、逐字符比对、矩形、逐帧计时）。
- **句柄存在性**：只断言 `typeof ctx.X.Y === 'function'`，不调用、不验证行为。这类行不得据此声称该服务的行为已验证。
- **脚本观测**：由 `scripts/ui-probe.mjs` 在真实宿主里额外记录的现象，不属于探针输出的判据，单列在 §2.1。

| #   | 探针                                 | 结果     | 证据类型   | 证据                                                                                                                                                                                                           |
| --- | ------------------------------------ | -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `conversation.input.left` 槽位       | pass     | 行为实测   | 入口按钮已挂载：`button`（`aria-label="优化提示词"`、24×24 px 由脚本观测补充）                                                                                                                                 |
| 2   | `shell.overlay` 浮层槽位             | pass     | 行为实测   | 图层 `pointer-events=none`；子元素 `pointer-events=none` 为记录值，不作判据                                                                                                                                    |
| 3   | `useInput` 草稿读取                  | pass     | 行为实测   | 草稿与输入框逐字符一致，长度 17（含换行）                                                                                                                                                                      |
| 4   | `draftRev` 字段可读且为整数          | pass     | 行为实测   | `draftRev` 可读且为整数：当前=17；递增验证由 `setDraft` 探针承担                                                                                                                                               |
| 5   | `inputActions.setDraft` 写回         | pass     | 行为实测   | 空草稿写入探针文本后 `draftRev 18 → 19`，长度 17；`setDraft('')` 可清空                                                                                                                                        |
| 6   | 卡片 portal 到 `document.body`       | pass     | 行为实测   | 卡片 `parentElement === document.body`                                                                                                                                                                         |
| 7   | 卡片不遮挡输入区                     | pass     | 行为实测   | 卡片 `151–435`、输入区 `443–557`，两矩形不相交（8 px 为两矩形差）                                                                                                                                              |
| 8   | `webServer.register` 句柄            | pass     | 句柄存在性 | `ctx.webServer.register` 为函数                                                                                                                                                                                |
| 9   | `connection.requestRejection` 句柄   | pass     | 句柄存在性 | `ctx.connection.requestRejection` 为函数                                                                                                                                                                       |
| 10  | `llm.stream` 句柄                    | pass     | 句柄存在性 | `ctx.llm.stream` 为函数                                                                                                                                                                                        |
| 11  | `llmModels` 服务                     | **fail** | 句柄存在性 | 宿主未暴露 `llmModels` 服务；降级为 `ctx.llm` 路由                                                                                                                                                             |
| 12  | `agentDefaultModel.currentSelection` | pass     | 行为实测   | 返回 `{"provider":"deepseek-official","model":"deepseek-flash"}`                                                                                                                                               |
| 13  | `tools.register` 句柄                | pass     | 句柄存在性 | `ctx.tools.register` 为函数                                                                                                                                                                                    |
| 14  | `schemastery Config` 默认值          | pass     | 行为实测   | `schema.uid=869`；默认值 `{"defaultTemplateId":"user-basic","templateDir":"~/.dsh/prompt-optimizer/templates","maxInputChars":20000,"stream":true,"modelOverride":null,"countdownSeconds":5,"autoStart":true}` |
| 15  | SSE 在宿主开发服务器下的分块到达     | pass     | 行为实测   | 帧数 3，首帧 132 ms，总耗时 376 ms（`src/client/probe-runner.ts:237-241` 判 `帧数>=3` 且非整段缓冲）                                                                                                           |

统计：15 项 = 行为实测 10 项（#1–7、#12、#14、#15）+ 句柄存在性 5 项（#8–11、#13）。其中 #14 为逐项比对默认值，#4 只覆盖字段可读性，#15 由浏览器 `fetch` 逐帧计时（`src/client/probe-runner.ts:211-247`）。探针总数与服务端 7 项 + 客户端 8 项（`src/shared/probes.ts:57-77`）一致，卡片按同一列表渲染。

### 2.1 脚本观测（不计入上表判据）

`scripts/ui-probe.mjs` 在真实宿主里记录到、但探针本身不校验的现象：

| 观察对象       | 观测结果                                                              | 说明                                                                       |
| -------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 探针路由可达性 | `GET /dsh-prompt-optimizer/probe` 返回 200                            | 只证明路由在运行时可达，不证明 `register` 的行为符合契约                   |
| 同源鉴权放行   | 同源浏览器请求未被拒绝                                                | 只证明当前宿主下 `requestRejection` 未拦截，未构造跨源/未授权请求          |
| SSE 响应头     | 含 `cache-control: no-cache, no-transform` 与 `x-accel-buffering: no` | 响应头由 `scripts/ui-probe.mjs` 记录，`runSseProbe` 不校验头部，只计时分块 |

补充 UI 证据：

- Tooltip：hover 650 ms 后可见，文案「优化提示词」。
- 卡片尺寸：`482×429 px`（CSS 宽 480 px，含左右各 1 px 边框）；`max-height: min(560px, 60vh)` 生效。
- 空态：清空输入框后打开卡片，显示「请先在输入框输入提示词」与说明文字，`data-dsh-po-empty` 存在。
- Esc：卡片关闭，`data-dsh-po-card` 数量归 0；焦点回到入口按钮（`focusAfterEscape=true`）。
- 焦点循环：关闭按钮聚焦时 `Shift+Tab` 回绕到页脚「关闭」，再 `Tab` 回到头部「关闭」，卡片内焦点不逃逸。
- 草稿比对：输入「第一行：界面探针\n第二行：保留换行」后，卡片 `data-draft-length=17`，`innerText` 与 `useInput` 草稿完全一致；`setDraft` 写入「第一行：验证草稿\n第二行：保留换行」后长度同为 17，`draftRev` 从打开时 0 递增到 17，写入后再 18 → 19。

## 3. 设置页配置契约

脚本：`scripts/ui-config-probe.mjs`，原始结果 `.scratch/ui-probe/config-evidence.json`，截图 `.scratch/ui-probe/plugin-config.png`。

- 插件详情页出现 `[data-plugin-config]` 配置区，标题「配置」。
- 7 个字段全部渲染，默认值：`user-basic`、`~/.dsh/prompt-optimizer/templates`、`20000`、`true`、空（`modelOverride=null`）、`5`、`true`。
- `countdownSeconds=61` 被拒绝，提示「倒计时秒数 必须是 0–60 的整数。」；`countdownSeconds=0` 可保存（值为 0）；改为 `6` 后保存成功，`cordis.patch.yml` 对应条目写入 `config.countdownSeconds: 6`。
- `modelOverride=bad-model` 被拒绝，提示「指定模型必须是 provider/model 形式」；清空后恢复 `null`。
- 配置保存走宿主 `settings` 服务，无需重启插件；当前值在下一次打开卡片时读取。

### 3.1 宿主契约偏差（已确认）

1. **设置有自动渲染的错觉**：宿主不会仅凭 `export const Config` 自动生成设置页。必须在插件 bundle 的 `package.json` 中声明 `dsh.client`，并在客户端通过 `plugins.bundle.config` 槽位注册配置组件；`ConfigForm` 使用 `ctx.configForms.get('dsh-prompt-optimizer')` 读写表单。
2. **volatile 字段**：`dsh-settings` 的 `volatileForm()` 只收集 `schemastery` 中带 `.volatile()` 标记的字段。七项配置全部加 `.volatile()` 后，`settings.describe()` 才返回该 entry 的 form；否则配置区会一直停在「正在读取配置…」。
3. **Volatile 值不是普通原始值**：`new Config({})` 的字段是带 `get()` 与 `Symbol(cosmokit.volatile.write)` 的实时包装，`JSON.stringify` 得到 `{}`；读取默认值必须逐字段调用 `.get()`。`export const Config` 也不能标注为 `z<PromptOptimizerConfig>`（Volatile 类型不兼容），应由 `Config` 类型自身携带 `Volatile<T>` 或省略显式标注。

## 4. 对开放问题的回写

- **OQ-02**：`agentDefaultModel.currentSelection` 与 `schemastery Config` 已按行为实测核对（返回真实选择、默认值逐项比对）；`webServer.register`、`connection.requestRejection`、`llm.stream`、`tools.register` 四条只核对句柄存在性，行为未逐条验证，脚本观测另见 §2.1；`llmModels` 在本轮实测的宿主中不存在（句柄存在性判据判 fail），插件模型路由统一走 `ctx.llm.stream`，后续工单不得再依赖 `llmModels`。
- **OQ-03**：`conversation.input.left` 与 `shell.overlay` 均可正常挂载第三方组件；`shell.overlay` 的图层本身 click-through，卡片必须 portal 到 `document.body` 才能避开 docked composer 的裁切。
- **OQ-04**：`useInput(s => s.draft)` 可读全文且无防抖；`draftRev` 对外可读且为整数（探针只校验可读性，递增由 `inputActions.setDraft` 探针验证）；`inputActions.setDraft(text)` 可整段写回并递增 `draftRev`。`setDraft` 的 chip 清除行为未在本轮构造引用 chip 验证，保留为残余假设；空草稿时 Lexical `innerText` 返回 `"\n"`，客户端比对需归一化为空串。
- **OQ-05**（会话切换自动关闭）：本轮未构造双会话切换，保留待后续运行时确认。

## 5. 复现命令

```powershell
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run build
dsh plugin --profile po-web add .
dsh --profile po-web --port 3099 --no-open
node scripts/ui-probe.mjs "http://127.0.0.1:3099/?token=<TOKEN>" .scratch/ui-probe
node scripts/ui-config-probe.mjs "http://127.0.0.1:3099/?token=<TOKEN>" .scratch/ui-probe
```

改完插件代码必须重来一遍：`pnpm run build` → 结束旧实例 → 重新 `dsh --profile po-web --port 3099 --no-open`。宿主加载的是 profile 里 link 指向的 `dist/`，不重建就还是旧产物；端口被旧进程占着时新实例会直接退出，表现为页面还是老样子。

---

## 6. 宿主 0.3.0-rc.4 契约变化（2026-12-19 追加，不改上文）

> 环境：DSH `0.3.0-rc.4`，profile `web-po`，临时诊断实例 `dsh --profile web-po --port 3097 --no-open`（与 3099 同配置）。

- **`connection.requestRejection` 已移除**：`@deepseek-ai/dsh@0.3.0-rc.4` 安装包源码与 `lib` 构建产物均搜不到该符号；`HostConnectionService`（`@deepseek-ai/dsh-client-connection/src/rpc-host.ts:58`）公开的是 `admit(request)`，返回 `{ peer }` 或 `{ rejection: 401 | 403 | 503 }`。
- **宿主 WebServer 已在 handler 前完成准入**：`@deepseek-ai/dsh-host-webserver/src/index.ts:635-643` 先 `authorize()`，拒绝时写 401/403/503；`:781` 的 `auth` 缺省即 `'required'`。官方 `dsh-host-open-in-app` 同样只注册 `auth: 'required'` 路由、不自检。
- **现象复现**（带启动日志 `?token=` 登录后的 cookie）：`GET /dsh-prompt-optimizer/templates` → `503 {"code":"E_INTERNAL","message":"鉴权能力不可用"}`；`GET /dsh-prompt-optimizer/probe` → `503 {"rejected":503,"reason":"connection.requestRejection 不可用","probes":[]}`；不带 cookie 时宿主先回 `401 unauthorized`。
- **修复口径**：5 条路由显式 `auth: 'required'`，删除插件自检；探针项 `connection.requestRejection` 改为 `connection.admit`（只核对句柄存在性）。上文 §1–§5 是 0.2.2-rc.5 的历史记录，原样保留。
- **修复后复验**（2026-12-19，web-po profile 重装 `file:` 依赖、重启临时实例 3097）：未登录 `GET /dsh-prompt-optimizer/templates` → `401`；带启动日志 `?token=` 换来的会话 → `200`，`templates` 共 7 个内置模板（`user-plan`、`system-analytical`、`system-basic`、`user-basic`、`iterate-general`、`system-format`、`user-pro`），`errors` 为空；`GET /dsh-prompt-optimizer/probe` → `200`，7 项中 `connection.admit` 为 `pass`（`ctx.connection.admit 为函数`）、`llmModels` 为 `fail`、其余 5 项 `pass`；未登录 `GET /probe` → `401`。验证后临时实例已关闭。

## 7. 槽位注入实参契约（2026-12-21 追加，不改上文）

> 环境：DSH `0.3.0-rc.4`，profile `po-0c552048-ad8e`，临时实例 `dsh --profile po-0c552048-ad8e --port 3123 --no-open`；探针为仓库内一次性 Playwright 脚本（用完删除）。

**为什么补这一节**：本轮给设置页接主会话模型投影时，把 `inject` 收到的实参当成必然存在，直接读 `props.useProjection`。真实宿主对 `plugins.bundle.config` 的 `inject` 是**无参调用**，读属性即 `TypeError`，整个槽位被宿主替换成 `<div data-plugin="" data-slot-error="plugins.bundle.config">` 占位——设置页配置区整块消失。单测与 JSDoc 探针都传了 props，因此一路全绿直到真机。

### 7.1 宿主源码里的调用口径（`@deepseek-ai/dsh-client-ui-renderer`）

| 位置                                                                              | 事实                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/client/scoped-slots.tsx:194` `runInject(entry, binding, actions)`            | 先按 `binding !== undefined` `args.push(binding.key)`、按 `actions !== undefined` `args.push(actions)`，再 `inject(...args)`。**实参由槽位 scope 决定，不是组件 props**。                                                         |
| `src/client/scoped-slots.tsx:281` `cachedRootInject`                              | `scope: 'root'` 的槽位传 `binding = undefined`、`actions = undefined` → **零实参**。`plugins.bundle.config` 声明即 `{ kind: 'keyed', scope: 'root' }`。                                                                           |
| `src/client/scoped-slots.tsx:295` / `:313` `cachedSessionInject` / `…MaybeInject` | 只有 `session` / `session-maybe` 槽位才带一个实参（`binding.key`，即 `sessionId`），声明了 store 时再多一个 actions。                                                                                                             |
| `src/client/scoped-slots.tsx:487` `SlotErrorBoundary.render`                      | 渲染期抛错时输出 `<Anchor data-plugin="" data-slot-error={slotKey} />`；同时 `console.error('slot entry crashed in …')` 且经 `pageerror` 上报。                                                                                   |
| `dsh-client-ui-plugin-manager/src/client/slot-contract.ts:174`                    | `plugins.bundle.config` 的 owner props 是 `PluginConfigViewProps`（`{ view, form? }`），**与 `inject` 实参无关**；`renderSlot('plugins.bundle.config', { view: 'page' }, { entryKey })` 的第三个参数才是 entry 私有 owner props。 |

### 7.2 结论（写代码时按这个来）

- `inject` 想拿会话投影，**不能**指望实参带 `useProjection`；root scope 的槽位只拿得到 owner props。
- 需要会话投影的入口是 `ctx.uiSession.provide({ hooks, keyedHooks, props, resolve })`（`dsh-client-ui-session/src/client/index.ts:373`），由 `keyedHooks: { projection: key => binding.session.projections.faceOf(key) }` 拿到投影面后再 bind 成 `useXxx` 回调——宿主自己的 `useProjection` 就是这么来的。
- 任何 `inject` 都按「实参可能不存在」实现：签名 `props?: …`、取值用 `props?.x`、缺失走降级分支。
- 观测点：槽位一旦崩溃，`[data-plugin-config]` 仍会匹配到占位 div，`innerText` 为空串——判据要认 `data-slot-error`，别按「字段缺失」方向排查（已进 `scripts/ui-config-assert.ts` 的前置判定）。

### 7.3 复现命令

```bash
# 1) 构建并装进独立 profile
pnpm run build
dsh plugin --profile po-0c552048-ad8e add ./

# 2) 起宿主，取 ?token= 启动地址
dsh --profile po-0c552048-ad8e --port 3123 --no-open

# 3) 打开插件详情页，读配置区 HTML
#    崩溃时形如 <div data-plugin="" data-slot-error="plugins.bundle.config"></div>
#    正常时首个子节点是 <section class="dsh-po-config" aria-label="配置">
```

复现时的控制台原文（`pageerror`）：`TypeError: Cannot read properties of undefined (reading 'useProjection') at inject (…/dsh-prompt-optimizer/client.js)`。
