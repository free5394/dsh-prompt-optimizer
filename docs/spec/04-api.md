# 04 接口契约

> 状态：draft
> 最后更新：2026-12-20
> 上游依赖：`02-flows.md`、`03-data-model.md`

本文件定义插件对 Client 暴露的 HTTP 接口、对模型暴露的工具契约、宿主配置结构，以及与宿主版本绑定的包清单契约。字段名、错误码以本文件为准；`03-data-model.md` 只定义数据结构，不重复路由语义。

## 1. 通用约定

| 项       | 约定                                                                                                                                                                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 路由前缀 | `/dsh-prompt-optimizer`，客户端使用相对路径拼接，不写死 host 与端口                                                                                                                                                                                                                                                                 |
| 传输     | HTTP/1.1，请求与响应均为 UTF-8                                                                                                                                                                                                                                                                                                      |
| 请求体   | `Content-Type: application/json`；整体 ≤ 256 KiB（防止超大自定义模板对象）                                                                                                                                                                                                                                                          |
| 响应缓存 | 所有响应带 `Cache-Control: no-store`                                                                                                                                                                                                                                                                                                |
| 鉴权     | 6 条路由均以 `auth: 'required'` 注册，由宿主 WebServer 在进入 handler 前完成准入（无会话 401、无权限 403、宿主鉴权能力不可用 503），这些拒绝响应不经过插件统一错误体（§6「码表之外的状态」）；插件 handler 不再自检，仅在方法不符时返回统一错误体 `405`                                                                             |
| 跨源     | 不实现 CORS 响应头；仅接受同源请求                                                                                                                                                                                                                                                                                                  |
| Cookie   | 依赖宿主 `HttpOnly` 会话 cookie（`dsh-auth-<hash>`，`Path=/`、`SameSite=Strict`），同源 `fetch` 自动携带，插件不读取也不写入 cookie                                                                                                                                                                                                 |
| 方法限制 | 仅允许表中列出的方法；其余方法返回 `405`，不做隐式兜底                                                                                                                                                                                                                                                                              |
| 字符口径 | 所有「字符数」按 Unicode 码点（`[...text].length`）计算，与前端预检一致                                                                                                                                                                                                                                                             |
| 语言协商 | 客户端在 `GET /templates` 与 `POST /optimize` 上携带 `Accept-Language`（如 `zh-CN`、`en`）；服务端据此只选择**模板正文**的语言（`pickLanguage`：`zh` 开头取中文，其余与缺失一律回退 `en`）。`name` / `description` 在 `GET /templates` 始终双语返回，由客户端按界面语言选取。该头不影响错误文案——错误文案由客户端按 `code` 本地渲染 |

**为什么不用 Typert Remote**：第三方插件无法生成 `./typert` 与 `./remote` 产物，自建 HTTP 路由 + 同源 cookie 是当前版本唯一稳定通道（`10-adr.md` ADR-003）。

## 2. 路由总表

| 方法   | 路径                                 | 用途                                | 成功响应                                                                   |
| ------ | ------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------- |
| `GET`  | `/dsh-prompt-optimizer/templates`    | 获取内置 + 用户模板清单与分组       | `200 application/json`                                                     |
| `GET`  | `/dsh-prompt-optimizer/models`       | 获取 provider / 模型 / 推理等级清单 | `200 application/json`                                                     |
| `POST` | `/dsh-prompt-optimizer/optimize`     | 执行一次优化                        | `200 text/event-stream`（默认）或 `200 application/json`（`stream=false`） |
| `POST` | `/dsh-prompt-optimizer/reload`       | 强制重扫用户模板目录，幂等          | `200 application/json`                                                     |
| `GET`  | `/dsh-prompt-optimizer/probe`        | 探针：返回宿主能力与模型可用性快照  | `200 application/json`                                                     |
| `GET`  | `/dsh-prompt-optimizer/probe/stream` | 探针：返回一次 SSE 流骨架           | `200 text/event-stream`                                                    |

`/probe` 与 `/probe/stream` 仅供 `scripts/ui-*-probe.mjs` 验证前端行为使用，不属于对外契约，可随探针脚本演进而调整。

路由通过 `ctx.webServer.register({ kind: 'exact', path, handler })` 注册；`handler(req, res)` 签名遵循宿主 `IncomingMessage` / `ServerResponse`。

## 3. GET /templates

### 3.1 请求

无参数、无请求体。

### 3.2 响应 `200`

```jsonc
{
  "version": "0.1.0",
  "templates": [
    {
      "id": "user-basic",
      "name": { "zh": "基础优化", "en": "Basic optimization" },
      "description": { "zh": "在保留原意的前提下让表达更清晰、具体。", "en": "Make the prompt clearer without changing intent." },
      "mode": "user",
      "builtin": true,
      "version": "1.0.0",
      "variables": ["originalPrompt"]
    }
  ],
  "errors": [
    { "file": "my-template.json", "message": "缺少字段 name" }
  ],
  "templateDirExists": true
}
```

| 字段                      | 类型                              | 说明                                                             |
| ------------------------- | --------------------------------- | ---------------------------------------------------------------- |
| `version`                 | `string`                          | 插件版本，来自 `package.json`                                    |
| `templates[]`             | `TemplateSummary[]`               | 内置在前、用户在后，组内按 `name.zh` 升序                        |
| `templates[].id`          | `string`                          | `^[a-z0-9][a-z0-9-]{1,63}$`，全局唯一                            |
| `templates[].name`        | `{zh,en}`                         | 非空，各 ≤ 64 字符                                               |
| `templates[].description` | `{zh,en}`                         | 非空，各 ≤ 200 字符                                              |
| `templates[].mode`        | `'user' \| 'system' \| 'iterate'` | 决定分组                                                         |
| `templates[].builtin`     | `boolean`                         | `true` = 内置，`false` = 用户模板                                |
| `templates[].version`     | `string`                          | 模板自身的语义化版本；内置固定 `1.0.0`，用户模板缺省 `1.0.0`     |
| `templates[].variables`   | `string[]`                        | 模板正文中出现的占位符名，按首次出现顺序去重                     |
| `errors[]`                | `{file,message}[]`                | 本次扫描中被跳过的用户模板文件；无错误时为空数组                 |
| `templateDirExists`       | `boolean`                         | 用户模板目录是否存在；`false` 时卡片提示「未找到自定义模板目录」 |

**不返回模板正文**：正文只留在服务端，避免把提示词工程资产整体暴露给页面脚本，也减少响应体积。

### 3.3 失败

| 场景       | HTTP     | 响应体                                                          |
| ---------- | -------- | --------------------------------------------------------------- |
| 鉴权失败   | 宿主决定 | 宿主原生响应                                                    |
| 未预期异常 | 宿主决定 | 异常冒泡宿主（`templatesHandler` 不捕获异常，不返回统一错误体） |

## 4. POST /optimize

### 4.1 请求体

```jsonc
{
  "prompt": "帮我写一个周报",
  "mode": "user",
  "templateId": "user-basic",
  "direction": "更正式一些",
  "stream": true,
  "reasoningEffort": "high",
  "sessionModel": {
    "provider": "deepseek-official",
    "model": "deepseek-chat",
    "reasoningEffort": "medium"
  }
}
```

| 字段              | 类型                              | 必填                     | 约束                                    | 说明                                                                                                                                                                                                                                                                                                        |
| ----------------- | --------------------------------- | ------------------------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prompt`          | `string`                          | 是                       | `trim()` 后长度 1–`maxInputChars`       | 待优化原文。新建组时为打开卡片时的草稿快照全文；继续优化时为当前显示版本的当前文本（含就地编辑）；服务端不区分来源，也不接收版本 id                                                                                                                                                                         |
| `mode`            | `'user' \| 'system' \| 'iterate'` | 是                       | 枚举                                    | `iterate` 仅由「继续优化」使用；与 `templateId` 所属 `mode` 不一致时返回 `E_BAD_REQUEST`                                                                                                                                                                                                                    |
| `templateId`      | `string`                          | 否                       | 已存在的模板 id                         | 显式提供时其 `mode` 必须与请求一致，否则 `E_BAD_REQUEST`；缺省取配置 `defaultTemplateId`，若该默认模板 `mode` 与请求不一致，回退到同 `mode` 的首个内置模板（`iterate` 即 `iterate-general`）                                                                                                                |
| `direction`       | `string`                          | 仅 `mode=iterate` 时必填 | `trim()` 后 ≤ 500 字符（码点）          | 优化方向，只来自继续优化设置界面；新建组不发送该字段；`trim()` 后为空视为未提供，但 `mode=iterate` 时为空返回 `E_BAD_REQUEST`；`trim()` 后按码点计数，超 500 字符返回 `E_BAD_REQUEST`                                                                                                                       |
| `stream`          | `boolean`                         | 否                       | 默认 `true`                             | `false` 时返回一次性 JSON，用于客户端降级                                                                                                                                                                                                                                                                   |
| `reasoningEffort` | `string`                          | 否                       | 所选模型的合法等级 id                   | 仅在配置了具体模型（`modelOverride` 非空）时由客户端携带；服务端以本字段为优先，其次取配置 `reasoningEffort`（完整顺序见下文「模型与推理等级解析」）；非字符串或空串视为未提供，不返回 `E_BAD_REQUEST`；宿主明确列出等级却不受所选模型支持时返回 `E_NO_MODEL`，宿主未声明等级清单时放行由 `llm.stream` 裁决 |
| `sessionModel`    | `object`                          | 否                       | `{ provider, model, reasoningEffort? }` | 客户端透传的主会话当前模型选择；仅在 `modelOverride` 为空时参与解析，缺省或形状非法时按未提供处理并回落 `agentDefaultModel.currentSelection()`（不返回 `E_BAD_REQUEST`）；工具调用忽略本字段                                                                                                                |

**模型与推理等级解析**：模型路由按「配置 `modelOverride`（非法即 `E_NO_MODEL`，不回退）→ 请求体 `sessionModel`（缺省或形状非法时按未提供处理）→ `agentDefaultModel.currentSelection()`」确定；推理等级按「配置模型：请求体 `reasoningEffort` → 配置 `reasoningEffort` → 模型默认（`null` 与缺省同义，都不指定等级）；跟随会话：`sessionModel.reasoningEffort` → 默认模型选择的 `reasoningEffort` → 模型默认」确定。两条链都以「取到第一个非空值」为准，整体见 `03-data-model.md` §1。等级是否受支持取宿主 `llm.resolveModelInfo(...).reasoning.efforts`：**未声明（缺失或空数组）视为未知并放行**，只有明确列出却命中不到才返回 `E_NO_MODEL`。工具调用只读配置，忽略请求体的 `sessionModel` 与 `reasoningEffort`，也不因这两个字段形状非法而报错。

**客户端版本概念不进入请求**：优化组、版本号、`baseVersionId`、历史组都只存在于客户端 `CardState`。服务端每次只看到 `prompt` / `mode` / `templateId` / `direction`；继续优化时由客户端把当前显示版本的当前文本（含就地编辑）放入 `prompt`，固定 `mode=iterate`，`templateId` 取「通用迭代模板」（`iterate-general`，本轮唯一迭代模板）。**新建优化组不发送 `direction`**（卡片已无常驻方向输入，需求 §5.1）；`direction` 只由继续优化设置界面的方向输入产生。

### 4.2 流式响应（默认）

响应头：

```
HTTP/1.1 200 OK
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-store
Connection: keep-alive
X-Accel-Buffering: no
```

**帧格式**：每条消息为 `event: <name>` + `data: <json>` + 空行；`data` 为单行 JSON（不换行、不缩进）。单帧**整帧**（`event:` 行 + `data` 行 + 尾空行）≤ 64 KiB，超限不截断：终止流并下发 `error`（`E_MODEL_FAILED`，`retryable=true`），已收内容按失败处理丢弃（`07-security-nfr.md` §3）。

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
6. 客户端 `AbortController.abort()` 触发 `res.on('close')`（监听响应而非请求：Node 在请求体读完时就触发 `req` 的 `close`，用它判断断开会把每个请求刚发出就中止），服务端同步 `abort()` 上游 `ctx.llm.stream` 的 `signal`，不补发 `done`。
7. 客户端断开后服务端不得继续累积文本；已产生的 token 计费由宿主模型层决定，插件不做补偿。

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

`usage` 为可选字段，仅在宿主模型层回报用量时出现；与 `done` 帧的 `usage` 同源（§4.2）。失败时返回对应 HTTP 状态码与统一错误体（§6），不返回 JSON 成功体。

### 4.4 服务端处理顺序

1. 宿主 WebServer 已按 `auth: 'required'` 完成准入（进入 handler 前）；插件侧从校验 `Content-Type` 开始。
2. 校验 `Content-Type: application/json`；不匹配 → `E_BAD_REQUEST`（CSRF 约束之一，先于读体；**仅 `POST /optimize` 有此校验**，`GET /templates` 与 `POST /reload` 不带请求体）。
3. 读取并解析 JSON；请求体超过 256 KiB → `E_BAD_REQUEST`；非法 JSON → `E_BAD_REQUEST`。
4. 校验字段类型、枚举、长度；`prompt` 按 `trim()` 后的**码点数**超过 `maxInputChars` → `E_TOO_LONG`；`direction` 按 `trim()` 后的**码点数**超过 500 → `E_BAD_REQUEST`。
5. 解析模板并渲染消息（内置 → 用户目录）：找不到或 `mode` 不匹配 → `E_BAD_REQUEST`；默认模板不匹配 → 按 §4.1 回退。渲染后消息总字节超过 128 KiB → `E_TOO_LONG`。
6. 解析模型与推理等级：`modelOverride` 非空则按 `provider/model` 解析，否则取请求体 `sessionModel`（形状非法时按未提供处理，不报错），再否则用 `ctx.agentDefaultModel.currentSelection()`；等级按 §4.1「模型与推理等级解析」两条链取值，请求体 `reasoningEffort` 非字符串或空串同样按未提供处理。`E_NO_MODEL` 的触发：「宿主没有可用的 llm 服务」（`ctx.llm` 缺失）、「未配置可用模型」（解析不出模型路由）、「配置的模型不可用」（`modelOverride` 指向的模型校验抛错——**仅当宿主暴露 `llm.resolveModelInfo` 时才做这项校验**，否则跳过）、「配置的推理等级不可用」（宿主明确列出等级但不含所取等级）。
7. 写入 SSE 头，发 `start`。
8. `ctx.llm.stream(...)` 逐段发 `delta`；累计文本。
9. 结束发 `done`；异常按 §6 映射后发 `error`。

## 5. POST /reload 与 GET /models

### 5.1 POST /reload 请求

无请求体。重复调用结果一致（幂等）。

### 5.2 POST /reload 响应 `200`

```jsonc
{
  "reloaded": true,
  "count": 8,
  "errors": [
    { "file": "broken.json", "message": "JSON 解析失败：Unexpected token }" }
  ]
}
```

| 字段     | 说明                                   |
| -------- | -------------------------------------- |
| `count`  | 重扫后**可用**的用户模板数（不含内置） |
| `errors` | 被跳过的文件与原因；成功时为空数组     |

**副作用**：仅重建内存中的用户模板索引，不改磁盘、不清缓存中的内置模板、不影响进行中的请求（进行中的请求已持有模板快照）。

### 5.3 GET /models

供设置页渲染模型与推理等级两个下拉。请求无参数、无请求体。

响应 `200`：

```jsonc
{
  "providers": [
    {
      "id": "deepseek-official",
      "name": "DeepSeek",
      "models": [
        {
          "id": "deepseek-reasoner",
          "name": "DeepSeek Reasoner",
          "reasoning": {
            "efforts": [
              { "id": "low", "name": "低" },
              { "id": "high", "name": "高" }
            ],
            "defaultEffort": "high"
          }
        },
        { "id": "deepseek-chat", "name": "DeepSeek Chat", "reasoning": { "efforts": [] } }
      ]
    }
  ],
  "failures": [{ "id": "openai", "message": "无法读取模型清单" }]
}
```

| 字段                      | 说明                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `providers[].id` / `name` | 来自 `ctx.llm.listProviders()`；宿主未提供该能力时退回 `agentDefaultModel.currentSelection()` 所在 provider 的单条记录                           |
| `providers[].models[]`    | 来自 `ctx.llm.listModels(provider)`；`id` 与 `provider` 拼成 `provider/model`                                                                    |
| `models[].reasoning`      | 来自 `ctx.llm.resolveModelInfo(provider, model)`；`efforts` 为该模型支持的推理等级（不支持时为空数组），`defaultEffort` 可选                     |
| `failures[]`              | 单个 provider 的 `listModels` 或单个模型的 `resolveModelInfo` 失败时记一条 `{ id, message }`，不阻断其余条目；该模型保留在清单中且 `efforts: []` |

- 结果按 `ctx.llm` 句柄身份缓存 60 秒（`MODELS_CACHE_TTL_MS`），同一句柄内的重复请求不重新枚举。
- 除宿主鉴权准入（401/403/503）与方法不符（405）外，本接口**一律 200**：`ctx.llm` 缺失或枚举抛错时返回 `providers: []` 并在 `failures` 中给出原因，客户端据此把模型字段降级为文本输入。
- 响应带 `Cache-Control: no-store`（§1 通用约定）。

## 6. 错误模型

统一错误体：

```jsonc
{ "code": "E_TOO_LONG", "message": "内容超出 20000 字符上限", "requestId": "req_..." }  // `requestId` 可选
```

| 错误码           | HTTP  | 触发条件                                                                                                      | 可原样重发                  | 客户端文案键          |
| ---------------- | ----- | ------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------- |
| `E_BAD_REQUEST`  | `400` | JSON 非法、字段缺失/类型错误、枚举越界、模板不存在                                                            | 否                          | `error.badRequest`    |
| `E_AUTH`         | `403` | 宿主 WebServer 的 `auth: 'required'` 准入判定会话无效（返回宿主 401/403，不带统一错误体；客户端按状态码映射） | 否（刷新页面）              | `error.auth`          |
| `E_NO_MODEL`     | `409` | 无可用模型，`modelOverride` 指向不可用模型，或配置的推理等级不受所选模型支持                                  | 否（去设置）                | `error.noModel`       |
| `E_TOO_LONG`     | `413` | `prompt` 按 `trim()` 后的码点数超过 `maxInputChars`，或渲染后消息总字节超过 128 KiB                           | 否                          | `error.tooLong`       |
| `E_ABORTED`      | `499` | 客户端主动停止或断开                                                                                          | —（非错误，用户可重新开始） | —（静默丢弃，不展示） |
| `E_MODEL_FAILED` | `502` | 模型调用失败、流中断、上游 4xx/5xx                                                                            | 是（原样重发）              | `error.modelFailed`   |
| `E_INTERNAL`     | `500` | 插件内部未预期异常（兜底，不属于六类用户错误）                                                                | 是                          | `error.internal`      |

**错误优先级**：鉴权（宿主 WebServer 准入，先于 handler）> 参数 > 长度 > 模板解析与渲染 > 模型解析 > 模型调用。一次请求只返回第一个命中的错误。

**码表之外的状态**：`405`（方法不允许）由插件 handler 返回统一错误体，状态码取协议语义、不套用上表，用 `E_BAD_REQUEST` 表示请求本身不可处理。`401` / `403` / `503` 由宿主 WebServer 在准入阶段直接返回（空体或宿主文本），不经过插件统一错误体；插件原先的 `503`「鉴权能力不可用」分支已随自检一起删除。

**流内错误**：已发送 `start` 后失败，HTTP 状态码已固定为 200，错误只能通过 `error` 事件传达；此时以事件中的 `code` 为准，不再改写状态码。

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
    "direction": { "type": "string", "maxLength": 500, "description": "可选的优化方向；mode=iterate 时必填" }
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
    "mode": { "type": "string" },
    "durationMs": { "type": "number" }
  },
  "required": ["text", "templateId", "mode"]
}
```

`output.render(args, value)` 返回一个文本内容块，内容为 `value.text`，**不包裹代码块**、不追加解释。错误通过抛出带 `code` 的 `Error` 表达，由宿主工具层统一呈现。

### 7.4 与 HTTP 的差异

| 项                            | HTTP `/optimize`                | 工具 `optimize_prompt`                       |
| ----------------------------- | ------------------------------- | -------------------------------------------- |
| 流式                          | 默认 SSE                        | 不支持，内部聚合                             |
| 超长判定                      | `E_TOO_LONG`（413）             | 抛 `E_TOO_LONG`，文案同 HTTP                 |
| 默认模板                      | 配置 `defaultTemplateId`        | 同左；`mode` 不匹配时按 §4.1 回退            |
| 模板语言                      | 按 `Accept-Language` 协商（§1） | 没有该头，按正文是否含汉字选 `zh`，否则 `en` |
| 取消                          | 客户端断开即中止                | 转发宿主 `exec.signal`，取消抛 `E_ABORTED`   |
| 结果用途                      | 卡片展示、复制、替换            | 直接回给模型；不进入卡片                     |
| `mode=iterate` 的 `direction` | 必填，空则 `E_BAD_REQUEST`      | 同左                                         |

## 8. Config 结构

宿主通过 `export const Config = schemastery.z.object({...})` 声明配置，字段与默认值见 `03-data-model.md` §1；设置页由插件注册到客户端 `plugins.bundle.config` 槽位的表单组件渲染（DSH 0.2.2-rc.5 不会仅凭 `Config` 自动生成控件）。接口层只读取运行时的配置快照，不监听变更事件；配置修改在**下一次请求/下一次打开卡片**时生效。

| 键                  | 接口层用途                                    |
| ------------------- | --------------------------------------------- |
| `defaultTemplateId` | `/optimize` 与工具的缺省模板                  |
| `templateDir`       | 用户模板扫描根目录                            |
| `maxInputChars`     | 请求校验上限                                  |
| `stream`            | 客户端默认流式开关（请求体 `stream` 优先）    |
| `modelOverride`     | 模型解析覆盖项                                |
| `reasoningEffort`   | 配置模型时下发的推理等级；`null` 表示模型默认 |

## 9. 包清单契约

### 9.1 `package.json` 必需字段

```jsonc
{
  "name": "dsh-prompt-optimizer",
  "version": "0.1.0",
  "type": "module",
  "main": "./dist/index.js",
  "exports": {
    ".": "./dist/index.js",
    "./client": "./dist/client.js",
    "./locale/*": "./locale/*",
    "./icon": "./icon/icon.png"
  },
  "files": ["dist", "locale", "icon", "cordis.patch.yml"],
  "engines": { "node": ">=24.9.0" },
  "peerDependencies": {
    "@deepseek-ai/dsh": ">=0.2.2-rc.5",
    "@deepseek-ai/cordis": ">=4.1.0 <5",
    "@deepseek-ai/dsh-tools": ">=0.2.2-rc.5",
    "@deepseek-ai/dsh-error": ">=0.2.2-rc.5",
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

| 项                                 | 约束                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `locale/zh.json`、`locale/en.json` | 必须含 `meta.title`、`meta.description` 与 `06-ui.md` §7 的全部文案键（`E_ABORTED` 静默丢弃，无对应文案键） |
| `./icon`                           | PNG，≤ 256 KiB，正方形，建议 256 × 256                                                                      |
| 导出键                             | `./locale/*` 与 `./icon` 必须在 `exports` 中显式列出，否则宿主打包器无法解析                                |

## 10. 依赖的宿主接口清单

| 宿主接口                                    | 用途                                                                                 | 稳定性                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `ctx.webServer.register`                    | 注册 6 条路由（4 条对外业务 + 2 条只读探针），均 `kind: 'exact'`、`auth: 'required'` | 假设 OQ-02（exact 路由匹配；`auth` 选项 0.3.0-rc.4 实测）                                  |
| `ctx.webServer.register` 的 `auth` 准入     | 鉴权（宿主在进入 handler 前完成 401/403/503）                                        | 稳定（0.3.0-rc.4；`connection.requestRejection` 在 0.2.2-rc.5 存在、已于 0.3.0-rc.4 移除） |
| `ctx.get('connection').admit`               | 探针 `connection.admit` 仅核对句柄存在性，不参与路由鉴权                             | 稳定（0.3.0-rc.4 实测存在）                                                                |
| `ctx.tools.register`                        | 注册 `optimize_prompt`                                                               | 稳定（0.2.2-rc.5 已导出 `defineTool`）                                                     |
| `ctx.llm.stream`                            | 模型流式调用                                                                         | 稳定（`GenerateOptions` 含 `signal`、`reasoningEffort`）                                   |
| `ctx.llm.listProviders()`                   | `GET /models` 列出 provider（可选，缺失时退回默认模型单条）                          | 稳定（0.2.2-rc.5 同步返回 `{id,name}`）                                                    |
| `ctx.llm.listModels(provider)`              | `GET /models` 列出某 provider 下模型                                                 | 稳定                                                                                       |
| `ctx.llm.resolveModelInfo(provider, model)` | `GET /models` 取模型的推理等级列表；`/optimize` 校验配置的推理等级                   | 稳定（返回 `reasoning.efforts` / `defaultEffort`）                                         |
| `ctx.agentDefaultModel.currentSelection()`  | 读取默认模型（含 `reasoningEffort`）                                                 | 稳定                                                                                       |
| `ctx.logger`                                | 结构化日志（不写正文）                                                               | 稳定                                                                                       |
| `ctx.storageDomain`                         | **本期不使用**                                                                       | 预留：若后续需持久化历史                                                                   |

## 11. 客户端调用伪代码（仅用于说明，不用于实现）

```ts
const base = '/dsh-prompt-optimizer'

async function listTemplates(): Promise<TemplateList> {
  const res = await fetch(`${base}/templates`, { credentials: 'same-origin' })
  if (!res.ok) throw await toFailure(res)
  return res.json()
}

async function optimize(req: OptimizeRequest, signal: AbortSignal, on: StreamHandlers) {
  const res = await fetch(`${base}/optimize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
    signal,
  })
  if (!res.ok) throw await toFailure(res)
  if (!req.stream) { const body = await res.json(); on.done(body); return }
  await readSse(res.body!, on)   // 按 §4.2 解析 event/data
}
```

`toFailure` 读取统一错误体并映射为卡片错误：已有完整优化组时停留 `DONE` 并显示错误横幅，无任何完整组时才进入 `ERROR`。网络层异常（`fetch` 拒绝，无响应体）不经过 `toApiError`，直接冒泡到组件错误边界；`E_MODEL_FAILED` 只覆盖 HTTP 非 2xx 与 SSE 解析失败两类。

## 12. 与其他文档的关系

- 状态与按钮行为：`02-flows.md`
- 配置与帧字段类型：`03-data-model.md`
- 模板渲染与变量：`05-templates.md`
- 客户端展示：`06-ui.md`
- 鉴权、限额、隐私：`07-security-nfr.md`
- 验收用例：`08-acceptance.md`
