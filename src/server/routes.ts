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
import { byteCount } from '../shared/text.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { ERROR_RETRYABLE, ERROR_STATUS, messageOf } from '../shared/errors.ts'
import type { AgentDefaultModelLike, LlmLike, LlmStreamChunk } from './host.ts'
import { canRespond, sendJson } from './http.ts'
import { checkOptimizeBody, createRequestId } from './optimize.ts'
import {
  applyChunk,
  collectCompletion,
  isTextDelta,
  prepareOptimize,
  type CompletionState,
} from './pipeline.ts'
import type { TemplateLibrary } from './template-library.ts'
import { pickLanguage } from './templates.ts'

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

/** SSE 单帧上限；超过即终止流并下发 `E_MODEL_FAILED`（`07-security-nfr.md` §3）。 */
const MAX_SSE_FRAME_BYTES = 64 * 1024

/** `/optimize` 只接受 JSON 请求体（`04-api.md` §1；也是 CSRF 约束之一）。 */
const JSON_CONTENT_TYPE = /^application\/json\b/i

/**
 * 统一错误响应；状态码默认取自共享码表，鉴权等动态状态可由调用方覆盖。
 * 鉴权拒绝例外：按宿主约定原样 `writeHead(rejection)` 后结束，不写响应体。
 */
function sendError(
  res: ServerResponse,
  code: ErrorCode,
  message: string,
  extra: {
    status?: number
    headers?: Record<string, string>
    requestId?: string
  } = {},
): void {
  const body: ApiErrorBody = {
    code,
    message,
    ...(extra.requestId === undefined ? {} : { requestId: extra.requestId }),
  }
  sendJson(res, extra.status ?? ERROR_STATUS[code], body, extra.headers ?? {})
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
    sendError(res, 'E_INTERNAL', '鉴权能力不可用', { status: 503 })
    return true
  }
  rejectAuth(res, rejection)
  return true
}

/** 鉴权与方法检查；返回 true 表示响应已结束。三个 handler 共用同一段前置。 */
function preflight(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  method: 'GET' | 'POST',
): boolean {
  if (rejectIfNeeded(res, deps.reject(req))) return true
  if (req.method !== method) {
    sendError(res, 'E_BAD_REQUEST', `只接受 ${method}`, {
      status: 405,
      headers: { allow: method },
    })
    return true
  }
  return false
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
    if (preflight(deps, req, res, 'GET')) return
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
    if (preflight(deps, req, res, 'POST')) return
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
  if (preflight(deps, req, res, 'POST')) return

  // 先定一个请求 id：参数与 JSON 阶段的失败也能带上它，便于和日志对齐。
  let requestId = createRequestId()
  if (!JSON_CONTENT_TYPE.test(req.headers['content-type'] ?? '')) {
    sendError(res, 'E_BAD_REQUEST', '只接受 Content-Type: application/json', { requestId })
    return
  }

  let raw: Buffer | undefined
  try {
    raw = await readBody(req)
  } catch {
    sendError(res, 'E_BAD_REQUEST', '读取请求体失败', { requestId })
    return
  }
  if (raw === undefined) {
    // 先挂 destroy 再结束响应：客户端能收到 400，服务端随即停止收包。
    res.once('finish', () => req.destroy())
    sendError(res, 'E_BAD_REQUEST', `请求体超过 ${MAX_BODY_BYTES / 1024} KiB`, { requestId })
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    sendError(res, 'E_BAD_REQUEST', '请求体不是合法 JSON', { requestId })
    return
  }

  // 一次请求固定一份配置快照：长度判定与模板解析不能落在两次读取上。
  const config = deps.config()
  const checked = checkOptimizeBody(parsed, config.maxInputChars)
  if (!checked.ok) {
    sendError(res, checked.code, checked.message, { requestId })
    return
  }
  const request = checked.value

  // 模板解析、模型解析、覆盖校验都在共用管线里：工具走的是同一段代码。
  const prepared = await prepareOptimize(
    deps,
    config,
    request,
    pickLanguage(req.headers['accept-language']),
  )
  if (!prepared.ok) {
    sendError(res, prepared.code, prepared.message, { requestId })
    return
  }
  requestId = prepared.requestId
  const { templateId, route, llm } = prepared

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
      messages: prepared.messages,
      system: prepared.system,
      signal: controller.signal,
    })
  } catch (error) {
    sendError(res, 'E_MODEL_FAILED', messageOf(error), { requestId })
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

  const collected = await collectCompletion(chunks)
  finished = true
  if (collected.failure !== undefined) {
    if (controller.signal.aborted) return
    sendError(res, collected.failure.code, collected.failure.message, { requestId })
    return
  }
  const body = {
    requestId,
    templateId,
    mode: request.mode,
    text: collected.text,
    durationMs: Date.now() - startedAt,
    model: route,
    ...(collected.usage === undefined ? {} : { usage: collected.usage }),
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
    // 累积走共用的 applyChunk；这里只额外负责「text-delta 写帧」。
    const state: CompletionState = { text: '' }
    try {
      await writeFrame(res, frame('start', start))
      try {
        for await (const chunk of chunks) {
          if (controller.signal.aborted || res.writableEnded) break
          applyChunk(state, chunk)
          if (isTextDelta(chunk) && chunk.text.length > 0) {
            const payload = frame('delta', { requestId, text: chunk.text })
            if (byteCount(payload) > MAX_SSE_FRAME_BYTES) {
              state.failure = {
                code: 'E_MODEL_FAILED',
                message: `单帧输出超过 ${String(MAX_SSE_FRAME_BYTES)} 字节上限`,
              }
              break
            }
            await writeFrame(res, payload)
          }
        }
      } catch (error) {
        state.failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
      }
      if (controller.signal.aborted) return
      if (state.failure !== undefined) {
        const code: ErrorCode = state.failure.code
        const error: SseError = {
          requestId,
          code,
          message: state.failure.message,
          retryable: ERROR_RETRYABLE[code],
        }
        await writeFrame(res, frame('error', error))
        return
      }
      const done: SseDone = {
        requestId,
        text: state.text,
        durationMs: Date.now() - startedAt,
        ...(state.usage === undefined ? {} : { usage: state.usage }),
      }
      await writeFrame(res, frame('done', done))
    } catch (error) {
      // 写侧异常（含 start/done 帧）不能把 Promise 悬空：能写就补一帧错误。
      if (!controller.signal.aborted && canRespond(res)) {
        const code: ErrorCode = 'E_INTERNAL'
        const errorFrame: SseError = {
          requestId,
          code,
          message: messageOf(error),
          retryable: ERROR_RETRYABLE[code],
        }
        try {
          await writeFrame(res, frame('error', errorFrame))
        } catch {
          // 连接已断，交给 finally 收尾。
        }
      }
    } finally {
      cleanup()
    }
  })()
}
