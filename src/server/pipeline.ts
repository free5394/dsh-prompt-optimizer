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
import {
  buildPrompt,
  createRequestId,
  resolveModelRoute,
  resolveReasoningEffort,
  type CheckedRequest,
} from './optimize.ts'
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
interface PreparedOptimize {
  readonly ok: true
  readonly requestId: string
  /** 实际命中的模板 id。 */
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly route: ModelRoute
  /** 本次请求使用的推理等级；缺省由模型默认决定。 */
  readonly reasoningEffort?: string
  readonly llm: LlmLike
  readonly system: string
  readonly messages: readonly LlmMessage[]
}

/** 管线错误：错误码与文案与 HTTP 错误体同源，两侧共用一个形状。 */
interface OptimizeError {
  readonly code: ErrorCode
  readonly message: string
}

/** 管线失败。 */
interface OptimizeFailure extends OptimizeError {
  readonly ok: false
}

/** 模板/模型解析结果。 */
type PrepareOutcome = PreparedOptimize | OptimizeFailure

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
  source: 'http' | 'tool',
): Promise<PrepareOutcome> {
  const prompt = buildPrompt(request, config, language, deps.templates())
  if (!prompt.ok) return prompt

  const llm = deps.llm()
  if (llm === undefined) {
    return { ok: false, code: 'E_NO_MODEL', message: '宿主没有可用的 llm 服务' }
  }
  // 会话模型只由浏览器侧透传；工具来源不读它，只认配置与宿主默认。
  const sessionModel = source === 'http' ? request.sessionModel : undefined
  const fallback = deps.defaultModel()?.currentSelection()
  const route = resolveModelRoute(config, sessionModel, fallback)
  if (route === undefined) {
    return { ok: false, code: 'E_NO_MODEL', message: '未配置可用模型' }
  }
  const reasoningEffort = resolveReasoningEffort(
    config,
    source === 'http' ? request.reasoningEffort : undefined,
    sessionModel,
    fallback,
  )
  if (config.modelOverride !== null && llm.resolveModelInfo !== undefined) {
    try {
      const info = await llm.resolveModelInfo(route.provider, route.model)
      if (reasoningEffort !== undefined && effortSupport(info, reasoningEffort) === 'unsupported') {
        return { ok: false, code: 'E_NO_MODEL', message: '配置的推理等级不可用' }
      }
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
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    llm,
    system: prompt.system,
    messages: prompt.messages,
  }
}

/**
 * 推理等级的可用性三态：`'unknown'` 表示宿主没有声明等级清单。
 *
 * 空数组与缺失都表示「未声明」（`04-api.md` §5.3：宿主无法枚举时为空数组），
 * 此时无法判断等级是否可用，放行交给 `llm.stream` 自行裁决；只有宿主明确
 * 列出了等级却命中不到，才判定为不支持。
 */
export type EffortSupport = 'supported' | 'unsupported' | 'unknown'

/** 判定模型的推理等级可用性；未声明等级清单时返回 `'unknown'`。 */
export function effortSupport(
  info: { readonly reasoning?: { readonly efforts?: readonly { readonly id: string }[] } },
  effort: string,
): EffortSupport {
  const efforts = info.reasoning?.efforts
  if (efforts === undefined || efforts.length === 0) return 'unknown'
  return efforts.some((item) => item.id === effort) ? 'supported' : 'unsupported'
}

/** 聚合后的文本与用量。 */
interface CollectedCompletion {
  readonly text: string
  readonly usage?: { readonly inputTokens?: number; readonly outputTokens?: number }
  /** 流内失败；正常结束为 undefined。 */
  readonly failure?: OptimizeError
}

/**
 * 流式累积状态：把分块一块一块喂进来的可变容器。
 *
 * `collectCompletion` 与 `routes.ts` 的 `streamResponse` 共用 `applyChunk`，
 * 两处不再各写一份 `text-delta` / `usage` / `finish` 的判定。
 */
export interface CompletionState {
  text: string
  usage?: CollectedCompletion['usage']
  failure?: OptimizeError
}

/** 判断分块是否携带文本增量；聚合与写帧都要用，避免各写一份谓词。 */
export function isTextDelta(chunk: LlmStreamChunk): chunk is LlmStreamChunk & { text: string } {
  return chunk.type === 'text-delta' && typeof chunk.text === 'string'
}

/** 把单个分块并入累积状态（原地修改）；未知类型忽略。 */
export function applyChunk(state: CompletionState, chunk: LlmStreamChunk): void {
  if (isTextDelta(chunk)) state.text += chunk.text
  else if (chunk.type === 'usage' && chunk.usage !== undefined) state.usage = chunk.usage
  else if (chunk.type === 'finish') state.failure = failureOf(chunk)
}

/**
 * 把宿主流聚合成一次完整结果：文本、用量、失败。
 *
 * 一次性 HTTP 响应与工具调用共用；流式响应自己逐帧转发，但累积同样走 `applyChunk`。
 */
export async function collectCompletion(
  chunks: AsyncIterable<LlmStreamChunk>,
): Promise<CollectedCompletion> {
  const state: CompletionState = { text: '' }
  try {
    for await (const chunk of chunks) applyChunk(state, chunk)
  } catch (error) {
    state.failure = { code: 'E_MODEL_FAILED', message: messageOf(error) }
  }
  return {
    text: state.text,
    ...(state.usage === undefined ? {} : { usage: state.usage }),
    ...(state.failure === undefined ? {} : { failure: state.failure }),
  }
}

/** 把宿主 `finish` 分块解释成失败信息；正常结束返回 undefined。 */
function failureOf(chunk: LlmStreamChunk): OptimizeError | undefined {
  const kind = chunk.reason?.kind
  if (kind !== 'error' && kind !== 'aborted') return undefined
  return {
    code: kind === 'aborted' ? 'E_ABORTED' : 'E_MODEL_FAILED',
    message: chunk.reason?.failure?.message ?? '模型调用失败',
  }
}
