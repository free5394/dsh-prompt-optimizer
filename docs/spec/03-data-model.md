# 03 数据结构与配置

> 状态：draft
> 最后更新：2026-12-04
> 上游依赖：`01-requirements.md`、`02-flows.md`

本文件定义插件的配置项、客户端卡片状态模型、SSE 帧格式与错误码。**所有 TypeScript 片段仅用于说明，不用于实现**（SDD 阶段不含可运行代码）。

## 1. 配置项（Config）

配置通过宿主 `schemastery` 的 `export const Config` 声明；每个字段必须带 `.volatile()` 才会进入宿主 `settings` 服务的可变表单，设置页由插件通过客户端 `plugins.bundle.config` 槽位注册的配置组件渲染（DSH 0.2.2-rc.5 实测契约，见 `docs/spikes/host-contract-probes.md`）。全部为全局配置，不区分会话。

| 键                  | 类型             | 默认值                                | 取值约束                                                                                    | 生效时机                     | 对应需求 |
| ------------------- | ---------------- | ------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------- | -------- |
| `defaultTemplateId` | `string`         | `"user-basic"`                        | 必须是 `user` / `system` 模板 id；不存在或指向 `iterate` 模板时回退 `user-basic` 并告警一次 | 打开卡片时                   | FR-06    |
| `templateDir`       | `string`         | `"~/.dsh/prompt-optimizer/templates"` | 合法路径；不存在时视为空目录，不报错                                                        | 每次列模板 / 重扫时          | FR-07    |
| `maxInputChars`     | `number`         | `20000`                               | `1000–200000` 的整数                                                                        | 每次请求前                   | NFR-03   |
| `stream`            | `boolean`        | `true`                                | —                                                                                           | 每次请求时                   | FR-14    |
| `modelOverride`     | `string \| null` | `null`                                | 形如 `provider/model`；`null` 表示使用会话默认模型                                          | 每次请求时                   | FR-22    |
| `countdownSeconds`  | `number`         | `5`                                   | `0–60` 的整数；`0` = 立即开始                                                               | 打开卡片时读取一次，不热更新 | FR-33    |
| `autoStart`         | `boolean`        | `true`                                | —                                                                                           | 打开卡片时读取一次，不热更新 | FR-34    |

**校验规则**：

- 数值越界由 schemastery 在保存时拒绝，并在设置页显示范围提示。
- `countdownSeconds` 与 `autoStart` 同时满足「打开即发起」的条件是：`autoStart === true && countdownSeconds === 0`。
- 倒计时与 `autoStart` 只在打开卡片时决定首次请求；`DONE` 态点「开始优化」新建组时**不再倒计时**，直接发起。
- 卡片内不提供任何配置修改入口（D-11）。

## 2. 客户端卡片状态模型（仅说明）

```ts
// 仅用于说明，不用于实现

type CardPhase =
  | 'EMPTY'      // 草稿为空
  | 'READY'      // 等待手动开始
  | 'COUNTDOWN'  // 倒计时中
  | 'RUNNING'    // 请求进行中
  | 'STOPPING'   // 中止确认中
  | 'DONE'       // 完成
  | 'ERROR'      // 失败
  | 'CLOSED';    // 已关闭（不渲染，仅用于迁移与清理）

interface DraftSnapshot {
  text: string;      // 打开卡片时的草稿纯文本
  rev: number | null;// 宿主 draftRev；不可得时为 null
}

type VersionKind = 'initial' | 'iterate';

interface OptimizeRequest {
  prompt: string;                          // 新建组=快照；继续优化=选中版本全文
  mode: 'user' | 'system' | 'iterate';
  templateId: string;
  direction?: string;                      // 新建组可空；继续优化必填
  stream: boolean;
}

interface ResultVersion {
  id: string;
  version: number;                         // 组内 v1..vn，连续递增
  text: string;
  kind: VersionKind;                       // initial=新建组首个版本；iterate=继续优化追加
  baseVersionId: string | null;            // initial 为 null；iterate 为上一版 id
  direction?: string;                      // iterate 必填
  request: OptimizeRequest;                // 生成本版本时固化的请求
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
  groupId: string | null;                  // iterate 时为当前组 id；new-group 为 null
  baseVersionId: string | null;            // iterate 时为基准版本 id；new-group 为 null
  rollbackGroupId: string | null;          // new-group 且运行前已有当前组时，指向该组
  rollbackVersionId: string | null;        // 该组运行前的选中版本
  request: OptimizeRequest;                // 发起时固化，运行中不随 UI 改动
}

interface CardState {
  phase: CardPhase;
  templateId: string;          // 下一次「开始优化」的模板；DONE 态可改
  mode: 'user' | 'system';     // 主下拉只有 user/system；iterate 只在继续优化使用
  direction: string;           // 下一次「开始优化」的方向；空串表示未填
  snapshot: DraftSnapshot;     // 打开时的草稿快照，全部优化组共用
  groups: OptimizationGroup[]; // 按创建顺序保存，含历史组；仅内存
  activeGroupId: string | null;// 当前组；DONE 或 iterate 运行中非空；new-group 运行中为 null
  historyCollapsed: boolean;   // 历史区默认 true
  streamBuffer: string;        // RUNNING/STOPPING 的当前半截文本
  pendingRun: PendingRun | null; // RUNNING/STOPPING 时有值
  errorCode: string | null;    // ERROR，或 DONE 的错误横幅
  requestId: string | null;    // RUNNING/STOPPING 时有值
  countdownLeft: number;       // COUNTDOWN 时的剩余整秒
  replacedAt: number | null;   // 替换成功的本地时间戳；切换版本/恢复组时清除
}
```

**不变量**：

- `phase === 'DONE'` 时 `activeGroupId !== null`，对应组存在、`versions.length >= 1`，且 `selectedVersionId` 指向组内版本。
- `phase === 'RUNNING' || phase === 'STOPPING'` 时：`pendingRun.kind === 'iterate'` 则 `activeGroupId === pendingRun.groupId !== null`；`kind === 'new-group'` 则 `activeGroupId === null`（旧组已进入历史，由 `pendingRun.rollbackGroupId` 指向）。
- `phase === 'ERROR' || phase === 'READY' || phase === 'COUNTDOWN' || phase === 'EMPTY'` 时 `activeGroupId === null`。
- `phase === 'ERROR'` 时 `groups.length === 0` 且 `errorCode !== null`；有完整组时的失败留在 `DONE`，`errorCode` 只用于横幅（FR-47）。
- `phase === 'RUNNING' || phase === 'STOPPING'` 时 `pendingRun !== null` 且 `requestId !== null`；`streamBuffer` 可以为空。
- `phase === 'READY' || phase === 'COUNTDOWN' || phase === 'EMPTY'` 时 `groups.length === 0`；`READY` / `COUNTDOWN` 只出现在首次开始或首次失败/停止后；已有完整组时停止/失败回到 `DONE`。
- `phase === 'COUNTDOWN'` 时 `countdownLeft >= 0`。
- `snapshot` 在整个卡片生命周期内不变；所有优化组共用同一份原文快照。
- `groups` 内 `id` 唯一，`versions` 内 `id` 唯一；每个组的 `version` 从 1 开始连续递增，`baseVersionId` 必须指向同组前序版本。
- `pendingRun.kind === 'new-group'` 时 `groupId === null`、`baseVersionId === null`；运行前有当前组则 `rollbackGroupId` / `rollbackVersionId` 均非空且指向该组及其选中版本，无当前组则二者均为 `null`。
- `pendingRun.kind === 'iterate'` 时 `groupId === activeGroupId`，`baseVersionId === selectedVersionId`（发起时固化），`rollbackGroupId` / `rollbackVersionId` 均为 `null`。
- `templateId` / `mode` / `direction` 是**下一次新建组**的参数，不是当前组参数；当前组参数以 `group.request` 为准。
- 继续优化模态框的输入状态是组件本地 UI 状态，不进入 `CardState`；确认时才生成 `PendingRun`。

## 3. 渲染视图模型（仅说明）

```ts
// 仅用于说明，不用于实现

interface CompareView {
  original: string;       // 原文全文，来自打开卡片时的草稿快照
  result: string;         // 当前选中版本全文
  version: number;        // 当前选中版本号 vN
  versionCount: number;   // 当前组版本总数
  groupLabel: string;     // 「优化组 N」或历史组标识
}
```

上下对照两侧都按纯文本原样渲染：按 `\n` 分段，保留空白与换行，不做 trim、不做行级差异计算、不做增删高亮；不提供并排/单栏切换。

## 4. SSE 帧格式

`POST /dsh-prompt-optimizer/optimize` 返回 `text/event-stream`。每帧形如：

```
event: <type>
data: <json>

```

帧的字段定义以 `04-api.md` §4.2 为唯一事实源，本节只描述客户端如何处理每一帧：

| 事件    | 客户端动作                                                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start` | 记录 `requestId`、`templateId`、`mode`、`model`，`RUNNING` 保持                                                                                                                                           |
| `delta` | 追加 `text` 到缓冲区并渲染                                                                                                                                                                                |
| `done`  | 以 `text` 定稿（覆盖累积缓冲）：`pendingRun.kind='new-group'` 时创建新组 `v1` 并设为当前；`kind='iterate'` 时在当前组追加 `vN+1` 并选中 → `DONE`                                                          |
| `error` | 记录 `code` / `message` / `retryable`：有 `rollbackGroupId` 则恢复该组及其选中版本；`iterate` 保留当前组与版本；二者均进 `DONE` + 错误横幅；无任何完整组→`ERROR`；最后丢弃 `streamBuffer` 与 `pendingRun` |

**帧约束**：

- `delta` 的 `text` 是增量，不是全量；客户端按 `requestId` 累积。
- `done.text` 是完整结果，客户端以它为准覆盖累积值，避免丢帧导致的不一致；版本链的 `ResultVersion.text` 只取 `done.text`，不取累积缓冲。
- 服务端每 15 秒发送一次 SSE 注释行 `: keep-alive`，防止中间层断连；客户端忽略注释行。
- `stream=false` 时改为一次性 `application/json`：成功为 `{ requestId, text, templateId, mode, durationMs, model, usage? }`，失败为 `{ code, message, retryable }`；字段定义见 `04-api.md` §4.3。

## 5. 错误码

| 错误码           | HTTP 状态 | 触发条件                                | 文案键              | 卡片状态         | 是否可重试               |
| ---------------- | --------- | --------------------------------------- | ------------------- | ---------------- | ------------------------ |
| `E_AUTH`         | 403       | `requestRejection(req)` 判定未授权      | `error.auth`        | `ERROR` / `DONE` | 否（刷新页面后重开卡片） |
| `E_BAD_REQUEST`  | 400       | 参数缺失、`mode` 非法、模板不存在       | `error.badRequest`  | `ERROR` / `DONE` | 否                       |
| `E_TOO_LONG`     | 413       | `prompt.length > maxInputChars`         | `error.tooLong`     | `ERROR` / `DONE` | 否（需缩短）             |
| `E_NO_MODEL`     | 409       | 无可用默认模型或 `modelOverride` 不可用 | `error.noModel`     | `ERROR` / `DONE` | 否（配置后重开卡片）     |
| `E_MODEL_FAILED` | 502       | 模型调用异常、流中断、上游超时          | `error.modelFailed` | `ERROR` / `DONE` | 是                       |
| `E_ABORTED`      | 499       | 客户端主动 `abort()`                    | —（不展示）         | `READY` / `DONE` | —（非错误）              |
| `E_INTERNAL`     | 500       | 插件内部未预期异常（兜底）              | `error.internal`    | `ERROR` / `DONE` | 是                       |

文案键的完整中英文见 `06-ui.md` §7；`{max}` 取配置 `maxInputChars`，由客户端插值。HTTP 状态与可重试语义以 `04-api.md` §6 为准。表中 `ERROR` / `DONE` 表示：无完整优化组时进入 `ERROR`，已有完整组时留在 `DONE` 并以横幅展示同一错误码（FR-47）。

**文案约定**：

- 所有文案走 locale 文件，中英各一份（FR-25）。
- `E_ABORTED` 是内部信号，不作为错误展示，避免用户主动停止后看到红色报错。

## 6. 持久化

| 数据                    | 是否持久化 | 说明                                                                 |
| ----------------------- | ---------- | -------------------------------------------------------------------- |
| 卡片状态（`CardState`） | 否         | 仅存于客户端内存，刷新或关闭卡片即重置                               |
| 草稿快照                | 否         | 打开卡片时复制一份字符串，不写文件、不进 URL、不写日志（NFR-09）     |
| 优化组与版本链          | 否         | 全部组/版本仅在卡片生命周期内存；关闭卡片即丢弃；不设组数/版本数上限 |
| 优化结果                | 否         | 以 `ResultVersion.text` 存活；替换后进入宿主草稿，由宿主自行管理     |
| 用户模板                | 是         | 存于 `templateDir` 下的 `*.json`，由用户自行维护                     |
| 配置项                  | 是         | 由宿主配置系统持久化                                                 |

## 7. 与服务端的数据契约

| 字段            | 来源                                                                                              | 说明                                                     |
| --------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `prompt`        | 新建组：`snapshot.text`；继续优化：当前选中版本 `text`                                            | 新建组使用打开卡片时的草稿原文；继续优化使用选中版本全文 |
| `mode`          | 新建组：`CardState.mode`；继续优化：`iterate`                                                     | `user` / `system` / `iterate`                            |
| `templateId`    | 新建组：`CardState.templateId`；继续优化：模态框选中的 `iterate` 模板（唯一时 `iterate-general`） | 必须存在于模板库；主下拉不含 `iterate`                   |
| `direction`     | 新建组：`CardState.direction`；继续优化：模态框方向                                               | 新建组可空；`mode=iterate` 时必填（1–500 字符）          |
| `modelOverride` | 配置项                                                                                            | 可空，空则用会话默认模型                                 |
| `stream`        | 配置项                                                                                            | 是否使用 SSE                                             |

响应侧只使用 §4 的 SSE 帧与 §5 的错误码，不额外定义字段。

请求在 `pendingRun` 创建时固化；运行中用户修改主下拉模板、方向或切换历史组，不会改变已发出的请求。优化组、版本号、`selectedVersionId` 等均为客户端概念，不发送给服务端。

## 8. 与其他文档的关系

- 状态语义与迁移：`02-flows.md`
- 路由注册与工具契约：`04-api.md`
- 视觉呈现：`06-ui.md`
- 验收用例：`08-acceptance.md`
