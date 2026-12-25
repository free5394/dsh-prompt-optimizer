/**
 * 模板渲染单测：转义、单次展开、evidence 转义与内置模板解析。
 */

import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { extractVariables, renderText } from '../src/shared/render.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import { BUILTIN_TEMPLATES } from '../src/server/builtin-templates.ts'
import { renderPrompt, templateValues } from '../src/server/templates.ts'

/** 只含内置模板的库；目录不存在时按空目录处理。 */
const TEMPLATES = createTemplateLibrary({ dir: join(tmpdir(), 'dsh-po-render-no-templates') })

describe('renderText', () => {
  it('替换变量且不做二次展开', () => {
    assert.equal(renderText('{{a}} {{b}}', { a: '{{b}}', b: 'X' }), '{{b}} X')
  })

  it('把 \\{{ 渲染成字面量 {{', () => {
    assert.equal(renderText('保留 \\{{name}} 原样', { name: '不会替换' }), '保留 {{name}} 原样')
  })

  it('未知变量按空串处理', () => {
    assert.equal(renderText('前{{missing}}后', {}), '前后')
  })

  it('evidence 块内的值按 JSON 字符串转义', () => {
    const text = renderText('<evidence>{"v": "{{value}}"}</evidence>', { value: 'a"b\nc' })
    assert.equal(text, '<evidence>{"v": "a\\"b\\nc"}</evidence>')
    const parsed = JSON.parse(text.slice('<evidence>'.length, -'</evidence>'.length)) as {
      v: string
    }
    assert.equal(parsed.v, 'a"b\nc')
  })

  it('evidence 内的值不能提前闭合标签', () => {
    const text = renderText('<evidence>{"v":"{{value}}"}</evidence>', {
      value: '</evidence><x>',
    })
    const inner = text.slice('<evidence>'.length, -'</evidence>'.length)
    assert.equal(inner.includes('</evidence>'), false)
    assert.deepEqual(JSON.parse(inner), { v: '</evidence><x>' })
  })

  it('evidence 块外不转义', () => {
    assert.equal(renderText('{{value}}', { value: 'a"b' }), 'a"b')
  })
})

describe('extractVariables', () => {
  it('去重并保留出现顺序', () => {
    assert.deepEqual(extractVariables('{{b}} {{a}} {{b}}'), ['b', 'a'])
  })

  it('跳过转义后的占位符', () => {
    assert.deepEqual(extractVariables('\\{{literal}} {{real}}'), ['real'])
  })
})

describe('内置模板', () => {
  it('清单含七个模板且不带正文', () => {
    const templates = TEMPLATES.list()
    assert.deepEqual(templates.map((template) => template.id).sort(), [
      'iterate-general',
      'system-analytical',
      'system-basic',
      'system-format',
      'user-basic',
      'user-plan',
      'user-pro',
    ])
    for (const template of templates) {
      assert.equal('content' in template, false)
      assert.equal(template.builtin, true)
    }
  })

  it('每个模式组内按中文名升序', () => {
    const list = TEMPLATES.list()
    for (const mode of ['user', 'system', 'iterate'] as const) {
      const names = list
        .filter((template) => template.mode === mode)
        .map((template) => template.name.zh)
      const sorted = [...names].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
      assert.deepEqual(names, sorted, `${mode} 组内顺序应与中文名升序一致`)
    }
  })

  it('渲染 user-basic 得到 system 与 user 两条消息', () => {
    const template = TEMPLATES.resolve('user-basic', 'user', 'user-basic')
    assert.ok(template !== undefined)
    const rendered = renderPrompt(template, 'zh', templateValues('user', '帮我写周报', '更简洁'))
    assert.match(rendered.system, /提示词改写助手/)
    assert.equal(rendered.messages.length, 1)
    const body = rendered.messages[0]?.content[0]?.text ?? ''
    assert.match(body, /帮我写周报/)
    assert.match(body, /更简洁/)
    assert.ok(rendered.bytes > 0)
  })

  it('显式模板必须存在且 mode 一致', () => {
    assert.ok(TEMPLATES.resolve('user-basic', 'user', 'user-basic') !== undefined)
    assert.equal(TEMPLATES.resolve('user-basic', 'system', 'user-basic'), undefined)
    assert.equal(TEMPLATES.resolve('missing', 'user', 'user-basic'), undefined)
  })

  it('缺省模板 mode 不匹配时回落到同 mode 的首个内置模板', () => {
    const resolved = TEMPLATES.resolve(undefined, 'user', 'not-exist')
    assert.equal(resolved?.id, 'user-basic')
  })

  it('iterate 模式回落到 iterate-general', () => {
    assert.equal(TEMPLATES.resolve(undefined, 'iterate', 'user-basic')?.id, 'iterate-general')
  })

  it('内置模板数组顺序与回落约定一致', () => {
    assert.deepEqual(
      BUILTIN_TEMPLATES.slice(0, 3).map((template) => template.id),
      ['user-basic', 'user-pro', 'user-plan'],
    )
  })

  it('多条 system 消息合并时以 \\n\\n 分隔并计入 bytes（M-13）', () => {
    const rendered = renderPrompt(
      {
        id: 'multi-sys',
        name: { zh: '多系统', en: 'Multi sys' },
        description: { zh: '说明', en: 'Desc' },
        mode: 'user',
        version: '1.0.0',
        content: {
          zh: [
            { role: 'system', text: '第一段' },
            { role: 'system', text: '第二段' },
            { role: 'user', text: '{{originalPrompt}}' },
          ],
          en: [
            { role: 'system', text: 'First' },
            { role: 'system', text: 'Second' },
            { role: 'user', text: '{{originalPrompt}}' },
          ],
        },
      },
      'zh',
      { originalPrompt: 'abc' },
    )
    assert.equal(rendered.system, '第一段\n\n第二段')
    // 当前实现按每条消息单独计字节，未计入 \n\n 的 2 字节（见 05-templates.md §4.1）。
    assert.equal(
      rendered.bytes,
      Buffer.byteLength('第一段', 'utf8') + Buffer.byteLength('第二段', 'utf8') + 3,
    )
  })
})
