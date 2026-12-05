/**
 * 宿主服务的最小形状。
 *
 * 与 `src/index.ts` 的 `HostContext` 同一个取舍：不 import 宿主包，只声明
 * 插件实际调用到的成员。HTTP 路由与模型工具共用这几份声明，避免各写一套。
 */

import type { ModelRoute } from '../shared/api.ts'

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
