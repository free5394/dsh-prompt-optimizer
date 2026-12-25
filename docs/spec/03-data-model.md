# 03 数据结构与配置

> 状态：reference（实现参考；随源码同步）
> 最后更新：2026-12-25
> 上游依赖：`01-requirements.md`、`02-flows.md`
> 层级说明：§1–§7 为实现参考，与源码不一致时同 PR 判断并回写对齐；§6 持久化与 `07-security-nfr.md` §6 不落盘承诺对齐；§8 为文档导航。

本文件定义插件的配置项、客户端卡片状态模型、SSE 帧格式与错误码。**所有 TypeScript 片段仅用于说明，不用于实现**（概念参考，实际实现见 `src/`）。

## 1. 配置项（Config）

配置通过宿主 `@deepseek-ai/schemastery` 的 `export const Config` 声明；每个字段必须带 `.volatile()` 才会进入宿主 `settings` 服务的可变表单，设置页由插件通过客户端 `plugins.bundle.config` 槽位注册的配置组件渲染（peer 范围见 `04-api.md` §9.1；契约探针与 0.3.0-rc.4 变化见 `docs/spikes/host-contract-probes.md`）。全部为全局配置，不区分会话。

| 键                  | 类型     | 默认值                                | 取值约束                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 生效时机                                                  | 对应需求 |
| ------------------- | -------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | -------- |
| `defaultTemplateId` | `string` | `"user-basic"`                        | 预期为 `user` / `system` 模板 id；客户端表单保存期校验 `trim()` 非空，服务端 `src/server/confige-schema.ts` 为裸 `z.string()`（不 trim、不拒空串），缺失或指向 `iterate` 时在读取期回退。服务端解析（`TemplateLibrary.resolve`）：显式 `templateId` 仅在 id 命中且 `mode` 一致时返回，否则返回 `undefined`（**不回落**，路由映射为 `E_BAD_REQUEST`「模板不存在或与模式不匹配」）；未提供 `templateId` 时才先取配置值 `defaultTemplateId`（须 mode 相同），否则回退到内置声明顺序中同 `mode` 的首个模板（`user` → `user-basic`、`system` → `system-basic`、`iterate` → `iterate-general`）；`/templates` 的 `name.zh` 排序只影响展示，不参与回退（与现行 resolve 一致）。客户端打开卡片选初值（`pickDefaultTemplate`）：配置值（非 iterate）→ `user-basic` → 首个 `user` 模式模板 → 首个非 `iterate` 模板。两条链路都**不告警** | `/templates` 返回后（客户端初值）/ 每次请求（服务端解析） | FR-06    |
| `templateDir`       | `string` | `"~/.dsh/prompt-optimizer/templates"` | 非空字符串路径（保存期由客户端 `trim()` 校验；目录不存在或无权限按空目录处理，不报错）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 每次列模板 / 重扫时                                       | FR-07    |
| `maxInputChars`     | `number` | `20000`                               | `1000–200000` 的整数                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 每次请求前                                                | NFR-03   |

**校验规则**：

- `maxInputChars` 越界或非整数由 schemastery 在保存时拒绝，并在设置页显示范围提示；客户端配置表单在保存前同样校验（`config-ops.ts`：空值提示必填，`maxInputChars` 须为 1000–200000 的整数），不合法时不调用 `form.mutate`。`defaultTemplateId` 与 `templateDir` 的非空校验由客户端表单执行，服务端 `src/server/confige-schema.ts` 为裸 `z.string()`。
- 配置共 3 项；旧配置中残留的 `countdownSeconds`、`stream`、`modelOverride` 被忽略且不报错，不做迁移（`test/config-schema.test.ts` 覆盖服务端 `Config` schema 声明与读取忽略）。
- 卡片内不提供任何配置修改入口（D-11）。

## 2. 客户端卡片状态模型（仅说明）

> **与实现对齐（2026-12-08）**：`CardPhase` 已移除 `EMPTY`、`CardState` 已移除常驻 `direction`、`ResultVersion` 新增 `edited`；本节与 `src/shared/card.ts` 一致。

```ts
// 仅用于说明，不用于实现
// 相位命名：规格用大写语义名，实现中 `CardPhase` 为对应小写字面量（`'ready'` …）。
// 空草稿由入口拦截、不打开卡片（FR-32），故无 `EMPTY` 相位。

type CardPhase =
  | 'READY'      // 等待开始（模板列表就绪后自动开始一次；停止或出错后保持就绪）
  | 'RUNNING'    // 请求进行中
  | 'STOPPING'   // 中止确认中
  | 'DONE'       // 完成
  | 'ERROR'      // 失败
  | 'CLOSED';    // 已关闭（不渲染，仅用于迁移与清理）

interface DraftSnapshot {
  text: string;      // 打开卡片时的草稿纯文本
  rev: number;       // 宿主 draftRev
}

type VersionKind = 'initial' | 'iterate';

interface OptimizeRequest {
  prompt: string;                          // 新建组=打开卡片时冻结的草稿原文（不 trim）；继续优化=选中版本当前文本（含编辑）
  mode: 'user' | 'system' | 'iterate';
  templateId?: string;                     // 可选；缺省时服务端按模式回退默认模板（见 04-api.md §4.1）
  direction?: string;                      // 仅 mode=iterate 携带且必填（trim 后 1–500 字符）；新建组不携带该键（FR-13）
  stream?: boolean;                        // 可选，缺省 true
}
// 实现中该类型即 `shared/api.ts` 的 `OptimizeRequestBody`；下文 ResultVersion.request / OptimizationGroup.request / PendingRun.request 均取此类型。

interface ResultVersion {
  id: string;
  version: number;                         // 组内 v1..vn，连续递增
  text: string;                            // 当前文本：完成后可被就地编辑覆盖
  edited: boolean;                         // 是否被就地编辑过（仅内存，ADR-010）
  kind: VersionKind;                       // initial=新建组首个版本；iterate=继续优化追加
  baseVersionId: string | null;            // initial 为 null；iterate 为上一版 id
  request: OptimizeRequest;                // 生成本版本时固化的请求（含 direction）
}

interface OptimizationGroup {
  id: string;
  createdAt: number;
  request: OptimizeRequest;                // v1 的请求，用于历史摘要
  versions: ResultVersion[];               // 线性版本链，至少 1 个
  selectedVersionId: string;
}

interface PendingRun {
  kind: 'new-group' | 'iterate';
  groupId?: string;                        // iterate 时为当前组 id；new-group 时缺省
  baseVersionId?: string;                  // iterate 时为基准版本 id；new-group 时缺省
  request: OptimizeRequest;                // 发起时固化，运行中不随 UI 改动
  startedAt: number;                       // 发起时刻（本地时间戳；卡片 8 秒提示定时器以其变化为触发依赖）
}

interface CardState {
  phase: CardPhase;
  snapshot: DraftSnapshot;     // 打开时的草稿快照，全部优化组共用
  templateId: string;          // 下一次「优化」的模板；DONE 态可改
  mode: OptimizeMode;          // 主下拉只会取 user/system；iterate 只在继续优化使用
  templates: TemplateSummary[];// 服务端返回的模板清单（含内置与用户模板）
  groups: OptimizationGroup[]; // 按创建顺序保存，含历史组；仅内存
  activeGroupId?: string;      // 当前组；DONE 或 iterate 运行中非空；READY/ERROR 与 new-group 运行中缺省
  streamBuffer: string;        // RUNNING/STOPPING 的当前半截文本
  pendingRun?: PendingRun;     // RUNNING/STOPPING 时有值
  errorCode?: ErrorCode;       // ERROR，或 DONE 的错误横幅
  requestId?: string;          // RUNNING/STOPPING 时有值
  replacedAt?: number;         // 替换成功的本地时间戳；新建组 / 继续优化发起时清除
  stopped?: boolean;           // 继续优化被停止（DONE 顶部「已停止」提示）；新建组停止不置位
}
```

**不变量**：

- `phase === 'DONE'` 时 `activeGroupId !== undefined`，对应组存在、`versions.length >= 1`，且 `selectedVersionId` 指向组内版本。
- `phase === 'RUNNING' || phase === 'STOPPING'` 时：`pendingRun.kind === 'iterate'` 则 `activeGroupId === pendingRun.groupId !== undefined`；`kind === 'new-group'` 则 `activeGroupId === undefined`（旧组在点击开始时已进入历史，历史组由 `id !== activeGroupId` 派生）。
- `phase === 'ERROR' || phase === 'READY'` 时 `activeGroupId === undefined`。
- `phase === 'ERROR'` 时 `activeGroupId === undefined` 且 `errorCode !== undefined`；`groups` 可为 0（首次失败）或 >0（新建组失败后旧组留在历史）。继续优化失败留在 `DONE`，`errorCode` 只用于横幅（FR-47）。
- `phase === 'RUNNING' || phase === 'STOPPING'` 时 `pendingRun !== undefined`；`requestId` 在收到 `start` 帧（`accepted` 事件）前为 `undefined`，收到后到请求收尾前有值；`streamBuffer` 可以为空。
- `READY` 时 `groups.length` 可为 0（首次打开/首次停止）或 >0（新建组停止后旧组留在历史），此时 `activeGroupId === undefined`、全部组为历史组。继续优化停止回到 `DONE`。
- `snapshot` 在整个卡片生命周期内不变；所有优化组共用同一份原文快照。
- `groups` 内 `id` 唯一，`versions` 内 `id` 唯一；每个组的 `version` 从 1 开始连续递增，`baseVersionId` 必须指向同组前序版本。
- `pendingRun.kind === 'new-group'` 时 `groupId` 与 `baseVersionId` 均为 `undefined`（未指定）；新组运行中旧当前组已进入历史，失败/停止都不回滚。
- `pendingRun.kind === 'iterate'` 时 `groupId === activeGroupId`，`baseVersionId === selectedVersionId`（发起时固化）。
- `errorCode` 在没有当前优化组时表示 `ERROR` 相位，已有当前组时表示 `DONE` 之上的错误横幅（FR-47）；本地预检拒绝（`reject`，无 `pendingRun`）同样按有无当前组落位。`ERROR` 态的「优化」按当时的 `templateId` / `mode` / 打开卡片时的快照原文重新拼装请求，不保留上一份请求体。
- `stopped` 仅在 `DONE` 态表示「已停止」提示（继续优化被停止，或空输出回退）；新建组停止/失败不置位，下一次 `start` / `iterate` / `restoreGroup` / `stopped` 会清除。
- `templateId` / `mode` 是**下一次新建组**的参数，不是当前组参数；当前组参数以 `group.request` 为准。
- 继续优化设置界面的迭代模板与方向输入是组件本地 UI 状态，不进入 `CardState`；提交时才生成 `PendingRun`。
- `ResultVersion.text` 是该版本当前文本，`DONE` 态下本次优化可被就地编辑覆盖并置 `edited=true`；历史组不可编辑。编辑不改 `version`、不改 `phase`、不触发请求（ADR-010、FR-48）。

## 3. 渲染视图模型（仅说明）

```ts
// 仅用于说明，不用于实现（概念视图；源码实际类型为 src/client/card/card-view.ts 的 CardViewModel）

interface CompareView {
  original: string;       // 原文全文，来自打开卡片时的草稿快照（只读、可折叠、默认折叠）
  result: string;         // 当前显示版本的当前文本（含就地编辑）
  version: number;        // 当前显示版本号 vN
  versionCount: number;   // 当前组版本总数（版本条始终显示，单版本也显示 v1）
  groupLabel: string;     // 「优化组 N」或历史组标识
  editable: boolean;      // 本次优化为 true；历史组为 false（只读）
}
```

上下对照两侧都按纯文本原样渲染：按 `\n` 分段，保留空白与换行，不做 trim、不做行级差异计算、不做增删高亮；不提供并排/单栏切换。上侧「原始」只读、提供折叠控件且默认折叠、高度随内容展开且不设内层滚动（滚动由主卡片主体单层承担）；下侧在本次优化中可就地编辑，历史组只读（FR-18、FR-48）。

## 4. SSE 帧格式

`POST /dsh-prompt-optimizer/optimize` 返回 `text/event-stream`。每帧形如：

```
event: <type>
data: <json>

```

帧的字段定义以 `04-api.md` §4.2 为唯一事实源，本节只描述客户端如何处理每一帧：

| 事件    | 客户端动作                                                                                                                                                                                                                                                                                                       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start` | 派发 `accepted{requestId}` 写入 `CardState.requestId`（此前为 `undefined`）；`templateId` / `mode` / `model` 是 start 帧回显，客户端不入 `CardState`；一致性与模板解析由服务端在请求阶段保证，`RUNNING` 保持                                                                                                     |
| `delta` | 追加 `text` 到缓冲区并渲染                                                                                                                                                                                                                                                                                       |
| `done`  | 以 `text` 定稿（覆盖累积缓冲）：`pendingRun.kind='new-group'` 时创建新组 `v1` 并设为当前；`kind='iterate'` 时在当前组追加 `vN+1` 并选中 → `DONE`；`done.text` 去除空白后为空时不落地新版本，按停止落点回退（见 `02-flows.md` E-23）                                                                              |
| `error` | 客户端只取 `code` 派发失败（`message` / `retryable` 不写入卡片状态）：`iterate` 丢弃半截版本、保留当前组与已有版本链、选中恢复为发起前基准版本 `baseVersionId`、进 `DONE` 并置 `errorCode` 显示错误横幅；`new-group` 丢弃本次半截、旧组留在历史、进 `ERROR`，不回滚旧组。最后丢弃 `streamBuffer` 与 `pendingRun` |

**帧约束**：

- `delta` 的 `text` 是增量，不是全量；客户端逐帧把 `text` 追加到 `streamBuffer`（卡片同一时刻只有一个在途请求，不按 `requestId` 做帧归属过滤）。
- `done.text` 是完整结果，客户端以它为准覆盖累积值，避免丢帧导致的不一致；版本链的 `ResultVersion.text` 只取 `done.text`，不取累积缓冲。
- 服务端每 15 秒发送一次 SSE 注释行 `: keep-alive`，防止中间层断连；客户端忽略注释行。
- `stream=false` 时改为一次性 `application/json`：成功为 `{ requestId, text, templateId, mode, durationMs, model, usage? }`，失败为 `{ code, message, requestId? }`；字段定义见 `04-api.md` §4.3。`retryable` 仅存在于 SSE error 帧（`SseError`），非流式失败体不含该字段。客户端若收到非 SSE 响应，会把 JSON 结果按「`start` → 全文 `delta`（仅当 `text` 非空）→ `done`」等价处理。
- 流在 `done` / `error` 帧之前结束、或 SSE 帧解析失败时，客户端按 `E_MODEL_FAILED` 处理；其他连接层异常（非 `ApiFailure`）在卡片内回落 `E_INTERNAL`（`retryable` 仅 `E_MODEL_FAILED` / `E_INTERNAL` 为 `true`）。

## 5. 错误码

> 镜像同步：本表为 `04-api.md` §6 错误码表的精简镜像（`scripts/check-spec-errors.mjs` 校验项数与 `E_*` 码名集合）。码名、HTTP 状态（含 401/403/503/同步抛错/非流式 499）与终态细节均以 `04-api.md` §6 为唯一权威正文。

| 错误码           | HTTP 状态 | 触发条件                                                                                                                                                                                                                                                          | 文案键                                                                           | 卡片状态                         | 可原样重发               |
| ---------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------- | ------------------------ |
| `E_AUTH`         | 403       | 宿主 WebServer 的 `auth: 'required'` 准入判定会话未授权                                                                                                                                                                                                           | `error.auth`                                                                     | `ERROR` / `DONE`                 | 否（刷新页面后重开卡片） |
| `E_BAD_REQUEST`  | 400       | 参数缺失或类型不符、`prompt` 空白、`mode` 非法、`iterate` 缺 `direction`、`direction` 超 500 字符、模板不存在或与 mode 不匹配、`Content-Type` 非 JSON、请求体超 256 KiB；路由方法不符时 HTTP 405                                                                  | `error.badRequest`                                                               | `ERROR` / `DONE`                 | 否                       |
| `E_TOO_LONG`     | 413       | 服务端 `prompt` 去首尾空白后按码点数超 `maxInputChars`（权威上限），客户端预检按未 `trim()` 快照原文计码点（保守拦截），或渲染后消息 UTF-8 体积超 128 KiB（见 `04-api.md` §6）                                                                                    | `error.tooLong`                                                                  | `ERROR` / `DONE`                 | 否（需缩短）             |
| `E_NO_MODEL`     | 409       | 无可用默认模型                                                                                                                                                                                                                                                    | `error.noModel`                                                                  | `ERROR` / `DONE`                 | 否（配置后重开卡片）     |
| `E_MODEL_FAILED` | 502       | 模型调用异常、上游 error/异常结束、流中断、SSE 帧解析失败、单帧 delta 输出超 64 KiB                                                                                                                                                                               | `error.modelFailed`                                                              | `ERROR` / `DONE`                 | 是                       |
| `E_ABORTED`      | 499       | 服务端/工具内部取消信号（如工具 `exec.signal` 已取消），或上游流以 `finish.reason.kind === 'aborted'` 结束（服务端向客户端下发 `error(E_ABORTED)` 终帧，见 `04-api.md` §6）；卡片请求的用户停止由客户端 abort 后走 `stopped` 收尾，服务端在客户端断开后不发送终帧 | —（无专属键；若异常落入错误块兜底 `error.internal`；工具错误信息「调用已取消」） | —（用户停止落 `READY` / `DONE`） | —（非错误）              |
| `E_INTERNAL`     | 500       | 插件内部未预期异常（兜底）                                                                                                                                                                                                                                        | `error.internal`                                                                 | `ERROR` / `DONE`                 | 是                       |

文案键的完整中英文见 `06-ui.md` §7；`{max}` 取配置 `maxInputChars`，由客户端插值。HTTP 状态与「可原样重发」语义以 `04-api.md` §6 为准；该列只描述服务端错误语义，不代表界面提供【重试】按钮（底部统一为【优化】）。表中 `ERROR` / `DONE` 表示：没有当前优化组时进入 `ERROR`，已有当前组时留在 `DONE` 并以横幅展示同一错误码（FR-47）。

共 7 个错误码 = 5 类常规错误 + `E_INTERNAL` 兜底（共 6 个专属文案键）+ `E_ABORTED` 内部取消信号（无专属键；若异常路径写入 `CardState.errorCode`，UI 兜底展示 `error.internal`）。

**文案约定**：

- 所有文案走 locale 文件，中英各一份（FR-25）。
- `E_ABORTED` 是内部信号（`ERROR_I18N_KEY` 无对应键）；正常用户停止在客户端走 `STOPPING → stopped`，不经过错误码，避免看到红色报错。若异常路径将 `E_ABORTED` 写入 `CardState.errorCode`，错误块按 `ERROR_I18N_KEY[code] ?? 'error.internal'` 兜底展示通用内部错误文案。

## 6. 持久化

> 本节与不可协商安全约束 `07-security-nfr.md` §6（不落盘承诺）严格对齐。

| 数据                    | 是否持久化 | 说明                                                                                               |
| ----------------------- | ---------- | -------------------------------------------------------------------------------------------------- |
| 卡片状态（`CardState`） | 否         | 仅存于客户端内存，刷新或关闭卡片即重置                                                             |
| 草稿快照                | 否         | 打开卡片时复制一份字符串，不写文件、不进 URL、不写日志（NFR-09）                                   |
| 优化组与版本链          | 否         | 全部组/版本仅在卡片生命周期内存；关闭卡片即丢弃；不设组数/版本数上限                               |
| 优化结果                | 否         | 以 `ResultVersion.text` 存活（含就地编辑结果与 `edited` 标记）；替换后进入宿主草稿，由宿主自行管理 |
| 用户模板                | 是         | 存于 `templateDir` 下的 `*.json`，由用户自行维护                                                   |
| 配置项                  | 是         | 由宿主配置系统持久化                                                                               |

## 7. 与服务端的数据契约

| 字段         | 来源                                                                                                                | 说明                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `prompt`     | 新建组：`snapshot.text`（打开卡片时冻结的草稿原文，不读实时草稿、不 trim）；继续优化：当前显示版本 `text`（含编辑） | 新建组使用打开卡片时的草稿原文；继续优化使用选中版本的当前文本                                                   |
| `mode`       | 新建组：`CardState.mode`；继续优化：`iterate`                                                                       | `user` / `system` / `iterate`                                                                                    |
| `templateId` | 新建组：`CardState.templateId`；继续优化：清单中解析出的迭代模板 id（本轮仅 `iterate-general`）                     | 必须存在于模板库且 mode 匹配（显式 id 不回落）；主下拉不含 `iterate`                                             |
| `direction`  | 仅继续优化：设置界面的方向输入 `trim()` 后文本                                                                      | 新建组**不携带该键**；`mode=iterate` 时必填（trim 后 1–500 字符，按码点计；超 500 由服务端返回 `E_BAD_REQUEST`） |
| `stream`     | 调用方可选；插件卡片恒填 `true`，工具固定 `false`                                                                   | 是否使用 SSE；服务端只读请求体，缺省 `true`                                                                      |

响应侧只使用 §4 的 SSE 帧与 §5 的错误码，不额外定义字段。

请求在 `pendingRun` 创建时固化；运行中用户修改主下拉模板、就地编辑当前版本或切换历史组，不会改变已发出的请求。优化组、版本号、`selectedVersionId`、`edited` 等均为客户端概念，不发送给服务端。

## 8. 与其他文档的关系

- 状态语义与迁移：`02-flows.md`
- 路由注册与工具契约：`04-api.md`
- 视觉呈现：`06-ui.md`
- 验收用例：`08-acceptance.md`
- 结果可编辑/历史只读的决策：`09-adr.md` ADR-010
