/**
 * `optimize_prompt` 工具测试。
 *
 * 只测纯逻辑（`tool.ts`）：契约常量、成功路径（含 iterate）、失败路径
 * （参数 / 模板 / 模型 / 取消）。宿主适配（`defineTool` + `HarnessError`）在
 * `tool-host.ts`，那一层只做形态转换，由类型检查覆盖，不在单测里加载宿主包。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import type { LlmStreamChunk, LlmStreamOptions } from '../src/server/host.ts'
import type { OptimizeDeps } from '../src/server/pipeline.ts'
import {
  OPTIMIZE_OUTPUT_SCHEMA,
  OPTIMIZE_PARAMETERS,
  OPTIMIZE_TOOL_DESCRIPTION,
  OPTIMIZE_TOOL_NAME,
  ToolFailure,
  renderOptimizeTool,
  runOptimizeTool,
} from '../src/server/tool.ts'

const CONFIG: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

/** 目录不存在时按空目录处理，只留内置模板。 */
const MISSING_TEMPLATE_DIR = mkdtempSync(join(tmpdir(), 'dsh-po-tool-'))
rmSync(MISSING_TEMPLATE_DIR, { recursive: true, force: true })
const TEMPLATES = createTemplateLibrary({ dir: MISSING_TEMPLATE_DIR })

/** 固定模型选择，避免依赖宿主。 */
const ROUTE = { provider: 'deepseek', model: 'deepseek-chat' }

interface DepsOverrides {
  config?: Partial<PromptOptimizerConfig>
  llm?: OptimizeDeps['llm']
  defaultModel?: OptimizeDeps['defaultModel']
}

/** 把字符串序列变成宿主流分块。 */
function streamOf(
  _options: LlmStreamOptions,
  pieces: readonly string[],
): AsyncIterable<LlmStreamChunk> {
  return (async function* () {
    for (const piece of pieces) yield { type: 'text-delta', text: piece }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })()
}

/** 造一组工具依赖；默认带可用 llm 与默认模型。 */
function deps(overrides: DepsOverrides = {}): OptimizeDeps {
  const config: PromptOptimizerConfig = { ...CONFIG, ...overrides.config }
  return {
    config: () => config,
    templates: () => TEMPLATES,
    llm: overrides.llm ?? (() => ({ stream: (options) => streamOf(options, ['优化后的正文']) })),
    defaultModel: overrides.defaultModel ?? (() => ({ currentSelection: () => ROUTE })),
  }
}

const LIVE = new AbortController().signal

describe('optimize_prompt 契约', () => {
  it('名字与描述符合规格 §7.1', () => {
    assert.equal(OPTIMIZE_TOOL_NAME, 'optimize_prompt')
    assert.equal(
      OPTIMIZE_TOOL_DESCRIPTION,
      '优化一段提示词，返回改写后的完整文本。适用于用户明确要求「优化/改写提示词」的场景；不要用它改写普通对话内容。',
    )
  })

  it('参数 schema 声明 4 个字段，prompt / mode 必填', () => {
    assert.deepEqual(Object.keys(OPTIMIZE_PARAMETERS).sort(), [
      'direction',
      'mode',
      'prompt',
      'templateId',
    ])
    const prompt = OPTIMIZE_PARAMETERS.prompt as { type?: string; required?: true }
    const mode = OPTIMIZE_PARAMETERS.mode as {
      type?: string
      enum?: readonly string[]
      required?: true
    }
    const direction = OPTIMIZE_PARAMETERS.direction as { type?: string }
    const templateId = OPTIMIZE_PARAMETERS.templateId as { type?: string }
    assert.equal(prompt.type, 'string')
    assert.equal(prompt.required, true)
    assert.equal(mode.type, 'string')
    assert.equal(mode.required, true)
    assert.deepEqual(mode.enum, ['user', 'system', 'iterate'])
    assert.equal(direction.type, 'string')
    assert.equal(templateId.type, 'string')
  })

  it('输出 schema 声明 text / templateId / mode 必填，durationMs 可选', () => {
    assert.equal(OPTIMIZE_OUTPUT_SCHEMA.type, 'object')
    assert.equal(OPTIMIZE_OUTPUT_SCHEMA.additionalProperties, false)
    const properties = OPTIMIZE_OUTPUT_SCHEMA.properties ?? {}
    const text = properties.text as { type?: string; required?: true }
    const templateId = properties.templateId as { type?: string; required?: true }
    const mode = properties.mode as { type?: string; required?: true }
    const durationMs = properties.durationMs as { type?: string; required?: true }
    assert.equal(text.type, 'string')
    assert.equal(text.required, true)
    assert.equal(templateId.type, 'string')
    assert.equal(templateId.required, true)
    assert.equal(mode.type, 'string')
    assert.equal(mode.required, true)
    assert.equal(durationMs.type, 'number')
    assert.equal(durationMs.required, undefined)
  })
})

describe('optimize_prompt 成功路径', () => {
  it('user 模式返回 text / templateId / mode / durationMs', async () => {
    const value = await runOptimizeTool(
      deps(),
      { prompt: '把这段提示词写清楚', mode: 'user' },
      LIVE,
    )
    assert.equal(value.text, '优化后的正文')
    assert.equal(value.mode, 'user')
    assert.equal(value.templateId, CONFIG.defaultTemplateId)
    assert.equal(typeof value.durationMs, 'number')
    assert.ok(value.durationMs >= 0)
  })

  it('iterate 模式接受 direction', async () => {
    const value = await runOptimizeTool(
      deps(),
      { prompt: '把这段提示词写清楚', mode: 'iterate', direction: '更简洁' },
      LIVE,
    )
    assert.equal(value.mode, 'iterate')
    assert.equal(value.templateId, 'iterate-general')
  })

  it('显式 templateId 生效', async () => {
    const value = await runOptimizeTool(
      deps(),
      { prompt: '写清楚', mode: 'user', templateId: 'user-pro' },
      LIVE,
    )
    assert.equal(value.templateId, 'user-pro')
  })

  it('输出渲染为单个纯文本内容块，不包代码块', async () => {
    const value = await runOptimizeTool(deps(), { prompt: '写清楚', mode: 'user' }, LIVE)
    const blocks = renderOptimizeTool(value)
    assert.equal(blocks.length, 1)
    assert.deepEqual(blocks[0], { type: 'text', text: '优化后的正文' })
    assert.doesNotMatch(blocks[0]?.text ?? '', /```/)
  })

  it('中文提示词用中文模板，英文用英文模板', async () => {
    const systems: string[] = []
    const tool = deps({
      llm: () => ({
        stream: (options) => {
          systems.push(options.system)
          return streamOf(options, ['ok'])
        },
      }),
    })
    await runOptimizeTool(tool, { prompt: '把这段提示词写清楚', mode: 'user' }, LIVE)
    await runOptimizeTool(tool, { prompt: 'make this prompt clearer', mode: 'user' }, LIVE)
    assert.equal(systems.length, 2)
    assert.match(systems[0] ?? '', /[\u4e00-\u9fff]/)
    assert.doesNotMatch(systems[1] ?? '', /[\u4e00-\u9fff]/)
  })
})

describe('optimize_prompt 失败路径', () => {
  /** 断言抛出带指定 code 的 ToolFailure，且文案不带堆栈。 */
  async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
    await assert.rejects(promise, (error: unknown) => {
      assert.ok(error instanceof ToolFailure)
      assert.equal(error.code, code)
      assert.doesNotMatch(error.message, /\n\s+at /)
      return true
    })
  }

  it('prompt 为空报 E_BAD_REQUEST', async () => {
    await expectCode(
      runOptimizeTool(deps(), { prompt: '   ', mode: 'user' }, LIVE),
      'E_BAD_REQUEST',
    )
  })

  it('prompt 超长报 E_TOO_LONG', async () => {
    const tool = deps({ config: { maxInputChars: 4 } })
    await expectCode(
      runOptimizeTool(tool, { prompt: '一二三四五', mode: 'user' }, LIVE),
      'E_TOO_LONG',
    )
  })

  it('mode 非法报 E_BAD_REQUEST', async () => {
    await expectCode(
      runOptimizeTool(deps(), { prompt: '写清楚', mode: 'bogus' }, LIVE),
      'E_BAD_REQUEST',
    )
  })

  it('iterate 缺 direction 报 E_BAD_REQUEST', async () => {
    await expectCode(
      runOptimizeTool(deps(), { prompt: '写清楚', mode: 'iterate' }, LIVE),
      'E_BAD_REQUEST',
    )
  })

  it('模板不存在报 E_BAD_REQUEST', async () => {
    await expectCode(
      runOptimizeTool(deps(), { prompt: '写清楚', mode: 'user', templateId: 'nope' }, LIVE),
      'E_BAD_REQUEST',
    )
  })

  it('模板与模式不匹配报 E_BAD_REQUEST', async () => {
    // system-basic 是系统提示模板，用 user 模式点名它属于「与模式不匹配」。
    await expectCode(
      runOptimizeTool(deps(), { prompt: '写清楚', mode: 'user', templateId: 'system-basic' }, LIVE),
      'E_BAD_REQUEST',
    )
  })

  it('没有 llm 服务报 E_NO_MODEL', async () => {
    const tool = deps({ llm: () => undefined })
    await expectCode(runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE), 'E_NO_MODEL')
  })

  it('没有默认模型报 E_NO_MODEL', async () => {
    const tool = deps({ defaultModel: () => undefined })
    await expectCode(runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE), 'E_NO_MODEL')
  })

  it('配置的模型不可用报 E_NO_MODEL', async () => {
    const tool = deps({
      config: { modelOverride: 'deepseek/ghost' },
      llm: () => ({
        stream: (options) => streamOf(options, ['ok']),
        resolveModelInfo: () => Promise.reject(new Error('unknown model')),
      }),
    })
    await expectCode(runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE), 'E_NO_MODEL')
  })

  it('工具只读配置，忽略参数里的 sessionModel 与 reasoningEffort', async () => {
    let seen: LlmStreamOptions | undefined
    const tool = deps({
      llm: () => ({
        stream: (options) => {
          seen = options
          return streamOf(options, ['ok'])
        },
      }),
    })
    await runOptimizeTool(
      tool,
      {
        prompt: '写清楚',
        mode: 'user',
        sessionModel: { provider: 'session-p', model: 'session-m' },
        reasoningEffort: 'high',
      },
      LIVE,
    )
    assert.equal(seen?.provider, ROUTE.provider)
    assert.equal(seen?.model, ROUTE.model)
    assert.equal(seen?.reasoningEffort, undefined)
  })

  it('配置模型与推理等级一起下发到 llm.stream', async () => {
    let seen: LlmStreamOptions | undefined
    const tool = deps({
      config: { modelOverride: 'deepseek/deepseek-chat', reasoningEffort: 'high' },
      llm: () => ({
        stream: (options) => {
          seen = options
          return streamOf(options, ['ok'])
        },
        resolveModelInfo: async () => ({
          reasoning: { efforts: [{ id: 'high', name: '高' }] },
        }),
      }),
    })
    await runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE)
    assert.equal(seen?.provider, 'deepseek')
    assert.equal(seen?.model, 'deepseek-chat')
    assert.equal(seen?.reasoningEffort, 'high')
  })

  it('宿主未声明等级清单时配置的推理等级不会被拒（OCR-30 回归）', async () => {
    let seen: LlmStreamOptions | undefined
    const tool = deps({
      config: { modelOverride: 'deepseek/deepseek-chat', reasoningEffort: 'high' },
      llm: () => ({
        stream: (options) => {
          seen = options
          return streamOf(options, ['ok'])
        },
        // 宿主只返回模型、不返回等级信息：`efforts: []` 表示未声明。
        resolveModelInfo: async () => ({ reasoning: { efforts: [] } }),
      }),
    })
    await runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE)
    assert.equal(seen?.reasoningEffort, 'high')
  })

  it('模型流内失败报 E_MODEL_FAILED', async () => {
    const tool = deps({
      llm: () => ({
        stream: () =>
          (async function* () {
            yield { type: 'finish', reason: { kind: 'error', failure: { message: '额度不足' } } }
          })(),
      }),
    })
    await assert.rejects(
      runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, LIVE),
      (error: unknown) => {
        assert.ok(error instanceof ToolFailure)
        assert.equal(error.code, 'E_MODEL_FAILED')
        assert.equal(error.message, '额度不足')
        return true
      },
    )
  })

  it('调用前已取消报 E_ABORTED', async () => {
    const controller = new AbortController()
    controller.abort()
    await expectCode(
      runOptimizeTool(deps(), { prompt: '写清楚', mode: 'user' }, controller.signal),
      'E_ABORTED',
    )
  })

  it('执行中取消转发到模型调用并报 E_ABORTED', async () => {
    const tool = deps({
      llm: () => ({
        stream: (options) =>
          (async function* () {
            yield { type: 'text-delta', text: '前半段' }
            await new Promise((_resolve, reject) => {
              options.signal.addEventListener('abort', () => reject(new Error('aborted')), {
                once: true,
              })
            })
          })(),
      }),
    })
    const controller = new AbortController()
    const running = runOptimizeTool(tool, { prompt: '写清楚', mode: 'user' }, controller.signal)
    setTimeout(() => controller.abort(), 10)
    await expectCode(running, 'E_ABORTED')
  })
})
