/**
 * 模板渲染单测：转义、单次展开、evidence 转义与内置 user-basic。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { extractVariables, renderText } from '../src/shared/render.ts'
import {
  BUILTIN_TEMPLATES,
  listTemplates,
  renderPrompt,
  resolveTemplate,
  templateValues,
} from '../src/server/templates.ts'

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
  it('清单不含正文，且 user-basic 在首位', () => {
    const templates = listTemplates()
    assert.equal(templates[0]?.id, 'user-basic')
    assert.equal('content' in (templates[0] ?? {}), false)
    assert.deepEqual(templates[0]?.variables, ['originalPrompt', 'direction'])
  })

  it('渲染 user-basic 得到 system 与 user 两条消息', () => {
    const template = BUILTIN_TEMPLATES[0]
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
    assert.equal(resolveTemplate('user-basic', 'user', 'user-basic').ok, true)
    assert.equal(resolveTemplate('user-basic', 'system', 'user-basic').ok, false)
    assert.equal(resolveTemplate('missing', 'user', 'user-basic').ok, false)
  })

  it('缺省模板 mode 不匹配时回落到同 mode 的首个内置模板', () => {
    const resolved = resolveTemplate(undefined, 'user', 'not-exist')
    assert.equal(resolved.ok, true)
    if (resolved.ok) assert.equal(resolved.template.id, 'user-basic')
  })
})
