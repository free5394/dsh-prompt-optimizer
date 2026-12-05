/**
 * 服务端契约探针：只读取宿主服务的存在性与默认值，不调用模型、不改配置。
 *
 * 每条探针都产出可复核的证据字符串（服务方法名、默认值 JSON、模型选择）。
 * 真实结果由 `GET /dsh-prompt-optimizer/probe` 返回，并写回
 * `docs/spikes/host-contract-probes.md`。
 */

import { CONFIG_KEYS, type PromptOptimizerConfig } from '../shared/config.ts'
import { probeResult, type ProbeResult } from '../shared/probes.ts'

/**
 * 探针期望的默认值快照：独立于 `CONFIG_DEFAULTS` 手写一份。
 *
 * 两处共用同一常量时，`expected === actual` 恒成立，默认值漂移就检不出来。
 */
const EXPECTED_DEFAULTS: PromptOptimizerConfig = {
  defaultTemplateId: 'user-basic',
  templateDir: '~/.dsh/prompt-optimizer/templates',
  maxInputChars: 20000,
  stream: true,
  modelOverride: null,
  countdownSeconds: 5,
  autoStart: true,
}

/** 探针读取的宿主句柄；缺服务时对应项为 undefined。 */
export interface ServerProbeInput {
  readonly webServer: unknown
  readonly connection: unknown
  readonly llm: unknown
  readonly llmModels: unknown
  readonly agentDefaultModel: unknown
  readonly tools: unknown
  readonly configDefaults: PromptOptimizerConfig
  readonly configSchema: unknown
}

function methodOf(value: unknown, key: string): ((...args: never[]) => unknown) | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const candidate = (value as Record<string, unknown>)[key]
  return typeof candidate === 'function' ? (candidate as (...args: never[]) => unknown) : undefined
}

/** 把配置对象压成稳定的一行 JSON，便于逐项比对。 */
export function configEvidence(config: PromptOptimizerConfig): string {
  const picked: Record<string, unknown> = {}
  for (const key of CONFIG_KEYS) {
    // schemastery 对 `.default(null)` 的字段在缺省时会省略该键；统一补成 null，
    // 避免「默认值相同但键缺失」被误判为配置漂移。
    picked[key] = key === 'modelOverride' ? (config.modelOverride ?? null) : config[key]
  }
  return JSON.stringify(picked)
}

/** 运行全部服务端探针。 */
export function runServerProbes(input: ServerProbeInput): ProbeResult[] {
  const results: ProbeResult[] = []

  results.push(
    methodOf(input.webServer, 'register')
      ? probeResult('webServer.register', 'pass', 'ctx.webServer.register 为函数')
      : probeResult('webServer.register', 'fail', 'ctx.webServer 或 register 不存在'),
  )

  results.push(
    methodOf(input.connection, 'requestRejection')
      ? probeResult('connection.requestRejection', 'pass', 'ctx.connection.requestRejection 为函数')
      : probeResult(
          'connection.requestRejection',
          'fail',
          'ctx.connection 或 requestRejection 不存在',
        ),
  )

  const stream = methodOf(input.llm, 'stream')
  results.push(
    stream
      ? probeResult('llm.stream', 'pass', 'ctx.llm.stream 为函数')
      : probeResult('llm.stream', 'fail', 'ctx.llm 或 stream 不存在'),
  )

  results.push(
    input.llmModels === undefined
      ? probeResult('llmModels', 'fail', '宿主未暴露 llmModels 服务；降级为 ctx.llm 路由')
      : probeResult('llmModels', 'pass', `llmModels 存在：${typeof input.llmModels}`),
  )

  const currentSelection = methodOf(input.agentDefaultModel, 'currentSelection')
  if (!currentSelection) {
    results.push(
      probeResult(
        'agentDefaultModel.currentSelection',
        'fail',
        'ctx.agentDefaultModel 或 currentSelection 不存在',
      ),
    )
  } else {
    try {
      // 必须通过属性调用：`currentSelection` 依赖 `this`，解构后调用会丢上下文。
      const selection = (
        input.agentDefaultModel as { currentSelection: () => unknown }
      ).currentSelection()
      results.push(
        probeResult(
          'agentDefaultModel.currentSelection',
          'pass',
          `返回 ${JSON.stringify(selection)}`,
        ),
      )
    } catch (error) {
      results.push(
        probeResult(
          'agentDefaultModel.currentSelection',
          'fail',
          `调用抛错：${error instanceof Error ? error.message : String(error)}`,
        ),
      )
    }
  }

  results.push(
    methodOf(input.tools, 'register')
      ? probeResult('tools.register', 'pass', 'ctx.tools.register 为函数')
      : probeResult('tools.register', 'fail', 'ctx.tools 或 register 不存在'),
  )

  const expected = configEvidence(EXPECTED_DEFAULTS)
  const actual = configEvidence(input.configDefaults)
  // schemastery 的 Schema 是可调用对象（`typeof === 'function'`），不能只按
  // 普通对象判断。
  const schemaIsObjectLike =
    input.configSchema !== null &&
    (typeof input.configSchema === 'object' || typeof input.configSchema === 'function')
  const schemaLooksRight =
    schemaIsObjectLike &&
    'uid' in (input.configSchema as object) &&
    'meta' in (input.configSchema as object)
  results.push(
    probeResult(
      'schemastery.Config',
      schemaLooksRight && expected === actual ? 'pass' : 'fail',
      schemaLooksRight
        ? `schema.uid=${String((input.configSchema as { uid: unknown }).uid)}；默认值 ${actual}`
        : `Config 不是 schemastery schema；默认值 ${actual}`,
    ),
  )

  return results
}
