/**
 * `POST /optimize` 的请求校验与模型解析。
 *
 * 与 HTTP 无关，便于单测：路由层只负责读写 socket。
 */

import { randomBytes } from 'node:crypto'

import type { ErrorCode, ModelRoute, OptimizeMode, SessionModel } from '../shared/api.ts'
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
  readonly reasoningEffort?: string
  readonly sessionModel?: SessionModel
}

/** 校验结果。 */
type RequestCheck =
  | { readonly ok: true; readonly value: CheckedRequest }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string }

/** 校验 `/optimize` 请求体。 */
export function checkOptimizeBody(input: unknown, maxInputChars: number): RequestCheck {
  /** 参数类失败的统一形状；文案由各分支给出。 */
  const bad = (message: string): RequestCheck => ({ ok: false, code: 'E_BAD_REQUEST', message })

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return bad('请求体必须是 JSON 对象')
  }
  const body = input as Record<string, unknown>
  if (typeof body.prompt !== 'string') {
    return bad('prompt 必须是非空字符串')
  }
  const prompt = body.prompt
  if (prompt.trim().length === 0) {
    return bad('prompt 不能为空或仅空白')
  }
  if (typeof body.mode !== 'string' || !OPTIMIZE_MODES.includes(body.mode as OptimizeMode)) {
    return bad('mode 必须是 user / system / iterate')
  }
  const mode = body.mode as OptimizeMode
  const templateId = body.templateId
  if (templateId !== undefined && (typeof templateId !== 'string' || templateId.length === 0)) {
    return bad('templateId 必须是非空字符串')
  }
  const direction = body.direction
  if (direction !== undefined && typeof direction !== 'string') {
    return bad('direction 必须是字符串')
  }
  const directionText = typeof direction === 'string' ? direction.trim() : ''
  if (mode === 'iterate' && directionText.length === 0) {
    return bad('iterate 模式的 direction 必填')
  }
  // 长度放在参数校验之后（`04-api.md` §6：鉴权 > 参数 > 长度），并按 trim 后计数
  // （`04-api.md` §4.1、`07-security-nfr.md` §3）。
  if (charCount(prompt.trim()) > maxInputChars) {
    return { ok: false, code: 'E_TOO_LONG', message: `prompt 超过 ${maxInputChars} 字符上限` }
  }
  if (charCount(directionText) > MAX_DIRECTION_CHARS) {
    return bad(`direction 超过 ${MAX_DIRECTION_CHARS} 字符上限`)
  }
  const stream = body.stream
  if (stream !== undefined && typeof stream !== 'boolean') {
    return bad('stream 必须是布尔值')
  }
  // 推理等级与 `sessionModel` 同属客户端透传提示：形状不合法时丢弃（回落配置
  // 或默认模型选择），而不是把请求判成 `E_BAD_REQUEST`（工具路径直接透传
  // 参数，非法值应由服务端忽略——总审核报告 M-1 / M-7）。
  const reasoningEffort = body.reasoningEffort
  // 请求体会话模型是客户端透传的提示而非调用约定：形状不合法时按规格回落
  // 到 `agentDefaultModel.currentSelection()`（04-api §4.1「缺省或非法时回落」），
  // 不返回 `E_BAD_REQUEST`——否则新会话与旧版客户端会被整条拒掉。
  const sessionModel = parseSessionModel(body.sessionModel)
  const value: CheckedRequest = {
    prompt,
    mode,
    direction: directionText,
    stream: stream ?? true,
    ...(typeof templateId === 'string' ? { templateId } : {}),
    ...(typeof reasoningEffort === 'string' && reasoningEffort.length > 0
      ? { reasoningEffort }
      : {}),
    ...(sessionModel === undefined || sessionModel === null ? {} : { sessionModel }),
  }
  return { ok: true, value }
}

/** 解析请求体里的 `sessionModel`；缺省返回 undefined，形状非法返回 null。 */
/** 解析请求体的会话模型；`null` 表示「形状不可用，按未提供处理」。 */
function parseSessionModel(value: unknown): SessionModel | undefined | null {
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  if (typeof body.provider !== 'string' || body.provider.length === 0) return null
  if (typeof body.model !== 'string' || body.model.length === 0) return null
  const effort = body.reasoningEffort
  if (effort !== undefined && (typeof effort !== 'string' || effort.length === 0)) return null
  return {
    provider: body.provider,
    model: body.model,
    ...(typeof effort === 'string' ? { reasoningEffort: effort } : {}),
  }
}

/** 解析 `provider/model` 形式的模型覆盖；非法返回 undefined。 */
export function parseModelOverride(value: unknown): ModelRoute | undefined {
  if (typeof value !== 'string') return undefined
  const at = value.indexOf('/')
  if (at <= 0 || at === value.length - 1) return undefined
  return { provider: value.slice(0, at), model: value.slice(at + 1) }
}

/**
 * 决定本次请求用的模型路由。
 *
 * 优先级：配置覆盖 → 透传的会话模型 → 宿主默认模型。配置了覆盖时只认覆盖，
 * 非法覆盖视为无可用模型，不回退。
 */
export function resolveModelRoute(
  config: PromptOptimizerConfig,
  sessionModel: SessionModel | undefined,
  fallback: ModelRoute | undefined,
): ModelRoute | undefined {
  if (config.modelOverride !== null) return parseModelOverride(config.modelOverride)
  if (sessionModel !== undefined)
    return { provider: sessionModel.provider, model: sessionModel.model }
  return fallback
}

/**
 * 决定本次请求用的推理等级。
 *
 * 使用配置模型时取请求体下发的等级，缺省用配置里的等级；跟随会话默认时取
 * 会话选择里的等级，缺失回落到宿主默认模型的等级。
 */
export function resolveReasoningEffort(
  config: PromptOptimizerConfig,
  requested: string | undefined,
  sessionModel: SessionModel | undefined,
  fallback: SessionModel | undefined,
): string | undefined {
  if (config.modelOverride !== null) return requested ?? config.reasoningEffort ?? undefined
  return sessionModel?.reasoningEffort ?? fallback?.reasoningEffort
}

/** 渲染结果或长度检查失败。 */
type RenderOutcome =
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
    return { ok: false, code: 'E_BAD_REQUEST', message: `模板不存在或与模式不匹配：${requested}` }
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
