import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { renderMarkdown } from '../src/client/markdown.ts'

describe('renderMarkdown', () => {
  it('渲染标题、加粗、行内代码与列表', () => {
    const html = renderMarkdown('# 标题\n\n这是 **加粗** 与 `代码`\n\n- 一\n- 二')
    assert.ok(html.includes('<h1>标题</h1>'), html)
    assert.ok(html.includes('<strong>加粗</strong>'), html)
    assert.ok(html.includes('<code>代码</code>'), html)
    assert.ok(html.includes('<ul><li>一</li><li>二</li></ul>'), html)
  })

  it('转义原始 HTML，模型输出无法注入标签', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
    assert.ok(!html.includes('<script>'), html)
    assert.ok(!html.includes('<img'), html)
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), html)
  })

  it('围栏代码块原样保留且被转义', () => {
    const html = renderMarkdown('```\nconst a = 1 < 2\n```')
    assert.ok(html.includes('<pre><code>'), html)
    assert.ok(html.includes('const a = 1 &lt; 2'), html)
  })

  it('空输入返回空串', () => {
    assert.equal(renderMarkdown('   '), '')
  })
})
