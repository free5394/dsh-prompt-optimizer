/**
 * 浏览器端接口调用：模板清单与优化请求。
 *
 * 所有请求都走同源 cookie（`credentials: 'same-origin'`）；服务端返回的
 * 统一错误体在这里转成 {@link ApiFailure}，由卡片映射成界面错误码。
 */

import type {
  ApiErrorBody,
  ErrorCode,
  ModelsResponse,
  OptimizeRequestBody,
  OptimizeResultBody,
  SseDone,
  SseError,
  SseStart,
  TemplatesResponse,
} from '../shared/api.ts'
import { MODELS_PATH, OPTIMIZE_PATH, TEMPLATES_PATH } from '../shared/api.ts'
import { codeForStatus, ERROR_RETRYABLE, isErrorCode } from '../shared/errors.ts'
import { SseParseError, SseParser } from '../shared/sse.ts'

/** 当前界面语言，作为模板正文语言的协商依据。 */
function acceptLanguage(): string {
  if (typeof document === 'undefined') return 'en'
  return document.documentElement.lang || navigator.language || 'zh-CN'
}

/** 接口调用失败；`code` 直接对应界面文案键。 */
export class ApiFailure extends Error {
  readonly code: ErrorCode
  readonly retryable: boolean

  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message)
    this.name = 'ApiFailure'
    this.code = code
    this.retryable = retryable
  }
}

/** 拉取模板清单。 */
export async function fetchTemplates(signal?: AbortSignal): Promise<TemplatesResponse> {
  const response = await fetch(TEMPLATES_PATH, {
    credentials: 'same-origin',
    headers: { 'accept-language': acceptLanguage() },
    signal,
  })
  if (!response.ok) throw await toFailure(response)
  return (await response.json()) as TemplatesResponse
}

/** 拉取模型与推理等级清单。 */
export async function fetchModels(signal?: AbortSignal): Promise<ModelsResponse> {
  const response = await fetch(MODELS_PATH, {
    credentials: 'same-origin',
    headers: { 'accept-language': acceptLanguage() },
    signal,
  })
  if (!response.ok) throw await toFailure(response)
  return (await response.json()) as ModelsResponse
}

/** 流式优化回调。 */
export interface OptimizeHandlers {
  readonly onStart?: (frame: SseStart) => void
  readonly onDelta: (text: string) => void
  readonly onDone: (frame: SseDone) => void
  readonly onError: (frame: SseError) => void
}

/** 发起一次优化；优先 SSE，服务端回 JSON 时按一次性结果处理。 */
export async function runOptimize(
  request: OptimizeRequestBody,
  handlers: OptimizeHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(OPTIMIZE_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      'accept-language': acceptLanguage(),
    },
    body: JSON.stringify(request),
    signal,
  })
  if (!response.ok) throw await toFailure(response)

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/event-stream')) {
    const body = (await response.json()) as OptimizeResultBody
    handlers.onStart?.({
      requestId: body.requestId,
      templateId: body.templateId,
      mode: body.mode,
      model: body.model,
    })
    if (body.text.length > 0) handlers.onDelta(body.text)
    handlers.onDone({ requestId: body.requestId, text: body.text, durationMs: body.durationMs })
    return
  }
  if (response.body === null) throw new ApiFailure('E_INTERNAL', '响应没有可读的流', true)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parser = new SseParser()
  let finished = false
  const dispatch = (frames: ReturnType<SseParser['push']>): void => {
    for (const frame of frames) {
      if (finished) return
      switch (frame.event) {
        case 'start':
          handlers.onStart?.(frame.data)
          break
        case 'delta':
          handlers.onDelta(frame.data.text)
          break
        case 'done':
          finished = true
          handlers.onDone(frame.data)
          break
        case 'error':
          finished = true
          handlers.onError(frame.data)
          break
      }
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      dispatch(parser.push(decoder.decode(value, { stream: true })))
    }
    dispatch(parser.end())
    if (!finished) {
      throw new ApiFailure('E_MODEL_FAILED', '流在 done 之前结束', true)
    }
  } catch (error) {
    if (error instanceof SseParseError) {
      // 帧形状错误属上游输出异常，按规格归 E_MODEL_FAILED。
      throw new ApiFailure('E_MODEL_FAILED', error.message, true)
    }
    throw error
  } finally {
    reader.releaseLock()
  }
}

/** 把非 2xx 响应转成 {@link ApiFailure}。 */
async function toFailure(response: Response): Promise<ApiFailure> {
  let body: Partial<ApiErrorBody> = {}
  try {
    body = (await response.json()) as Partial<ApiErrorBody>
  } catch {
    body = {}
  }
  const code = isErrorCode(body.code) ? body.code : codeForStatus(response.status)
  const message = typeof body.message === 'string' ? body.message : `HTTP ${response.status}`
  return new ApiFailure(code, message, ERROR_RETRYABLE[code])
}
