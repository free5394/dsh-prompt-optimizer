/**
 * 模板正文与规格文档同步：`docs/spec/templates/user-basic.md` 的四个代码块
 * 必须与内置模板逐字一致（统一换行符与行尾空白后比较）。
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { BUILTIN_TEMPLATES } from '../src/server/templates.ts'

const specUrl = new URL('../docs/spec/templates/user-basic.md', import.meta.url)

function normalize(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

test('user-basic 正文与规格文档逐字一致', async () => {
  const markdown = await readFile(specUrl, 'utf8')
  const blocks = [...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((match) =>
    normalize(match[1] ?? ''),
  )
  assert.equal(blocks.length, 4, '规格文档应有 4 个代码块（中英各 system/user）')

  const template = BUILTIN_TEMPLATES.find((item) => item.id === 'user-basic')
  assert.ok(template !== undefined, '内置模板应包含 user-basic')

  const actual = [
    template.content.zh[0]?.text,
    template.content.zh[1]?.text,
    template.content.en[0]?.text,
    template.content.en[1]?.text,
  ]
  const labels = ['zh system', 'zh user', 'en system', 'en user']

  actual.forEach((text, index) => {
    assert.equal(normalize(text ?? ''), blocks[index], `${labels[index]} 与规格文档不一致`)
  })

  assert.deepEqual(
    template.content.zh.map((message) => message.role),
    ['system', 'user'],
  )
  assert.deepEqual(
    template.content.en.map((message) => message.role),
    ['system', 'user'],
  )
})
