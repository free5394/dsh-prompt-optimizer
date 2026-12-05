/**
 * HTTP 路由层：`GET /templates`、`POST /reload`、`POST /optimize`。
 *
 * 只做与 socket 相关的事，业务判断都在 `optimize.ts` 与 `templates.ts` 里，
 * 便于脱离 HTTP 单测。
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

import type {
  ApiErrorBody,
  ErrorCode,
  ModelRoute,
  OptimizeMode,
  ReloadResponse,
  SseDone,
  SseError,
  SseStart,
  TemplatesResponse,
} from '../shared/api.ts'
import { MAX_BODY_BYTES } from '../shared/api.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { ERROR_RETRYABLE, ERROR_STATUS } from '../shared/errors.ts'
import { canRespond, sendJson } from './http.ts'
import { buildPrompt, checkOptimizeBody, createRequestId, resolveModelRoute } from './optimize.ts'
import type { TemplateLibrary } from './template-library.ts'
import { pickLanguage } from './templates.ts'

/** 宿主 `llm.stream` 的最小形状。 */
export interface LlmStreamOptions {
  readonly provider: string
  readonly model: string
  readonly messages: readonly {
    readonly role: 'user' | 'assistant'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }[]
  readonly system: string
  readonly signal: AbortSignal
}

/** 宿主流式分块的最小形状；未知类型忽略。 */
export interface LlmStreamChunk {
  readonly type: string
  readonly text?: string
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
  readonly reason?: { readonly kind?: string; readonly failure?: { readonly message?: string } }
}

/** 宿主 `llm` 服务。 */
export interface LlmLike {
  stream(options: LlmStreamOptions): AsyncIterable<LlmStreamChunk>
  /** 解析模型元数据；不可用时抛错。用于校验配置覆盖指向的模型。 */
  resolveModelInfo?(provider: string, model: string): Promise<unknown>
}

/** 宿主 `agentDefaultModel` 服务。 */
export interface AgentDefaultModelLike {
  currentSelection(): ModelRoute | undefined
}

/** 路由依赖；由插件入口注入。 */
export interface RouteDeps {
  /** 插件版本，`GET /templates` 的 `version` 字段。 */
  version: string
  /** 每次请求现取配置快照。 */
  config(): PromptOptimizerConfig
  /** 模板库；内置模板 + 用户模板目录的合并视图。 */
  templates(): TemplateLibrary
  llm(): LlmLike | undefined
  defaultModel(): AgentDefaultModelLike | undefined
  /** 同源鉴权；返回 401/403 时直接结束响应，503 表示鉴权能力不可用。 */
  reject(req: IncomingMessage): 401 | 403 | 503 | undefined
}

/** SSE `keep-alive` 注释间隔。 */
const KEEP_ALIVE_MS = 15_000

/** 等 `drain` 的保底时长；连接半死时不让写侧永久挂起。 */
const DRAIN_TIMEOUT_MS = 15_000

/**
 * 统一错误响应；状态码默认取自共享码表，鉴权等动态状态可由调用方覆盖。
 * 鉴权拒绝例外：按宿主约定原样 `writeHead(rejection)` 后结束，不写响应体。
 */
function sendError(
  res: ServerResponse,
  code: ErrorCode,
  message: string,
  status = ERROR_STATUS[code],
  headers: Record<string, string> = {},
): void {
  const body: ApiErrorBody = { code, message }
  sendJson(res, status, body, headers)
}

/** 宿主同源鉴权失败时按其状态码原样结束，不写响应体。 */
function rejectAuth(res: ServerResponse, rejection: 401 | 403): void {
  res.writeHead(rejection, { 'cache-control': 'no-store' })
  res.end()
}

/** 鉴权拒绝或鉴权能力缺失；返回 true 表示响应已结束。 */
function rejectIfNeeded(res: ServerResponse, rejection: 401 | 403 | 503 | undefined): boolean {
  if (rejection === undefined) return false
  if (rejection === 503) {
    sendError(res, 'E_INTERNAL', '鉴权能力不可用', 503)
    return true
  }
  rejectAuth(res, rejection)
  return true
}

/** 一条 SSE 帧。 */
function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** 读请求体；超过上限时返回 `undefined`。 */
function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (value: Buffer | undefined): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    req.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        finish(undefined)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => finish(Buffer.concat(chunks)))
    req.on('error', (error: Error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

/** `GET /templates`：返回清单，不含正文。 */
export function templatesHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectIfNeeded(res, deps.reject(req))) return
    if (req.method !== 'GET') {
      sendError(res, 'E_BAD_REQUEST', '只接受 GET', 405, { allow: 'GET' })
      return
    }
    const snapshot = deps.templates().snapshot()
    const body: TemplatesResponse = {
      version: deps.version,
      templates: snapshot.templates,
      errors: snapshot.errors,
      templateDirExists: snapshot.directoryExists,
    }
    sendJson(res, 200, body)
  }
}

/** `POST /reload`：强制重扫用户模板目录，幂等。 */
export function reloadHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (rejectIfNeeded(res, deps.reject(req))) return
    if (req.method !== 'POST') {
      sendError(res, 'E_BAD_REQUEST', '只接受 POST', 405, { allow: 'POST' })
      return
    }
    const { count, errors } = deps.templates().reload()
    const body: ReloadResponse = { reloaded: true, count, errors }
    sendJson(res, 200, body)
  }
}

/** `POST /optimize`。 */
export function optimizeHandler(deps: RouteDeps) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    void handleOptimize(deps, req, res).catch((error: unknown) => {
      if (!canRespond(res)) return
      sendError(res, 'E_INTERNAL', messageOf(error))
    })
  }
}

/** 处理一次优化请求；异常一律收敛到 `E_INTERNAL`。 */
async function handleOptimize(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (rejectIfNeeded(res, deps.reject(req))) return
  if (req.method !== 'POST') {
    sendError(res, 'E_BAD_REQUEST', '只接受 POST', 405, { allow: 'POST' })
    return
  }

  let raw: Buffer | undefined
  try {
    raw = await readBody(req)
  } catch {
    sendError(res, 'E_BAD_REQUEST', '读取请求体失败')
    return
  }
  if (raw === undefined) {
    // 先挂 destroy 再结束响应：客户端能收到 400，服务端随即停止收包。
    res.once('finish', () => req.destroy())
    sendError(res, 'E_BAD_REQUEST', `请求体超过 ${MAX_BODY_BYTES / 1024} KiB`)
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    sendError(res, 'E_BAD_REQUEST', '请求体不是合法 JSON')
    return
  }

  const config = deps.config()
  const checked = checkOptimizeBody(parsed, config.maxInputChars)
  if (!checked.ok) {
    sendError(res, checked.code, checked.message)
    return
  }
  const request = checked.value
  const language = pickLanguage(req.headers['accept-language'])
  const prompt = buildPrompt(request, config, language, deps.templates())
  if (!prompt.ok) {
    sendError(res, prompt.code, prompt.message)
    return
  }

  const llm = deps.llm()
  if (llm === undefined) {
    sendError(res, 'E_NO_MODEL', '宿主没有可用的 llm 服务')
    return
  }
  const route = resolveModelRoute(config, deps.defaultModel()?.currentSelection())
  if (route === undefined) {
    sendError(res, 'E_NO_MODEL', '未配置可用模型')
    return
  }
  if (config.modelOverride !== null && llm.resolveModelInfo !== undefined) {
    try {
      await llm.resolveModelInfo(route.provider, route.model)
    } catch {
      sendError(res, 'E_NO_MODEL', '配置的模型不可用')
      return
    }
  }

  const requestId = createRequestId()
  const templateId = prompt.templateId
  const controller = new AbortController()
  let finished = false
  // 监听响应关闭而不是请求关闭：Node 在请求体读完时就触发 req 'close'，
  // 用它判断客户端断开会把每个请求刚发出就中止。
  res.on('close', () => {
    if (!finished) controller.abort()
  })

  const startedAt = Date.now()
  let chunks: AsyncIterable<LlmStreamChunk>
  try {
    chunks = llm.stream({
      provider: route.provider,
      model: route.model,
      messages: prompt.messages,
      system: prompt.system,
      signal: controller.signal,
    })
  } catch (error) {
    sendError(res, 'E_MODEL_FAILED', messageOf(error))
    return
  }

  if (request.stream) {
    streamResponse({
      res,
      chunks,
      requestId,
      templateId,
      mode: request.mode,
      route,
      startedAt,
      controller,
      markFinished: () => {
        finished = true
      },
    })
    return
  }

  let text = ''
  let usage: SseDone['usage']
  let failure: { code: string; message: string } | undefined
  try {
    for await (const chunk of chunks) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage !== undefined) usage = chunk.usage
      else if (chunk.type === 'finish') failure = failureOf(chunk)
    }
  } catch (error) {
    failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
  }
  finished = true
  if (failure !== undefined) {
    if (controller.signal.aborted) return
    sendError(res, failure.code === 'E_ABORTED' ? 'E_ABORTED' : 'E_MODEL_FAILED', failure.message)
    return
  }
  const body = {
    requestId,
    templateId,
    mode: request.mode,
    text,
    durationMs: Date.now() - startedAt,
    model: route,
    ...(usage === undefined ? {} : { usage }),
  }
  sendJson(res, 200, body)
}

/** 等 `drain`；`close` 先到或超时也返回，避免断开的连接把写侧挂死。 */
function onceDrain(res: ServerResponse): Promise<void> {
  if (res.destroyed || res.writableEnded) return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      res.off('drain', done)
      res.off('close', done)
      resolve()
    }
    const timer = setTimeout(done, DRAIN_TIMEOUT_MS)
    timer.unref()
    res.once('drain', done)
    res.once('close', done)
  })
}

/** 写一段原始内容并处理背压：慢读客户端不会把整段输出堆在内存里。 */
async function writeChunk(res: ServerResponse, chunk: string): Promise<void> {
  if (res.write(chunk)) return
  await onceDrain(res)
}

/** 写一帧 SSE 并处理背压。 */
async function writeFrame(res: ServerResponse, payload: string): Promise<void> {
  await writeChunk(res, payload)
}

/** 把宿主流写成 SSE；`done` 与 `error` 互斥且只发一次。 */
function streamResponse(input: {
  res: ServerResponse
  chunks: AsyncIterable<LlmStreamChunk>
  requestId: string
  templateId: string
  mode: OptimizeMode
  route: ModelRoute
  startedAt: number
  controller: AbortController
  markFinished: () => void
}): void {
  const { res, chunks, requestId, templateId, mode, route, startedAt, controller } = input
  if (!canRespond(res)) return
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })
  const start: SseStart = { requestId, templateId, mode, model: route }
  const keepAlive = setInterval(() => {
    if (res.writableEnded) return
    void writeChunk(res, ': keep-alive\n\n')
  }, KEEP_ALIVE_MS)
  // 长连接不应单独撑住进程退出。
  keepAlive.unref()
  const cleanup = (): void => {
    clearInterval(keepAlive)
    input.markFinished()
    if (!res.writableEnded) res.end()
  }

  void (async () => {
    let text = ''
    let usage: SseDone['usage']
    let failure: { code: string; message: string } | undefined
    await writeFrame(res, frame('start', start))
    try {
      for await (const chunk of chunks) {
        if (controller.signal.aborted || res.writableEnded) break
        if (
          chunk.type === 'text-delta' &&
          typeof chunk.text === 'string' &&
          chunk.text.length > 0
        ) {
          text += chunk.text
          await writeFrame(res, frame('delta', { requestId, text: chunk.text }))
        } else if (chunk.type === 'usage' && chunk.usage !== undefined) usage = chunk.usage
        else if (chunk.type === 'finish') failure = failureOf(chunk)
      }
    } catch (error) {
      failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
    }
    if (controller.signal.aborted) {
      cleanup()
      return
    }
    if (failure !== undefined) {
      const code: ErrorCode = failure.code === 'E_ABORTED' ? 'E_ABORTED' : 'E_MODEL_FAILED'
      const error: SseError = {
        requestId,
        code,
        message: failure.message,
        retryable: ERROR_RETRYABLE[code],
      }
      await writeFrame(res, frame('error', error))
      cleanup()
      return
    }
    const done: SseDone = {
      requestId,
      text,
      durationMs: Date.now() - startedAt,
      ...(usage === undefined ? {} : { usage }),
    }
    await writeFrame(res, frame('done', done))
    cleanup()
  })()
}

/** 把宿主 `finish` 分块解释成失败信息；正常结束返回 undefined。 */
function failureOf(chunk: LlmStreamChunk): { code: string; message: string } | undefined {
  const kind = chunk.reason?.kind
  if (kind !== 'error' && kind !== 'aborted') return undefined
  return {
    code: kind === 'aborted' ? 'E_ABORTED' : 'E_MODEL_FAILED',
    message: chunk.reason?.failure?.message ?? '模型调用失败',
  }
}

/** 从任意异常里取可读信息。 */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
