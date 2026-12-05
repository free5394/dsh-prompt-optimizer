/**
 * `/optimize` 请求层单测：字段校验、长度口径、模型覆盖与模板渲染。
 */

import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { checkOptimizeBody, parseModelOverride, resolveModelRoute } from '../src/server/optimize.ts'
import { buildPrompt } from '../src/server/optimize.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import { pickLanguage } from '../src/server/templates.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'

const CONFIG: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

/** 只含内置模板的库；目录不存在时按空目录处理。 */
const TEMPLATES = createTemplateLibrary({ dir: mkdtempSync(join(tmpdir(), 'dsh-po-optimize-')) })

describe('checkOptimizeBody', () => {
  it('接受最小请求并默认 stream=true', () => {
    const result = checkOptimizeBody({ prompt: '你好', mode: 'user' }, 20000)
    assert.equal(result.ok, true)
    if (result.ok) {
      assert.equal(result.value.stream, true)
      assert.equal(result.value.prompt, '你好')
      assert.equal(result.value.direction, '')
    }
  })

  it('拒绝空、仅空白与非字符串 prompt', () => {
    for (const prompt of ['', '   ', 3, undefined]) {
      const result = checkOptimizeBody({ prompt, mode: 'user' }, 20000)
      assert.equal(result.ok, false)
      if (!result.ok) assert.equal(result.code, 'E_BAD_REQUEST')
    }
  })

  it('按 Unicode 码点计算超长', () => {
    const max = 3
    assert.equal(checkOptimizeBody({ prompt: '😀😀😀', mode: 'user' }, max).ok, true)
    const result = checkOptimizeBody({ prompt: '😀😀😀😀', mode: 'user' }, max)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.code, 'E_TOO_LONG')
  })

  it('拒绝非法 mode 与非法 stream', () => {
    assert.equal(checkOptimizeBody({ prompt: 'a', mode: 'nope' }, 20000).ok, false)
    assert.equal(checkOptimizeBody({ prompt: 'a', mode: 'user', stream: 'yes' }, 20000).ok, false)
  })

  it('iterate 模式 direction 必填且不超过 500 字符', () => {
    assert.equal(
      checkOptimizeBody({ prompt: 'a', mode: 'iterate', direction: '  ' }, 20000).ok,
      false,
    )
    assert.equal(
      checkOptimizeBody({ prompt: 'a', mode: 'iterate', direction: 'x'.repeat(501) }, 20000).ok,
      false,
    )
  })

  it('保留 prompt 首尾空白，仅用 trim 判断空值', () => {
    const result = checkOptimizeBody({ prompt: '  原文  ', mode: 'user' }, 20000)
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.value.prompt, '  原文  ')
  })

  it('direction 会 trim', () => {
    const result = checkOptimizeBody({ prompt: 'a', mode: 'user', direction: '  更简洁  ' }, 20000)
    assert.equal(result.ok, true)
    if (result.ok) assert.equal(result.value.direction, '更简洁')
  })

  it('长度按 trim 后计数（04-api §4.1）', () => {
    assert.equal(checkOptimizeBody({ prompt: '  abc  ', mode: 'user' }, 3).ok, true)
    const result = checkOptimizeBody({ prompt: '  abcd  ', mode: 'user' }, 3)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.code, 'E_TOO_LONG')
  })

  it('参数错误优先于长度错误（04-api §6）', () => {
    const result = checkOptimizeBody({ prompt: 'x'.repeat(10), mode: 'nope' }, 3)
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.code, 'E_BAD_REQUEST')
  })
})

describe('模型解析', () => {
  it('解析 provider/model', () => {
    assert.deepEqual(parseModelOverride('deepseek-official/deepseek-chat'), {
      provider: 'deepseek-official',
      model: 'deepseek-chat',
    })
    assert.equal(parseModelOverride(null), undefined)
    assert.equal(parseModelOverride('bad'), undefined)
    assert.equal(parseModelOverride('/x'), undefined)
  })

  it('配置覆盖优先于会话默认', () => {
    const override = resolveModelRoute(
      { ...CONFIG, modelOverride: 'a/b' },
      { provider: 'c', model: 'd' },
    )
    assert.deepEqual(override, { provider: 'a', model: 'b' })
    assert.deepEqual(resolveModelRoute(CONFIG, { provider: 'c', model: 'd' }), {
      provider: 'c',
      model: 'd',
    })
    assert.equal(resolveModelRoute(CONFIG, undefined), undefined)
  })

  it('非法配置覆盖不回退到默认模型', () => {
    assert.equal(
      resolveModelRoute({ ...CONFIG, modelOverride: 'bad' }, { provider: 'c', model: 'd' }),
      undefined,
    )
  })
})

describe('buildPrompt', () => {
  it('默认模板渲染出 user-basic 消息', () => {
    const outcome = buildPrompt(
      { prompt: '写周报', mode: 'user', direction: '', stream: true },
      CONFIG,
      'zh',
      TEMPLATES,
    )
    assert.equal(outcome.ok, true)
    if (outcome.ok) {
      assert.match(outcome.system, /提示词改写助手/)
      assert.match(outcome.messages[0]?.content[0]?.text ?? '', /写周报/)
    }
  })

  it('模板 id 与 mode 不一致时报 E_BAD_REQUEST', () => {
    const outcome = buildPrompt(
      { prompt: 'x', mode: 'system', templateId: 'user-basic', direction: '', stream: true },
      CONFIG,
      'zh',
      TEMPLATES,
    )
    assert.equal(outcome.ok, false)
    if (!outcome.ok) assert.equal(outcome.code, 'E_BAD_REQUEST')
  })

  it('iterate 模式落到 iterate-general 并带上上一版与本次要求', () => {
    const outcome = buildPrompt(
      { prompt: '上一版结果', mode: 'iterate', direction: '更简洁', stream: true },
      CONFIG,
      'zh',
      TEMPLATES,
    )
    assert.equal(outcome.ok, true)
    if (outcome.ok) {
      assert.equal(outcome.templateId, 'iterate-general')
      const text = outcome.messages[0]?.content[0]?.text ?? ''
      assert.match(text, /上一版结果/)
      assert.match(text, /更简洁/)
    }
  })

  it('Accept-Language 选英文模板正文', () => {
    const outcome = buildPrompt(
      { prompt: 'x', mode: 'user', direction: '', stream: true },
      CONFIG,
      'en',
      TEMPLATES,
    )
    assert.equal(outcome.ok, true)
    if (outcome.ok) assert.match(outcome.system, /prompt rewriting assistant/i)
  })
})

describe('pickLanguage', () => {
  it('缺省 Accept-Language 按英文回退', () => {
    assert.equal(pickLanguage(undefined), 'en')
  })

  it('识别 zh 前缀并回退英文', () => {
    assert.equal(pickLanguage('zh-CN,zh;q=0.9'), 'zh')
    assert.equal(pickLanguage('en-US,en;q=0.9'), 'en')
  })
})
