/**
 * `POST /optimize` 的请求校验与模型解析。
 *
 * 与 HTTP 无关，便于单测：路由层只负责读写 socket。
 */

import { randomBytes } from 'node:crypto'

import type { ErrorCode, ModelRoute, OptimizeMode } from '../shared/api.ts'
import { MAX_DIRECTION_CHARS, MAX_RENDERED_BYTES, OPTIMIZE_MODES } from '../shared/api.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { charCount } from '../shared/text.ts'
import type { TemplateLibrary } from './template-library.ts'
import { renderPrompt, templateValues, type LlmMessage } from './templates.ts'

/** 校验通过的请求。 */
export interface CheckedRequest {
  readonly prompt: string
  readonly mode: OptimizeMode
  readonly templateId?: string
  readonly direction: string
  readonly stream: boolean
}

/** 校验结果。 */
export type RequestCheck =
  | { readonly ok: true; readonly value: CheckedRequest }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string }

/** 校验 `/optimize` 请求体。 */
export function checkOptimizeBody(input: unknown, maxInputChars: number): RequestCheck {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'E_BAD_REQUEST', message: '请求体必须是 JSON 对象' }
  }
  const body = input as Record<string, unknown>
  if (typeof body.prompt !== 'string') {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'prompt 必须是非空字符串' }
  }
  const prompt = body.prompt
  if (prompt.trim().length === 0) {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'prompt 不能为空或仅空白' }
  }
  if (typeof body.mode !== 'string' || !OPTIMIZE_MODES.includes(body.mode as OptimizeMode)) {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'mode 必须是 user / system / iterate' }
  }
  const mode = body.mode as OptimizeMode
  const templateId = body.templateId
  if (templateId !== undefined && (typeof templateId !== 'string' || templateId.length === 0)) {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'templateId 必须是非空字符串' }
  }
  const direction = body.direction
  if (direction !== undefined && typeof direction !== 'string') {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'direction 必须是字符串' }
  }
  const directionText = typeof direction === 'string' ? direction.trim() : ''
  if (mode === 'iterate' && directionText.length === 0) {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'iterate 模式的 direction 必填' }
  }
  // 长度放在参数校验之后（`04-api.md` §6：鉴权 > 参数 > 长度），并按 trim 后计数
  // （`04-api.md` §4.1、`07-security-nfr.md` §3）。
  if (charCount(prompt.trim()) > maxInputChars) {
    return { ok: false, code: 'E_TOO_LONG', message: `prompt 超过 ${maxInputChars} 字符上限` }
  }
  if (charCount(directionText) > MAX_DIRECTION_CHARS) {
    return {
      ok: false,
      code: 'E_BAD_REQUEST',
      message: `direction 超过 ${MAX_DIRECTION_CHARS} 字符上限`,
    }
  }
  const stream = body.stream
  if (stream !== undefined && typeof stream !== 'boolean') {
    return { ok: false, code: 'E_BAD_REQUEST', message: 'stream 必须是布尔值' }
  }
  const value: CheckedRequest = {
    prompt,
    mode,
    direction: directionText,
    stream: stream ?? true,
    ...(typeof templateId === 'string' ? { templateId } : {}),
  }
  return { ok: true, value }
}

/** 解析 `provider/model` 形式的模型覆盖；非法返回 undefined。 */
export function parseModelOverride(value: unknown): ModelRoute | undefined {
  if (typeof value !== 'string') return undefined
  const at = value.indexOf('/')
  if (at <= 0 || at === value.length - 1) return undefined
  return { provider: value.slice(0, at), model: value.slice(at + 1) }
}

/** 决定本次请求用的模型路由；配置了覆盖时只认覆盖，非法覆盖视为无可用模型。 */
export function resolveModelRoute(
  config: PromptOptimizerConfig,
  selection: ModelRoute | undefined,
): ModelRoute | undefined {
  if (config.modelOverride === null) return selection
  return parseModelOverride(config.modelOverride)
}

/** 渲染结果或长度检查失败。 */
export type RenderOutcome =
  | {
      readonly ok: true
      readonly system: string
      readonly messages: readonly LlmMessage[]
      /** 实际命中的模板 id；调用方不再二次解析。 */
      readonly templateId: string
    }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string }

/** 解析模板并渲染消息。 */
export function buildPrompt(
  request: CheckedRequest,
  config: PromptOptimizerConfig,
  language: 'zh' | 'en',
  templates: TemplateLibrary,
): RenderOutcome {
  const template = templates.resolve(request.templateId, request.mode, config.defaultTemplateId)
  if (template === undefined) {
    const requested = request.templateId ?? config.defaultTemplateId
    return {
      ok: false,
      code: 'E_BAD_REQUEST',
      message: `模板不存在或与模式不匹配：${requested}`,
    }
  }
  const rendered = renderPrompt(
    template,
    language,
    templateValues(request.mode, request.prompt, request.direction),
  )
  if (rendered.bytes > MAX_RENDERED_BYTES) {
    return { ok: false, code: 'E_TOO_LONG', message: '渲染后的消息超过 128 KiB 上限' }
  }
  return {
    ok: true,
    system: rendered.system,
    messages: rendered.messages,
    templateId: template.id,
  }
}

/** 26 位 base32 请求 id。 */
export function createRequestId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  const bytes = randomBytes(26)
  let out = ''
  for (const byte of bytes) out += alphabet[byte % 32]
  return `req_${out}`
}
