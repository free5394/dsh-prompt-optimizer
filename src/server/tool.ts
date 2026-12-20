/**
 * 模型工具 `optimize_prompt` 的纯逻辑部分。
 *
 * 这个文件**不 import 任何宿主运行时包**（只用 `import type`），因此可以在没有
 * 宿主的环境里直接单测；宿主适配（`defineTool` / `HarnessError`）在
 * `tool-host.ts` 里，只有它依赖 `@deepseek-ai/dsh-tools` 与 `@deepseek-ai/dsh-error`。
 *
 * 与卡片（`POST /dsh-prompt-optimizer/optimize`）共用同一条管线：参数校验
 * `checkOptimizeBody`、模板与模型解析 `prepareOptimize`、文本聚合 `collectCompletion`
 * 都来自 `optimize.ts` / `pipeline.ts`。契约见 `docs/spec/04-api.md` §7。
 */

import type { ObjectValueSchemaSpec, ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'

import { OPTIMIZE_MODES, type ErrorCode, type OptimizeMode } from '../shared/api.ts'
import { checkOptimizeBody } from './optimize.ts'
import { collectCompletion, prepareOptimize, type OptimizeDeps } from './pipeline.ts'
import { pickLanguageForPrompt } from './templates.ts'

/** 工具名；与规格 §7.1 一致，测试也按这个名字断言。 */
export const OPTIMIZE_TOOL_NAME = 'optimize_prompt'

/** 工具描述；写明适用与不适用场景，避免模型拿它改写普通对话。 */
export const OPTIMIZE_TOOL_DESCRIPTION =
  '优化一段提示词，返回改写后的完整文本。适用于用户明确要求「优化/改写提示词」的场景；不要用它改写普通对话内容。'

/**
 * 参数 schema。
 *
 * 宿主 DSL 没有 `minLength` / `maxLength`，长度上限由 `checkOptimizeBody`
 * 在执行期兜住（与 HTTP 同一份判断）；参数根是隐式开放对象，无法声明
 * `additionalProperties: false`，多余字段按 HTTP 的处理方式忽略。
 */
export const OPTIMIZE_PARAMETERS = {
  prompt: { type: 'string', required: true, description: '要优化的原始提示词' },
  mode: {
    type: 'string',
    enum: OPTIMIZE_MODES,
    required: true,
    description: 'user 面向用户、system 面向系统提示、iterate 在已有提示上迭代',
  },
  templateId: { type: 'string', description: '指定模板 id；省略时用配置的默认模板' },
  direction: { type: 'string', description: 'iterate 模式的迭代方向，必填，最多 500 字符' },
} as const satisfies ParameterSchemaSpec

/** 输出 schema；`durationMs` 可选，其余三项必填。 */
export const OPTIMIZE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', required: true, description: '改写后的完整提示词正文' },
    templateId: { type: 'string', required: true, description: '本次实际使用的模板 id' },
    mode: {
      type: 'string',
      enum: OPTIMIZE_MODES,
      required: true,
      description: '本次使用的优化模式',
    },
    durationMs: { type: 'number', description: '从校验到文本聚合完成所用的毫秒数' },
  },
  additionalProperties: false,
} as const satisfies ObjectValueSchemaSpec

/** 工具输出值。 */
interface OptimizeToolValue {
  readonly text: string
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly durationMs: number
}

/**
 * 工具的失败。
 *
 * 宿主层把它换成 `HarnessError`（保留 `code`），这样错误码只有一处定义，
 * 纯逻辑测试也不必加载宿主包。
 */
export class ToolFailure extends Error {
  readonly code: ErrorCode

  constructor(message: string, code: ErrorCode) {
    super(message)
    this.name = 'ToolFailure'
    this.code = code
  }
}

/**
 * 跑一次工具调用。
 *
 * `args` 声明为 `unknown`：宿主已经按 schema 校验过一遍，这里再过一次
 * `checkOptimizeBody` 是为了让工具与 HTTP 的错误码、文案完全一致。
 */
export async function runOptimizeTool(
  deps: OptimizeDeps,
  args: unknown,
  signal: AbortSignal,
): Promise<OptimizeToolValue> {
  const startedAt = Date.now()
  if (signal.aborted) throw new ToolFailure('调用已取消', 'E_ABORTED')

  // 一次调用固定一份配置快照：长度判定与模板解析用同一份。
  const config = deps.config()
  // 工具固定一次性调用：stream 恒为 false，校验口径与 HTTP 完全相同。
  const body = { ...(typeof args === 'object' && args !== null ? args : {}), stream: false }
  const checked = checkOptimizeBody(body, config.maxInputChars)
  if (!checked.ok) throw new ToolFailure(checked.message, checked.code)

  // 工具拿不到 Accept-Language，按待优化正文判断模板语言。
  const prepared = await prepareOptimize(
    deps,
    config,
    checked.value,
    pickLanguageForPrompt(checked.value.prompt),
    'tool',
  )
  if (!prepared.ok) throw new ToolFailure(prepared.message, prepared.code)

  // 宿主取消要能穿透到模型调用：转发 signal，而不是只检查一次。
  const abort = new AbortController()
  const forward = (): void => abort.abort()
  signal.addEventListener('abort', forward, { once: true })
  try {
    const collected = await collectCompletion(
      prepared.llm.stream({
        provider: prepared.route.provider,
        model: prepared.route.model,
        ...(prepared.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: prepared.reasoningEffort }),
        messages: prepared.messages,
        system: prepared.system,
        signal: abort.signal,
      }),
    )
    if (signal.aborted) throw new ToolFailure('调用已取消', 'E_ABORTED')
    if (collected.failure !== undefined) {
      throw new ToolFailure(collected.failure.message, collected.failure.code)
    }
    return {
      text: collected.text,
      templateId: prepared.templateId,
      mode: prepared.mode,
      durationMs: Date.now() - startedAt,
    }
  } finally {
    signal.removeEventListener('abort', forward)
  }
}

/** 把输出渲染成模型可见内容：纯文本直出，不包代码块、不追加解释。 */
export function renderOptimizeTool(value: {
  readonly text: string
}): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: value.text }]
}
