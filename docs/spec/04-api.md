# 04 接口契约

> 状态：reference（实现参考；随源码同步）
> 最后更新：2026-12-25
> 上游依赖：`02-flows.md`、`03-data-model.md`
> 层级说明：§1–§11 为实现参考，与源码不一致时同 PR 判断并回写对齐；§12 为文档导航；§13 为变更记录。

本文件定义插件对 Client 暴露的 HTTP 接口、对模型暴露的工具契约、宿主配置结构，以及与宿主版本绑定的包清单契约。字段名、错误码以本文件为准；`03-data-model.md` 只定义数据结构，不重复路由语义。

## 1. 通用约定

| 项       | 约定                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 路由前缀 | `/dsh-prompt-optimizer`，客户端使用相对路径拼接，不写死 host 与端口                                                                                                                                                                                                                                                                                                                                |
| 传输     | HTTP/1.1，请求与响应均为 UTF-8                                                                                                                                                                                                                                                                                                                                                                     |
| 请求体   | `Content-Type: application/json`（匹配 `JSON_CONTENT_TYPE`，如 `application/json-patch+json` 等非标准子类型不通过）；整体 ≤ 256 KiB（防止超大 prompt 一次性读入内存）                                                                                                                                                                                                                              |
| 响应缓存 | 业务响应（`/templates`、`/reload`、`/optimize`）与探针 `/probe` 均带 `Cache-Control: no-store`；探针 `/probe/stream` 为 `no-cache, no-transform`                                                                                                                                                                                                                                                   |
| 鉴权     | 5 条路由均以 `auth: 'required'` 注册，由宿主 WebServer 在进入 handler 前完成准入（无会话 401、无权限 403、宿主鉴权能力不可用 503），这些拒绝响应不经过插件统一错误体（§6「码表之外的状态」）；插件 handler 不再自检，3 条业务路由在方法不符时返回统一错误体 `405`，2 条探针路由的 405 为 `{ rejected: 405, reason }` 自定义体                                                                      |
| 跨源     | 不实现 CORS 响应头；仅接受同源请求                                                                                                                                                                                                                                                                                                                                                                 |
| Cookie   | 依赖宿主 `HttpOnly` 会话 cookie（`dsh-auth-<hash>`，`Path=/`、`SameSite=Strict`），同源 `fetch` 自动携带，插件不读取也不写入 cookie                                                                                                                                                                                                                                                                |
| 方法限制 | 仅允许表中列出的方法；其余方法返回 `405`，不做隐式兜底                                                                                                                                                                                                                                                                                                                                             |
| 字符口径 | 服务端与可用性校验的「字符数」均按 Unicode 码点（`[...text].length`）计算；例外：继续优化方向输入框的浏览器 `maxLength=500` 按 UTF-16 码元硬截断（见 `06-ui.md` §14）                                                                                                                                                                                                                              |
| 语言协商 | 客户端在 `GET /templates` 与 `POST /optimize` 上携带 `Accept-Language`（如 `zh-CN`、`en`）；仅服务端 `POST /optimize` 读取该头选择**模板正文**的语言（`pickLanguage`：`zh` 开头取中文，其余与缺失一律回退 `en`），`GET /templates` 忽略该头（不返回正文）。`name` / `description` 在 `GET /templates` 始终双语返回，由客户端按界面语言选取。该头不影响错误文案——错误文案由客户端按 `code` 本地渲染 |

**为什么不用 Typert Remote**：第三方插件无法生成 `./typert` 与 `./remote` 产物，自建 HTTP 路由 + 同源 cookie 是当前版本唯一稳定通道（`09-adr.md` ADR-003）。

## 2. 路由总表

| 方法   | 路径                                 | 用途                                | 成功响应                                                                   |
| ------ | ------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------- |
| `GET`  | `/dsh-prompt-optimizer/templates`    | 获取内置 + 用户模板清单（扁平列表） | `200 application/json`                                                     |
| `POST` | `/dsh-prompt-optimizer/optimize`     | 执行一次优化                        | `200 text/event-stream`（默认）或 `200 application/json`（`stream=false`） |
| `POST` | `/dsh-prompt-optimizer/reload`       | 强制重扫用户模板目录，幂等          | `200 application/json`                                                     |
| `GET`  | `/dsh-prompt-optimizer/probe`        | 探针：返回宿主能力与模型可用性快照  | `200 application/json`                                                     |
| `GET`  | `/dsh-prompt-optimizer/probe/stream` | 探针：返回一次 SSE 流骨架           | `200 text/event-stream`                                                    |

`/probe` 与 `/probe/stream` 仅供 `scripts/ui-*-probe.mjs` 验证前端行为使用，不属于对外契约，可随探针脚本演进而调整。

路由通过 `ctx.webServer.register({ kind: 'exact', path, auth: 'required', handler })` 注册；`handler(req, res)` 签名遵循宿主 `IncomingMessage` / `ServerResponse`。

## 3. GET /templates

### 3.1 请求

无参数、无请求体。

### 3.2 响应 `200`

```jsonc
// 示例，非穷举（仅列 user-basic；其余内置模板省略）
{
  "version": "0.1.0",
  "templates": [
    {
      "id": "user-basic",
      "name": { "zh": "基础优化", "en": "Basic optimization" },
      "description": {
        "zh": "在保留原意的前提下让表达更清晰、具体、可执行。",
        "en": "Make a prompt clearer and more actionable without changing intent."
      },
      "mode": "user",
      "builtin": true,
      "version": "1.0.0",
      "variables": ["originalPrompt", "direction"]
    }
  ],
  "errors": [
    { "file": "my-template.json", "message": "name 必须是 { zh, en } 对象" }
  ],
  "templateDirExists": true
}
```

| 字段                      | 类型                              | 说明                                                                                               |
| ------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `version`                 | `string`                          | 插件版本，来自 `package.json`                                                                      |
| `templates[]`             | `TemplateSummary[]`               | 内置在前、用户在后；各自按 `name.zh`（`zh-Hans-CN` 排序）升序，同名按 `id` 升序                    |
| `templates[].id`          | `string`                          | `^[a-z0-9][a-z0-9-]{1,63}$`，全局唯一                                                              |
| `templates[].name`        | `{zh,en}`                         | 非空，各 ≤ 64 字符                                                                                 |
| `templates[].description` | `{zh,en}`                         | 非空，各 ≤ 200 字符                                                                                |
| `templates[].mode`        | `'user' \| 'system' \| 'iterate'` | 决定分组                                                                                           |
| `templates[].builtin`     | `boolean`                         | `true` = 内置，`false` = 用户模板                                                                  |
| `templates[].version`     | `string`                          | 模板自声明版本字符串（内置固定 `1.0.0`，用户缺省 `1.0.0`；当前仅校验非空，不强制 semver）          |
| `templates[].variables`   | `string[]`                        | 模板正文中出现的占位符名，按先中文（`zh`）后英文（`en`）的并集首次出现顺序去重                     |
| `errors[]`                | `{file,message}[]`                | 本次扫描中被跳过或忽略的用户模板条目（解析失败、用户间 id 冲突等）；无错误时为空数组               |
| `templateDirExists`       | `boolean`                         | 用户模板目录是否存在；仅作为响应字段返回，当前客户端不消费、不据此显示提示（目录缺失按空目录处理） |

**不返回模板正文**：正文只留在服务端，避免把提示词工程资产整体暴露给页面脚本，也减少响应体积。

### 3.3 失败

| 场景       | HTTP     | 响应体                                                          |
| ---------- | -------- | --------------------------------------------------------------- |
| 方法不符   | `405`    | 统一错误体 `E_BAD_REQUEST`，并附 `Allow: GET`                   |
| 鉴权失败   | 宿主决定 | 宿主原生响应                                                    |
| 未预期异常 | 宿主决定 | 异常冒泡宿主（`templatesHandler` 不捕获异常，不返回统一错误体） |

## 4. POST /optimize

### 4.1 请求体

```jsonc
// 示例，非穷举（继续优化请求体；新建优化组示例：{ "prompt": "帮我写周报", "mode": "user", "templateId": "user-basic", "stream": true }，不携带 direction）
{
  "prompt": "帮我写一个周报",
  "mode": "iterate",
  "templateId": "iterate-general",
  "direction": "更正式一些",
  "stream": true
}
```

| 字段         | 类型                              | 必填                     | 约束                                                | 说明                                                                                                                                                                                                                                                      |
| ------------ | --------------------------------- | ------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompt`     | `string`                          | 是                       | `trim()` 后长度 1–`maxInputChars`（服务端权威上限） | 待优化原文，发送值保持原文（不 `trim()`）；计长与客户端预检口径见 `01-requirements.md` NFR-03；新建组时为打开卡片时的草稿快照全文；继续优化时为当前显示版本的当前文本（含就地编辑）；服务端不区分来源，也不接收版本 id                                    |
| `mode`       | `'user' \| 'system' \| 'iterate'` | 是                       | 枚举                                                | `iterate` 由「继续优化」使用（用户自定义 `mode=iterate` 模板延期不做、界面不展示，服务端不拦截）；与 `templateId` 所属 `mode` 不一致时返回 `E_BAD_REQUEST`                                                                                                |
| `templateId` | `string`                          | 否                       | 已存在的模板 id                                     | 显式提供时其 `mode` 必须与请求一致，否则 `E_BAD_REQUEST`（不回落）；缺省时的解析与回退规则见 `03-data-model.md` §1 `defaultTemplateId`（唯一权威正文）                                                                                                    |
| `direction`  | `string`                          | 仅 `mode=iterate` 时必填 | `trim()` 后 ≤ 500 字符（码点）                      | 优化方向，只来自继续优化设置界面；新建组不发送该字段；`mode=iterate` 时 `trim()` 后为空返回 `E_BAD_REQUEST`；非 `iterate` 时可为空或仅空白，`trim()` 后的值作为 `direction` 变量参与模板渲染；长度限额与校验见 `01-requirements.md` FR-43（唯一权威正文） |
| `stream`     | `boolean`                         | 否                       | 默认 `true`                                         | `false` 时返回一次性 JSON，用于客户端降级                                                                                                                                                                                                                 |

**客户端版本概念不进入请求**：优化组、版本号、`baseVersionId`、历史组都只存在于客户端 `CardState`。服务端每次只看到 `prompt` / `mode` / `templateId` / `direction` / `stream`；**请求体中的未知多余字段会被服务端静默忽略**（不报 `400`、`src/server/optimize.ts` `checkOptimizeBody`）。继续优化时由客户端把当前显示版本的当前文本（含就地编辑）放入 `prompt`，固定 `mode=iterate`，`templateId` 取「通用迭代模板」（`iterate-general`，本轮唯一迭代模板）。**新建优化组不发送 `direction`**（卡片已无常驻方向输入，FR-13）；`direction` 只由继续优化设置界面的方向输入产生。

### 4.2 流式响应（默认）

响应头：

```
HTTP/1.1 200 OK
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-store
Connection: keep-alive
X-Accel-Buffering: no
```

**帧格式**：每条消息为 `event: <name>` + `data: <json>` + 空行；`data` 为单行 JSON（不换行、不缩进）。**仅 `delta` 帧做大小校验**：整帧（`event:` 行 + `data:` 行 + 尾空行）按 UTF-8 字节计 ≤ 65536 字节（64 KiB），超限不截断：终止流并下发 `error`（`E_MODEL_FAILED`，`retryable=true`，文案「单帧输出超过 65536 字节上限」），已收内容按失败处理丢弃（`07-security-nfr.md` §3）。`start`、`error`、`done` 三类帧当前**不做**同样的整帧大小校验（`done.text` 携带完整结果，整帧可超过 64 KiB）。

| 事件    | 触发时机                     | `data` 结构                                                                |
| ------- | ---------------------------- | -------------------------------------------------------------------------- |
| `start` | 请求被接受、模型调用即将开始 | `{ requestId, templateId, mode, model: { provider, model } }`              |
| `delta` | 每收到一段增量文本           | `{ requestId, text }`（`text` 非空）                                       |
| `done`  | 生成完整结束                 | `{ requestId, text, durationMs, usage?: { inputTokens?, outputTokens? } }` |
| `error` | 任何失败                     | `{ requestId, code, message, retryable }`                                  |

**约束**：

1. `requestId` 在 `start` 中给出，同一流内所有帧一致；服务端生成，格式 `req_<26 位 base32>`。
2. `done.text` 是**完整结果**，不是增量；客户端用它覆盖累积缓冲，避免丢帧导致内容缺失。客户端据 `pendingRun` 决定它成为新优化组的 v1，还是当前组的 vN+1；服务端不感知版本号。
3. `delta` 允许合并发送（同一 tick 内多段文本可合并为一帧），不保证与模型 token 一一对应。
4. 固定每 15 秒发送一次注释帧 `: keep-alive\n\n`（不判断期间是否有数据），防止中间代理断流。
5. `done` 与 `error` 互斥且只出现一次；出现后服务端关闭流。
6. 客户端 `AbortController.abort()` 触发 `res.on('close')`（监听响应而非请求：Node 在请求体读完时就触发 `req` 的 `close`，用它判断断开会把每个请求刚发出就中止），服务端同步 `abort()` 上游 `ctx.llm.stream` 的 `signal`，直接结束响应，不补发 `done`，也不发 `error`。
7. 流式 SSE 下客户端断开后服务端不得继续累积文本；非流式 `collectCompletion` 当前未传 `signal`，断开后仍累积至上游结束（返回前检查 `aborted` 后丢弃）。已产生的 token 计费由宿主模型层决定，插件不做补偿。

### 4.3 一次性响应（`stream=false`）

```jsonc
{
  "requestId": "req_...",
  "templateId": "user-basic",
  "mode": "user",
  "text": "……优化后的完整提示词……",
  "durationMs": 3210,
  "model": { "provider": "deepseek", "model": "deepseek-chat" },
  "usage": { "inputTokens": 812, "outputTokens": 456 }
}
```

`usage` 为可选字段，仅在宿主模型层回报用量时由服务端运行时返回（`src/server/routes.ts`），与 `done` 帧的 `usage` 同源（§4.2），并已在 `OptimizeResultBody`（`src/shared/api.ts`）中声明（当前客户端消费时暂不透传 `usage`）。失败时返回对应 HTTP 状态码与统一错误体（§6），不返回 JSON 成功体。

### 4.4 服务端处理顺序

1. 宿主 WebServer 已按 `auth: 'required'` 完成准入（进入 handler 前）；插件侧从校验 `Content-Type` 开始。
2. 校验 `Content-Type: application/json`（可带 `; charset=...` 参数）；不匹配 → `E_BAD_REQUEST`（CSRF 约束之一，先于读体；`POST /optimize` 与 `POST /reload` 均有此校验，`GET /templates` 无请求体不校验）。
3. 读取并解析 JSON（I/O 读取错误按 `E_BAD_REQUEST` 拒绝）；请求体超过 256 KiB → `E_BAD_REQUEST`；非法 JSON → `E_BAD_REQUEST`。
4. 校验字段类型、枚举、长度；`prompt` 按 `trim()` 后的**码点数**超过 `maxInputChars` → `E_TOO_LONG`（服务端权威上限；客户端预检按未 `trim()` 快照原文保守拦截）；`direction` 按 `trim()` 后的**码点数**超过 500 → `E_BAD_REQUEST`。
5. 解析模板并渲染消息（内置 → 用户目录）：显式 `templateId` 找不到或 `mode` 不匹配 → `E_BAD_REQUEST`；未提供 `templateId` 时默认模板不匹配 → 按 §4.1 回退到内置声明顺序中同 `mode` 的首个模板。渲染后消息总字节超过 128 KiB → `E_TOO_LONG`。
6. 解析模型：始终使用 `ctx.agentDefaultModel.currentSelection()`；`E_NO_MODEL` 有两种触发：「宿主没有可用的 llm 服务」（`ctx.llm` 缺失）、「未配置可用模型」（取不到模型路由）。
7. `ctx.llm.stream(...)` 同步抛错 → 返回 502 统一错误体（尚未写 SSE 头，不发 `start`）。
8. 写入 SSE 头，发 `start`。
9. `ctx.llm.stream(...)` 逐段发 `delta`（`text-delta` 文本非空才发）；累计文本。
10. `stream=false` 时走 `collectCompletion` 聚合完整文本并返回 `200 application/json`（`OptimizeResultBody`，失败返回对应状态码与统一错误体）；`stream=true` 时结束发 `done`、失败按 §6 映射后发 `error`、客户端中止则直接结束且不发终帧。

## 5. POST /reload

### 5.1 请求

不读取请求体，但为 CSRF 防护仍须携带 `Content-Type: application/json`（可带 `; charset=...` 参数）。重复调用结果一致（幂等）。

### 5.2 响应 `200`

```jsonc
// 示例，非穷举（count 为用户模板示意数量）
{
  "reloaded": true,
  "count": 8,
  "errors": [
    { "file": "broken.json", "message": "Unexpected token }" }
  ]
}
```

| 字段       | 说明                                   |
| ---------- | -------------------------------------- |
| `reloaded` | 重扫完成恒为 `true`                    |
| `count`    | 重扫后**可用**的用户模板数（不含内置） |
| `errors`   | 被跳过的文件与原因；成功时为空数组     |

**副作用**：仅重建内存中的用户模板索引，不改磁盘、不清缓存中的内置模板、不影响进行中的请求（进行中的请求已持有模板快照）。

### 5.3 失败

| 场景                | HTTP     | 响应体                                                       |
| ------------------- | -------- | ------------------------------------------------------------ |
| 方法不符            | `405`    | 统一错误体 `E_BAD_REQUEST`，并附 `Allow: POST`               |
| `Content-Type` 不符 | `400`    | 统一错误体 `E_BAD_REQUEST`（先于重扫执行）                   |
| 鉴权失败            | 宿主决定 | 宿主原生响应                                                 |
| 未预期异常          | 宿主决定 | 异常冒泡宿主（`reloadHandler` 不捕获异常，不返回统一错误体） |

## 6. 错误模型

> 本表为错误码唯一权威主表；`03-data-model.md` §5 为镜像同步。

统一错误体：

```jsonc
{ "code": "E_TOO_LONG", "message": "prompt 超过 20000 字符上限", "requestId": "req_..." }  // 示例，非穷举；`requestId` 可选
```

| 错误码           | HTTP  | 触发条件                                                                                                                                                                                                                                                            | 可原样重发                  | 客户端文案键                                                                                           |
| ---------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `E_BAD_REQUEST`  | `400` | JSON 非法、字段缺失/类型错误、枚举越界、`prompt` 空白、`iterate` 缺 `direction`、`direction` 超 500 字符、`Content-Type` 非 JSON、请求体超 256 KiB、模板不存在或 `mode` 不匹配                                                                                      | 否                          | `error.badRequest`                                                                                     |
| `E_AUTH`         | `403` | 宿主 WebServer 的 `auth: 'required'` 准入判定会话无效（宿主返回 401/403，不带统一错误体；客户端按状态码映射）。宿主在准入阶段返回 `503`（如鉴权服务不可用）时按 `codeForStatus` 映射 `E_INTERNAL`，不归 `E_AUTH`                                                    | 否（刷新页面）              | `error.auth`                                                                                           |
| `E_NO_MODEL`     | `409` | 无可用默认模型                                                                                                                                                                                                                                                      | 否（去设置）                | `error.noModel`                                                                                        |
| `E_TOO_LONG`     | `413` | `prompt` 按 `trim()` 后的码点数超过 `maxInputChars`（服务端权威上限；客户端预检口径见 `01-requirements.md` NFR-03），或渲染后消息总字节超过 128 KiB                                                                                                                 | 否                          | `error.tooLong`                                                                                        |
| `E_ABORTED`      | `499` | 服务端/工具内部取消（工具 `exec.signal` 中止），或上游流以 `finish.reason.kind === 'aborted'` 结束（流式经 `src/server/sse-writer.ts` 下发 `error(E_ABORTED)` 终帧，非流式未断开时 HTTP 499）。HTTP 卡片请求的用户停止由客户端 abort 收尾，服务端直接结束、不发终帧 | —（非错误，用户可重新开始） | —（无专属键；正常用户停止走 `stopped` 收尾，若异常写入 `CardState.errorCode` 则兜底 `error.internal`） |
| `E_MODEL_FAILED` | `502` | 模型调用失败、`llm.stream` 同步抛错（502，不发 `start`）、上游 `error` 结束、流中断、SSE 解析失败、单帧 delta 输出超过 64 KiB                                                                                                                                       | 是（原样重发）              | `error.modelFailed`                                                                                    |
| `E_INTERNAL`     | `500` | 插件内部未预期异常（兜底；7 个错误码 = 5 类常规错误 + `E_INTERNAL` 兜底（6 个专属文案键）+ `E_ABORTED` 内部取消信号（无专属键））；客户端连接层非 `ApiFailure` 异常在卡片内也回落此码                                                                               | 是                          | `error.internal`                                                                                       |

**错误优先级**：鉴权（宿主 WebServer 准入，先于 handler）> 参数 > 长度 > 模板解析与渲染 > 模型解析 > 模型调用。例外：`prompt` 超长（413 `E_TOO_LONG`）先于 `direction` 超 500 字符与 `stream` 非布尔校验（后两项属参数校验，但按 `src/server/optimize.ts` 现行顺序在 `prompt` 长度检查之后执行；见 `test/optimize.test.ts`）。一次请求只返回第一个命中的错误。

**码表之外的状态**：3 条业务路由的 `405`（方法不允许）由插件 handler 返回统一错误体，状态码取协议语义、不套用上表，用 `E_BAD_REQUEST` 表示请求本身不可处理；2 条探针路由的 `405` 为 `{ rejected, reason }` 自定义体。`401` / `403` / `503` 由宿主 WebServer 在准入阶段直接返回（空体或宿主文本），不经过插件统一错误体；插件原先的 `503`「鉴权能力不可用」分支已随自检一起删除。

**流内错误**：已发送 `start` 后失败，HTTP 状态码已固定为 200，错误只能通过 `error` 事件传达；此时以事件中的 `code` 为准，不再改写状态码。

**可重发语义**：`ERROR_RETRYABLE` 仅 `E_MODEL_FAILED` 与 `E_INTERNAL` 为 `true`，其余为 `false`；`error` 帧的 `retryable` 即按该表取值。

## 7. 工具契约 `optimize_prompt`

### 7.1 定义

| 项            | 内容                                                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | `optimize_prompt`                                                                                                                                                                                          |
| `description` | 优化一段提示词，返回改写后的完整文本。适用于用户明确要求「优化/改写提示词」的场景；不要用它改写普通对话内容。                                                                                              |
| 注册方式      | `ctx.inject(['tools'], (scope) => …)`：`tools` 是惰性依赖，服务就绪后经 `readService(scope, 'tools')` 取到再 `effect` 注册，卸载由 effect 接管                                                             |
| 执行语义      | 与 HTTP `/optimize` 共用模板解析与模型调用；内部固定 `stream=false`，用 `collectCompletion` 聚合完整文本后一次返回；聚合逻辑在 `pipeline.ts` 的 `applyChunk(state, chunk)`，流式响应逐帧转发但累积同样走它 |
| 失败表达      | 抛 `HarnessError(message, code)`，`code` 取 §6 码表；意外异常兜成 `E_INTERNAL`                                                                                                                             |
| 并发与取消    | 声明 `isConcurrencySafe`，并把 `exec.signal` 转发给模型调用；取消抛 `E_ABORTED`                                                                                                                            |
| 副作用        | 无文件写入、无网络（除模型调用）、不修改会话草稿                                                                                                                                                           |

### 7.2 参数（JSON Schema 风格，仅用于说明，不用于实现）

```jsonc
{
  "type": "object",
  "properties": {
    "prompt": { "type": "string", "minLength": 1, "description": "待优化的提示词原文" },
    "mode": { "type": "string", "enum": ["user", "system", "iterate"], "description": "优化模式，决定可用模板组" },
    "templateId": { "type": "string", "description": "模板 id，省略时使用配置的默认模板" },
    "direction": { "type": "string", "maxLength": 500, "description": "可选的优化方向；mode=iterate 时 trim() 后必填且 1–500 码点" }
  },
  "required": ["prompt", "mode"],
  "additionalProperties": false
}
```

实现用宿主 `defineTool` 的 schema DSL 声明同一组字段。该 DSL 不表达 `minLength` / `maxLength`，参数根是隐式开放对象、也不表达 `additionalProperties: false`：长度与必填由 `checkOptimizeBody` 在执行期兜住（与 HTTP 同一份判断），多余字段按 HTTP 的处理方式忽略。上面这段 JSON 只描述语义，不作为 schema 源。

### 7.3 输出

```jsonc
{
  "type": "object",
  "properties": {
    "text": { "type": "string", "description": "优化后的完整提示词" },
    "templateId": { "type": "string" },
    "mode": { "type": "string", "enum": ["user", "system", "iterate"] },
    "durationMs": { "type": "number" }
  },
  "required": ["text", "templateId", "mode"],
  "additionalProperties": false
}
```

`output.render(args, value)` 返回一个文本内容块，内容为 `value.text`，**不包裹代码块**、不追加解释。错误通过抛出带 `code` 的 `Error` 表达，由宿主工具层统一呈现。

### 7.4 与 HTTP 的差异

| 项                            | HTTP `/optimize`                                 | 工具 `optimize_prompt`                                                         |
| ----------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------ |
| 流式                          | 默认 SSE                                         | 不支持，内部聚合                                                               |
| 超长判定                      | `E_TOO_LONG`（413）                              | 抛 `E_TOO_LONG`，文案同 HTTP                                                   |
| 默认模板                      | 配置 `defaultTemplateId`                         | 同左；未提供 `templateId` 且默认模板 `mode` 不匹配时按 §4.1 回退               |
| 模板语言                      | 按 `Accept-Language` 协商（§1）                  | 没有该头，按正文是否含汉字（`[\u3400-\u4dbf\u4e00-\u9fff]`）选 `zh`，否则 `en` |
| 取消                          | 客户端断开即中止上游，服务端静默结束（不发终帧） | 转发宿主 `exec.signal`，取消抛 `E_ABORTED`                                     |
| 结果用途                      | 卡片展示、复制、替换                             | 直接回给模型；不进入卡片                                                       |
| `durationMs` 计时起点         | 进入 `optimizeHandler` 调用前                    | 进入 `runOptimizeTool` 执行时                                                  |
| `mode=iterate` 的 `direction` | 必填，空则 `E_BAD_REQUEST`                       | 同左                                                                           |

## 8. Config 结构

宿主通过 `export const Config = schemastery.z.object({...})` 声明配置，字段与默认值见 `03-data-model.md` §1；设置页由插件注册到客户端 `plugins.bundle.config` 槽位的表单组件渲染，不依赖宿主仅凭 `Config` 自动生成控件（表单与宿主配置服务的契约见 `docs/spikes/host-contract-probes.md`）。接口层只读取运行时的配置快照，不监听变更事件；配置修改在**下一次请求/下一次打开卡片**时生效。

设置页不提供流式开关，界面恒流式。

| 键                  | 接口层用途                   |
| ------------------- | ---------------------------- |
| `defaultTemplateId` | `/optimize` 与工具的缺省模板 |
| `templateDir`       | 用户模板扫描根目录           |
| `maxInputChars`     | 请求校验上限                 |

## 9. 包清单契约

### 9.1 `package.json` 必需字段

```jsonc
{
  "name": "dsh-prompt-optimizer",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/types/index.d.ts",
  "exports": {
    ".": "./dist/index.js",
    "./client": "./dist/client.js",
    "./locale/*": "./locale/*",
    "./icon": "./icon/icon.png"
  },
  "files": ["dist", "locale", "icon", "cordis.patch.yml"],
  "engines": { "node": "^24.22.3 || >=26.13.1" },
  "peerDependencies": {
    "@deepseek-ai/dsh": ">=0.3.0-rc.1 <0.4.0-0",
    "@deepseek-ai/cordis": ">=4.1.0 <5",
    "@deepseek-ai/dsh-tools": ">=0.3.0-rc.1 <0.4.0-0",
    "@deepseek-ai/dsh-error": ">=0.3.0-rc.1 <0.4.0-0",
    "@deepseek-ai/schemastery": ">=3.19.0 <4"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-ui-conversation"]
    }
  }
}
```

> 以上为示意，字段以仓库实际 `package.json` 为准；`exports` 实际使用 `{ "types": ..., "default": ... }` 形式以导出 `.d.ts`，并额外导出 `./package.json`。

### 9.2 `cordis.patch.yml`

```yaml
# 仅用于说明，不用于实现
- insert:
    - id: dsh-prompt-optimizer
      name: dsh-prompt-optimizer
```

插件行由宿主 `plugin_manager` 安装时写入 profile 的补丁链；不在仓库内提交 `cordis.yml` 本体。

### 9.3 locale 与 icon

| 项                                 | 约束                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locale/zh.json`、`locale/en.json` | 必须含 `meta.title`、`meta.description` 与 `06-ui.md` §7 的全部文案键（`E_ABORTED` 无专属文案键；正常停止走 `stopped` 收尾，异常落入错误块兜底 `error.internal`） |
| `./icon`                           | PNG，≤ 256 KiB，正方形，建议 256 × 256                                                                                                                            |
| 导出键                             | `./locale/*` 与 `./icon` 必须在 `exports` 中显式列出，否则宿主打包器无法解析                                                                                      |

## 10. 依赖的宿主接口清单

| 宿主接口                                   | 用途                                                                                 | 稳定性                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `ctx.webServer.register`                   | 注册 5 条路由（3 条对外业务 + 2 条只读探针），均 `kind: 'exact'`、`auth: 'required'` | 实测（exact 路由匹配；`auth` 选项 0.3.0-rc.4 实测）                                        |
| `ctx.webServer.register` 的 `auth` 准入    | 鉴权（宿主在进入 handler 前完成 401/403/503）                                        | 稳定（0.3.0-rc.4；`connection.requestRejection` 在 0.2.2-rc.5 存在、已于 0.3.0-rc.4 移除） |
| `ctx.get('connection').admit`              | 探针 `connection.admit` 仅核对句柄存在性，不参与路由鉴权                             | 稳定（0.3.0-rc.4 实测存在）                                                                |
| `ctx.tools.register`                       | 经 `ctx.inject(['tools'])` 惰性注册 `optimize_prompt`                                | 稳定（0.3.0-rc.1 peer；`defineTool` 已导出）                                               |
| `ctx.llm.stream`                           | 模型流式调用（经 `readService(ctx, 'llm')` 取服务）                                  | 稳定（`GenerateOptions` 含 `signal`）                                                      |
| `ctx.agentDefaultModel.currentSelection()` | 读取默认模型（经 `readService(ctx, 'agentDefaultModel')` 取服务）                    | 稳定                                                                                       |
| `ctx.logger`                               | 自由文本 `warn` 日志（不写正文；见 `07-security-nfr.md` §10）                        | 稳定                                                                                       |
| `ctx.storageDomain`                        | **本期不使用**                                                                       | 预留：若后续需持久化历史                                                                   |

## 11. 客户端调用伪代码（仅用于说明，不用于实现）

```ts
const base = '/dsh-prompt-optimizer'

async function listTemplates(): Promise<TemplateList> {
  const res = await fetch(`${base}/templates`, {
    credentials: 'same-origin',
    headers: { 'accept-language': acceptLanguage() },
  })
  if (!res.ok) throw await toFailure(res)
  return res.json()
}

async function optimize(req: OptimizeRequestBody, signal: AbortSignal, on: StreamHandlers) {
  const res = await fetch(`${base}/optimize`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'accept-language': acceptLanguage() },
    body: JSON.stringify(req),
    signal,
  })
  if (!res.ok) throw await toFailure(res)
  if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const body = await res.json() // OptimizeResultBody
    on.start({ requestId: body.requestId, templateId: body.templateId, mode: body.mode, model: body.model })
    if (body.text.length > 0) on.delta(body.text)
    on.done({ requestId: body.requestId, text: body.text, durationMs: body.durationMs })
    return
  }
  if (res.body === null) throw new ApiFailure('E_INTERNAL', '响应体为空')
  await readSse(res.body, on)   // 按 §4.2 解析 event/data
}
```

`toFailure` 读取统一错误体并映射为卡片错误：非 2xx 时 `code` 取响应体中的合法错误码，缺失或非法则按 HTTP 状态码映射（`codeForStatus`：401/403 → `E_AUTH`、409 → `E_NO_MODEL`、413 → `E_TOO_LONG`、≥500 → `E_INTERNAL`、其余 → `E_BAD_REQUEST`；注：`502` → `E_INTERNAL`、`499` → `E_BAD_REQUEST` 为无响应体兜底时的刻意分叉，不按 `ERROR_STATUS` 逆查），`retryable` 取 `ERROR_RETRYABLE[code]`。失败落地位置：已有当前优化组时停留 `DONE` 并显示错误横幅，无当前组时进入 `ERROR`。客户端对连接层异常（`fetch` 拒绝、无响应体）与 `AbortError` 分别处理：用户停止走 `stopped` 收尾；其余非 `ApiFailure` 异常在卡片内按 `E_INTERNAL` 派发失败，不冒泡到组件错误边界。`E_MODEL_FAILED` 覆盖上游失败、流在 `done` 之前结束与 SSE 解析失败。

## 12. 与其他文档的关系

- 状态与按钮行为：`02-flows.md`
- 配置与帧字段类型：`03-data-model.md`
- 模板渲染与变量：`05-templates.md`
- 客户端展示：`06-ui.md`
- 鉴权、限额、隐私：`07-security-nfr.md`
- 验收用例：`08-acceptance.md`

## 13. 变更记录

| 日期       | 变更                                                                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-23 | 按基线源码收敛：`/templates` 返回扁平清单、`templateDirExists` 无客户端消费；模板回退口径改为「同 mode 首个模板（按排序）」；`direction` 在非 `iterate` 时参与 `direction` 变量渲染；`E_ABORTED` 仅用于工具内部取消；修正 §11 客户端异常映射与请求头；包清单与宿主接口表述对齐当前 peer 依赖                                                  |
| 2026-12-24 | 按 docs/spec 审核报告与 T 裁决收敛：模板回退改为「内置声明顺序同 mode 首个模板」（T-01）；§4.4 补 `llm.stream` 同步抛错 → 502 未发 SSE 头（DOC-12）；405 区分业务路由与探针（DOC-13）；256 KiB 理由改 prompt 内存（DOC-14）；register 示例补 auth（DOC-15）；§11 空结果不调 onDelta、Content-Type 允许 charset 参数（DOC-25/27）；补 12-24 行 |
| 2026-12-24 | 统一 B-01 与 B-02 口径：`E_ABORTED` 明确无专属文案键、异常落入错误块兜底 `error.internal`；`prompt` 计长区分服务端权威上限与客户端预检保守拦截                                                                                                                                                                                                |
| 2026-12-24 | 修正 M-01 与 M-04：对齐 §3.2/§5.2/§6 响应与错误示例并标非穷举，§4.3 注明 `OptimizeResultBody` 暂未声明 `usage`，§11 伪代码改为 `acceptLanguage()` 与字段投影，§3.2 `version` 明确不强制 semver                                                                                                                                                |
