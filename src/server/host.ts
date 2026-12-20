/**
 * 宿主服务的最小形状。
 *
 * 与 `src/index.ts` 的 `HostContext` 同一个取舍：不 import 宿主包，只声明
 * 插件实际调用到的成员。HTTP 路由与模型工具共用这几份声明，避免各写一套。
 */

import type { ModelRoute } from '../shared/api.ts'

/** 宿主 provider 路由的显示元数据。 */
export interface LlmProviderInfo {
  readonly id: string
  readonly name: string
}

/** 宿主模型清单里的单条模型。 */
export interface LlmModelInfo {
  readonly id: string
  readonly name: string
}

/** 宿主模型支持的一档推理等级。 */
export interface LlmReasoningEffortInfo {
  readonly id: string
  readonly name: string
}

/** 宿主 `resolveModelInfo` 的返回里本插件读取的部分。 */
export interface LlmResolvedModelInfo {
  readonly reasoning?: {
    readonly efforts: readonly LlmReasoningEffortInfo[]
    readonly defaultEffort?: string
  }
}

/** 宿主 `llm.stream` 的最小形状。 */
export interface LlmStreamOptions {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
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
  resolveModelInfo?(provider: string, model: string): Promise<LlmResolvedModelInfo>
  /** 已注册的 provider 路由清单；宿主未暴露时模型清单走降级。 */
  listProviders?(): readonly LlmProviderInfo[]
  /** 某个 provider 下可发现的模型清单。 */
  listModels?(provider: string): Promise<readonly LlmModelInfo[]>
}

/** 宿主 `agentDefaultModel` 服务。 */
export interface AgentDefaultModelLike {
  currentSelection(): ModelSelection | undefined
}

/** 会话模型选择：provider/model 加可选的推理等级。 */
export interface ModelSelection extends ModelRoute {
  readonly reasoningEffort?: string
}
