/**
 * `optimize_prompt` 宿主契约测试。
 *
 * 与 `tool.test.ts` 分工：那边测纯逻辑，这里测**真实宿主 DSL** 的包装结果——
 * `defineTool` 产出的 schema 能不能挡住非法参数、失败是否变成带 `code` 的
 * `HarnessError`、`render` 是不是单个纯文本块。这一层需要宿主包在场，
 * 所以单独一个文件，出问题时能一眼看出是宿主契约变了还是逻辑变了。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { validateArgs, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-llm'

import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import type { LlmStreamChunk, LlmStreamOptions } from '../src/server/host.ts'
import type { OptimizeDeps } from '../src/server/pipeline.ts'
import { OPTIMIZE_PARAMETERS, OPTIMIZE_TOOL_NAME } from '../src/server/tool.ts'
import { createOptimizeTool } from '../src/server/tool-host.ts'

const CONFIG: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

const MISSING_TEMPLATE_DIR = mkdtempSync(join(tmpdir(), 'dsh-po-toolhost-'))
rmSync(MISSING_TEMPLATE_DIR, { recursive: true, force: true })
const TEMPLATES = createTemplateLibrary({ dir: MISSING_TEMPLATE_DIR })

/** 造一组工具依赖；默认带可用 llm 与默认模型。 */
function deps(): OptimizeDeps {
  const config: PromptOptimizerConfig = { ...CONFIG }
  return {
    config: () => config,
    templates: () => TEMPLATES,
    llm: () => ({
      stream: (_options: LlmStreamOptions): AsyncIterable<LlmStreamChunk> =>
        (async function* () {
          yield { type: 'text-delta', text: '改写结果' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })(),
    }),
    defaultModel: () => ({
      currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    }),
  }
}

/** 最小执行上下文；只填工具实际用到的字段。 */
function exec(signal = new AbortController().signal): ToolRunContext {
  return { callId: 'call_1', signal } as unknown as ToolRunContext
}

describe('optimize_prompt 宿主契约', () => {
  const tool = createOptimizeTool(deps())

  it('注册用的 name 与规格一致', () => {
    assert.equal(tool.name, OPTIMIZE_TOOL_NAME)
    assert.equal(typeof tool.description, 'string')
    assert.ok((tool.description ?? '').length > 0)
  })

  it('宿主校验接受合法参数', () => {
    assert.deepEqual(validateArgs(OPTIMIZE_PARAMETERS, { prompt: '写清楚', mode: 'user' }), [])
    assert.deepEqual(
      validateArgs(OPTIMIZE_PARAMETERS, { prompt: '写清楚', mode: 'iterate', direction: '更短' }),
      [],
    )
  })

  it('宿主校验挡住缺 prompt、非法 mode、非字符串 direction', () => {
    assert.ok(validateArgs(OPTIMIZE_PARAMETERS, { mode: 'user' }).length > 0)
    assert.ok(validateArgs(OPTIMIZE_PARAMETERS, { prompt: '写清楚', mode: 'bogus' }).length > 0)
    assert.ok(
      validateArgs(OPTIMIZE_PARAMETERS, { prompt: '写清楚', mode: 'user', direction: 1 }).length >
        0,
    )
  })

  it('成功调用返回规范值，render 只给一个纯文本块', async () => {
    const args = { prompt: '写清楚', mode: 'user' }
    const value = (await tool.execute(args, exec())) as Record<string, string | number>
    assert.deepEqual(Object.keys(value).sort(), ['durationMs', 'mode', 'templateId', 'text'])
    const blocks = tool.output.render(args, value)
    assert.equal(blocks.length, 1)
    assert.deepEqual(blocks[0], { type: 'text', text: '改写结果' })
  })

  it('失败抛 HarnessError 并保留错误码', async () => {
    await assert.rejects(
      tool.execute({ prompt: '   ', mode: 'user' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof HarnessError)
        assert.equal((error as HarnessError).code, 'E_BAD_REQUEST')
        return true
      },
    )
  })

  it('取消抛 HarnessError E_ABORTED', async () => {
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      tool.execute({ prompt: '写清楚', mode: 'user' }, exec(controller.signal)),
      (error: unknown) => {
        assert.ok(error instanceof HarnessError)
        assert.equal((error as HarnessError).code, 'E_ABORTED')
        return true
      },
    )
  })

  it('上游抛出非 ToolFailure 异常时兜底为 HarnessError E_INTERNAL（S-10）', async () => {
    const broken = createOptimizeTool({
      ...deps(),
      templates: () => {
        throw new Error('unexpected crash')
      },
    })
    await assert.rejects(
      broken.execute({ prompt: '写清楚', mode: 'user' }, exec()),
      (error: unknown) => {
        assert.ok(error instanceof HarnessError)
        assert.equal((error as HarnessError).code, 'E_INTERNAL')
        return true
      },
    )
  })
})
