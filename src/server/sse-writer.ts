/**
 * SSE 写侧：把宿主流逐帧写进 `ServerResponse`。
 *
 * 只负责传输——帧形、心跳、背压、单帧上限与收尾；「这次优化怎么跑」留在
 * `routes.ts` 的编排里。`docs/spec/04-api.md` §5 与 `07-security-nfr.md` §3
 * 约束了帧序与单帧上限。
 */

import type { ServerResponse } from 'node:http'

import type {
  ErrorCode,
  ModelRoute,
  OptimizeMode,
  SseDone,
  SseError,
  SseStart,
} from '../shared/api.ts'
import { byteCount } from '../shared/text.ts'
import { ERROR_RETRYABLE, messageOf } from '../shared/errors.ts'
import type { LlmStreamChunk } from './host.ts'
import { canRespond } from './http.ts'
import { applyChunk, isTextDelta, type CompletionState } from './pipeline.ts'

/** SSE `keep-alive` 注释间隔。 */
export const KEEP_ALIVE_MS = 15_000

/**
 * 等 `drain` 的保底时长；连接半死时不让写侧永久挂起。
 *
 * 导出是为了让测试在「永远不 drain」的响应上把等待压到毫秒级，而不是真的等 15 秒。
 */
export const DRAIN_TIMEOUT_MS = 15_000

/** SSE 单帧上限；超过即终止流并下发 `E_MODEL_FAILED`（`07-security-nfr.md` §3）。 */
export const MAX_SSE_FRAME_BYTES = 64 * 1024

/** 一条 SSE 帧。 */
export function frame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** 一帧 `error` 事件的载荷。 */
export function sseError(requestId: string, code: ErrorCode, message: string): SseError {
  return { requestId, code, message, retryable: ERROR_RETRYABLE[code] }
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

/** 一次流式响应的输入。 */
export interface SseWriteInput {
  readonly res: ServerResponse
  readonly chunks: AsyncIterable<LlmStreamChunk>
  readonly requestId: string
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly route: ModelRoute
  readonly startedAt: number
  readonly controller: AbortController
  /** 收尾回调：在响应结束前调用一次，让编排侧把 `finished` 置真。 */
  readonly markFinished: () => void
  /**
   * keep-alive 注释帧间隔；缺省 {@link KEEP_ALIVE_MS}。
   *
   * 仅供测试压到毫秒级，生产不传：真实间隔由 `07-security-nfr.md` 规定为 15 秒。
   */
  readonly keepAliveMs?: number
}

/** 把宿主流写成 SSE；`done` 与 `error` 互斥且只发一次。 */
export function writeSseStream(input: SseWriteInput): void {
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
  }, input.keepAliveMs ?? KEEP_ALIVE_MS)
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
      await writeChunk(res, frame('start', start))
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
            await writeChunk(res, payload)
          }
        }
      } catch (error) {
        state.failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
      }
      if (controller.signal.aborted) return
      if (state.failure !== undefined) {
        const error = sseError(requestId, state.failure.code, state.failure.message)
        await writeChunk(res, frame('error', error))
        return
      }
      const done: SseDone = {
        requestId,
        text: state.text,
        durationMs: Date.now() - startedAt,
        ...(state.usage === undefined ? {} : { usage: state.usage }),
      }
      await writeChunk(res, frame('done', done))
    } catch (error) {
      // 写侧异常（含 start/done 帧）不能把 Promise 悬空：能写就补一帧错误。
      if (!controller.signal.aborted && canRespond(res)) {
        try {
          await writeChunk(res, frame('error', sseError(requestId, 'E_INTERNAL', messageOf(error))))
        } catch {
          // 连接已断，交给 finally 收尾。
        }
      }
    } finally {
      cleanup()
    }
  })()
}
