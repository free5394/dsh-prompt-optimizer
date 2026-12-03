# 03 数据结构与配置

> 状态：draft
> 最后更新：2026-12-04
> 上游依赖：`01-requirements.md`、`02-flows.md`

本文件定义插件的配置项、客户端卡片状态模型、SSE 帧格式与错误码。**所有 TypeScript 片段仅用于说明，不用于实现**（SDD 阶段不含可运行代码）。

## 1. 配置项（Config）

配置通过宿主 `schemastery` 的 `export const Config` 声明，由宿主设置页自动渲染。全部为全局配置，不区分会话。

| 键 | 类型 | 默认值 | 取值约束 | 生效时机 | 对应需求 |
|---|---|---|---|---|---|
| `defaultTemplateId` | `string` | `"system-basic"` | 必须是内置或用户模板 id；不存在时回退 `system-basic` 并告警一次 | 打开卡片时 | FR-06 |
| `templateDir` | `string` | `"~/.dsh/prompt-optimizer/templates"` | 合法路径；不存在时视为空目录，不报错 | 每次列模板 / 重扫时 | FR-07 |
| `maxInputChars` | `number` | `20000` | `1–200000` 的整数 | 每次请求前 | NFR-03 |
| `stream` | `boolean` | `true` | — | 每次请求时 | FR-14 |
| `modelOverride` | `string \| null` | `null` | 形如 `provider/model`；`null` 表示使用会话默认模型 | 每次请求时 | FR-22 |
| `countdownSeconds` | `number` | `5` | `0–60` 的整数；`0` = 立即开始 | 打开卡片时读取一次，不热更新 | FR-33 |
| `autoStart` | `boolean` | `true` | — | 打开卡片时读取一次，不热更新 | FR-34 |

**校验规则**：

- 数值越界由 schemastery 在保存时拒绝，并在设置页显示范围提示。
- `countdownSeconds` 与 `autoStart` 同时满足「打开即发起」的条件是：`autoStart === true && countdownSeconds === 0`。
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
  | 'ERROR';     // 失败

interface DraftSnapshot {
  text: string;      // 打开卡片时的草稿纯文本
  rev: number | null;// 宿主 draftRev；不可得时为 null
}

interface CardState {
  phase: CardPhase;
  templateId: string;          // 当前选中模板
  mode: 'user' | 'system';     // 由模板决定
  direction: string;           // 「优化方向」，空串表示未填
  snapshot: DraftSnapshot;     // 打开时的草稿快照，重新生成也复用它
  result: string | null;       // DONE 时才有值；其余状态为 null
  errorCode: string | null;    // ERROR 时才有值
  requestId: string | null;    // RUNNING/STOPPING 时有值
  countdownLeft: number;       // COUNTDOWN 时的剩余整秒
  replacedAt: number | null;   // 替换成功的本地时间戳，用于按钮 2 秒回显
}
```

**不变量**：

- `phase === 'DONE'` 时 `result !== null`；其余任何状态 `result === null`（`DONE` 之前不保留半成品，`02-flows.md` §4）。
- `phase === 'ERROR'` 时 `errorCode !== null`。
- `phase === 'COUNTDOWN'` 时 `countdownLeft >= 0`。
- `snapshot` 在整个卡片生命周期内不变（`重新生成` 也复用）。

## 3. 渲染视图模型（仅说明）

```ts
// 仅用于说明，不用于实现

interface DiffLine {
  kind: 'equal' | 'add' | 'remove';
  oldLineNo: number | null;
  newLineNo: number | null;
  text: string;
}

interface DiffView {
  lines: DiffLine[];
  added: number;    // 新增行数
  removed: number;  // 删除行数
}
```

diff 采用**行级**比较（按 `\n` 切分后做 LCS），不做字符级高亮；空白差异按行内原文保留，不做 trim 归一化。

## 4. SSE 帧格式

`POST /dsh-prompt-optimizer/optimize` 返回 `text/event-stream`。每帧形如：

```
event: <type>
data: <json>

```

| 事件 | 触发时机 | 数据字段 | 卡片动作 |
|---|---|---|---|
| `start` | 服务端已接受请求、开始调用模型前 | `{ requestId: string, templateId: string, mode: 'user'\|'system' }` | 记录 `requestId`，`RUNNING` 保持 |
| `delta` | 每收到一段模型增量 | `{ requestId: string, text: string }` | 追加到缓冲区并渲染 |
| `done` | 模型正常结束 | `{ requestId: string, text: string, usage?: { inputTokens: number, outputTokens: number } }` | 以 `text` 定稿 → `DONE` |
| `error` | 任一环节失败 | `{ requestId?: string, code: string, message: string }` | → `ERROR` |

**帧约束**：

- `delta` 的 `text` 是增量，不是全量；客户端按 `requestId` 累积。
- `done.text` 是完整结果，客户端以它为准覆盖累积值，避免丢帧导致的不一致。
- 服务端每 15 秒发送一次 SSE 注释行 `: keep-alive`，防止中间层断连；客户端忽略注释行。
- `stream=false` 时改为一次性 `application/json`：`{ requestId, text, usage? }` 或 `{ code, message }`。

## 5. 错误码

| 错误码 | HTTP 状态 | 触发条件 | 用户可见文案（中文） | 卡片状态 | 是否可重试 |
|---|---|---|---|---|---|
| `E_AUTH` | 403 | `requestRejection(req)` 判定未授权 | 会话鉴权失败，请刷新页面后重试 | `ERROR` | 是（刷新后） |
| `E_BAD_REQUEST` | 400 | 参数缺失、`mode` 非法、模板不存在 | 请求参数有误：{detail} | `ERROR` | 否 |
| `E_TOO_LONG` | 413 | `prompt.length > maxInputChars` | 内容超出 {maxInputChars} 字符上限 | `ERROR` | 否（需缩短） |
| `E_NO_MODEL` | 409 | 无可用默认模型或 `modelOverride` 不可用 | 未配置可用模型，请前往模型设置 | `ERROR` | 是（配置后） |
| `E_MODEL_FAILED` | 502 | 模型调用异常、流中断、上游超时 | 模型调用失败：{detail} | `ERROR` | 是 |
| `E_ABORTED` | 499 | 客户端主动 `abort()` | （不展示，静默丢弃） | `READY` | — |

**文案约定**：

- `{detail}` 取自服务端 `message`，客户端只做插值，不再二次包装。
- 所有文案走 locale 文件，中英各一份（FR-25）。
- `E_ABORTED` 是内部信号，不作为错误展示，避免用户主动停止后看到红色报错。

## 6. 持久化

| 数据 | 是否持久化 | 说明 |
|---|---|---|
| 卡片状态（`CardState`） | 否 | 仅存于客户端内存，刷新或关闭卡片即重置 |
| 草稿快照 | 否 | 打开卡片时复制一份字符串，不写文件、不进 URL、不写日志（NFR-09） |
| 优化结果 | 否 | 仅在 `DONE` 态存活；替换后进入宿主草稿，由宿主自行管理 |
| 用户模板 | 是 | 存于 `templateDir` 下的 `*.json`，由用户自行维护 |
| 配置项 | 是 | 由宿主配置系统持久化 |

## 7. 与服务端的数据契约

| 字段 | 来源 | 说明 |
|---|---|---|
| `prompt` | 卡片 `snapshot.text` | 打开卡片时读取的草稿原文；重新生成也用它 |
| `mode` | 当前模板的 `mode` | `user` / `system` |
| `templateId` | 卡片 `templateId` | 必须存在于模板库 |
| `direction` | 卡片 `direction` | 可空 |
| `modelOverride` | 配置项 | 可空，空则用会话默认模型 |

响应侧只使用 §4 的 SSE 帧与 §5 的错误码，不额外定义字段。

## 8. 与其他文档的关系

- 状态语义与迁移：`02-flows.md`
- 路由注册与工具契约：`04-api.md`
- 视觉呈现：`06-ui.md`
- 验收用例：`08-acceptance.md`
