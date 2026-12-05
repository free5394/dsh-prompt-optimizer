/**
 * 优化管线：HTTP `/optimize` 与模型工具 `optimize_prompt` 共用的那一段。
 *
 * 分工：
 * - 参数校验在 `optimize.ts`（`checkOptimizeBody`），两侧都调用同一个函数；
 * - 这里只做校验之后的模板解析、模型解析与文本聚合；
 * - 流式转发只属于 HTTP，留在 `routes.ts`。
 *
 * 之所以把这段单独成文件，是为了让「卡片」和「工具」走同一条路径：任何一侧
 * 单独改模板解析或模型解析，都会在另一侧的测试里暴露。
 */

import type { ErrorCode, ModelRoute, OptimizeMode, TemplateLanguage } from '../shared/api.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { messageOf } from '../shared/errors.ts'
import type { AgentDefaultModelLike, LlmLike, LlmStreamChunk } from './host.ts'
import { buildPrompt, createRequestId, resolveModelRoute, type CheckedRequest } from './optimize.ts'
import type { TemplateLibrary } from './template-library.ts'
import type { LlmMessage } from './templates.ts'

/** 管线依赖；与 `RouteDeps` 的同名成员同源，由插件入口注入同一组闭包。 */
export interface OptimizeDeps {
  /** 每次调用现取配置快照。 */
  config(): PromptOptimizerConfig
  /** 模板库；内置模板 + 用户模板目录的合并视图。 */
  templates(): TemplateLibrary
  llm(): LlmLike | undefined
  defaultModel(): AgentDefaultModelLike | undefined
}

/** 走到「可以调模型」这一步的结果。 */
export interface PreparedOptimize {
  readonly ok: true
  readonly requestId: string
  /** 实际命中的模板 id。 */
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly route: ModelRoute
  readonly llm: LlmLike
  readonly system: string
  readonly messages: readonly LlmMessage[]
}

/** 管线错误：错误码与文案与 HTTP 错误体同源，两侧共用一个形状。 */
export interface OptimizeError {
  readonly code: ErrorCode
  readonly message: string
}

/** 管线失败。 */
export interface OptimizeFailure extends OptimizeError {
  readonly ok: false
}

/** 模板/模型解析结果。 */
export type PrepareOutcome = PreparedOptimize | OptimizeFailure

/**
 * 解析模板与模型，准备一次模型调用。
 *
 * `config` 由调用方读取后传入，而不是在这里再取一次：一次请求只认一份配置
 * 快照，长度判定与模板解析不会落在两次读取上。
 *
 * 顺序与 `04-api.md` §4.4 一致：模板 → 模型 → 覆盖校验；任一步失败即返回，
 * 一次只报第一个命中的错误。
 */
export async function prepareOptimize(
  deps: OptimizeDeps,
  config: PromptOptimizerConfig,
  request: CheckedRequest,
  language: TemplateLanguage,
): Promise<PrepareOutcome> {
  const prompt = buildPrompt(request, config, language, deps.templates())
  if (!prompt.ok) return prompt

  const llm = deps.llm()
  if (llm === undefined) {
    return { ok: false, code: 'E_NO_MODEL', message: '宿主没有可用的 llm 服务' }
  }
  const route = resolveModelRoute(config, deps.defaultModel()?.currentSelection())
  if (route === undefined) {
    return { ok: false, code: 'E_NO_MODEL', message: '未配置可用模型' }
  }
  if (config.modelOverride !== null && llm.resolveModelInfo !== undefined) {
    try {
      await llm.resolveModelInfo(route.provider, route.model)
    } catch {
      return { ok: false, code: 'E_NO_MODEL', message: '配置的模型不可用' }
    }
  }

  return {
    ok: true,
    requestId: createRequestId(),
    templateId: prompt.templateId,
    mode: request.mode,
    route,
    llm,
    system: prompt.system,
    messages: prompt.messages,
  }
}

/** 聚合后的文本与用量。 */
export interface CollectedText {
  readonly text: string
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
  /** 流内失败；正常结束为 undefined。 */
  readonly failure?: OptimizeError
}

/**
 * 把宿主流聚合成一次完整结果：文本、用量、失败。
 *
 * 一次性 HTTP 响应与工具调用共用；流式响应自己逐帧转发，不走这里。
 */
export async function collectCompletion(
  chunks: AsyncIterable<LlmStreamChunk>,
): Promise<CollectedText> {
  let text = ''
  let usage: CollectedText['usage']
  let failure: CollectedText['failure']
  try {
    for await (const chunk of chunks) {
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage !== undefined) usage = chunk.usage
      else if (chunk.type === 'finish') failure = failureOf(chunk)
    }
  } catch (error) {
    failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
  }
  return {
    text,
    ...(usage === undefined ? {} : { usage }),
    ...(failure === undefined ? {} : { failure }),
  }
}

/** 把宿主 `finish` 分块解释成失败信息；正常结束返回 undefined。 */
export function failureOf(chunk: LlmStreamChunk): OptimizeError | undefined {
  const kind = chunk.reason?.kind
  if (kind !== 'error' && kind !== 'aborted') return undefined
  return {
    code: kind === 'aborted' ? 'E_ABORTED' : 'E_MODEL_FAILED',
    message: chunk.reason?.failure?.message ?? '模型调用失败',
  }
}
