/**
 * 模板正文与规格文档同步：`docs/spec/templates/<id>.md` 的四个代码块必须与
 * 内置模板逐字一致（统一换行符与行尾空白后比较）。
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { BUILTIN_TEMPLATES } from '../src/server/builtin-templates.ts'

/** 规格文档文件名与内置模板 id 一一对应。 */
const SPEC_FILES = [
  'user-basic',
  'user-pro',
  'user-plan',
  'system-basic',
  'system-format',
  'system-analytical',
  'iterate-general',
] as const

function normalize(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

test('七个内置模板正文与规格文档逐字一致', async () => {
  assert.deepEqual(
    BUILTIN_TEMPLATES.map((template) => template.id).sort(),
    [...SPEC_FILES].sort(),
    '内置模板清单应与规格文档一一对应',
  )

  for (const id of SPEC_FILES) {
    const url = new URL(`../docs/spec/templates/${id}.md`, import.meta.url)
    const markdown = await readFile(url, 'utf8')
    const blocks = [...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((match) =>
      normalize(match[1] ?? ''),
    )
    // 前四个代码块是中英各 system/user 的正文，其后可能有「输出骨架」块。
    assert.ok(blocks.length >= 4, `${id}.md 至少应有 4 个代码块（中英各 system/user）`)

    const template = BUILTIN_TEMPLATES.find((item) => item.id === id)
    assert.ok(template !== undefined, `内置模板应包含 ${id}`)

    const actual = [
      template.content.zh[0]?.text,
      template.content.zh[1]?.text,
      template.content.en[0]?.text,
      template.content.en[1]?.text,
    ]
    const labels = ['zh system', 'zh user', 'en system', 'en user']

    actual.forEach((text, index) => {
      assert.equal(
        normalize(text ?? ''),
        blocks[index],
        `${id} 的 ${labels[index]} 与规格文档不一致`,
      )
    })

    const roles = ['system', 'user']
    assert.deepEqual(
      template.content.zh.map((message) => message.role),
      roles,
      `${id} 的 zh 角色顺序`,
    )
    assert.deepEqual(
      template.content.en.map((message) => message.role),
      roles,
      `${id} 的 en 角色顺序`,
    )
  }
})
