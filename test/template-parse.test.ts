/**
 * 模板解析与校验的纯函数单测：不建临时目录，直接喂「已读进内存」的模板对象。
 *
 * 目录扫描、重名裁决、重扫仍由 `test/template-library.test.ts` 走临时目录覆盖；
 * 这里只钉 05-templates 的校验规则与它们的失败消息。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  assertTemplateFileSize,
  parseTemplate,
  TemplateFileError,
} from '../src/server/template-parse.ts'

/** 合法的用户模板；测试按需覆盖字段。 */
function userTemplate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'user-custom',
    mode: 'user',
    name: { zh: '自定义模板', en: 'Custom template' },
    description: { zh: '测试用模板', en: 'Template for tests' },
    content: {
      zh: [
        { role: 'system', text: '你是一名测试助手。' },
        { role: 'user', text: '<evidence>{"p": "{{originalPrompt}}"}</evidence>' },
      ],
      en: [
        { role: 'system', text: 'You are a test assistant.' },
        { role: 'user', text: '<evidence>{"p": "{{originalPrompt}}"}</evidence>' },
      ],
    },
    ...overrides,
  }
}

/** 断言解析抛 `TemplateFileError` 且消息命中正则。 */
function rejects(input: unknown, pattern: RegExp): void {
  assert.throws(
    () => parseTemplate(input),
    (error: unknown) => {
      assert.ok(error instanceof TemplateFileError, '应为 TemplateFileError')
      assert.match(error.message, pattern)
      return true
    },
  )
}

describe('parseTemplate', () => {
  it('合法模板：字段原样归一，版本缺省 1.0.0', () => {
    const template = parseTemplate(userTemplate())
    assert.equal(template.id, 'user-custom')
    assert.equal(template.mode, 'user')
    assert.equal(template.version, '1.0.0')
    assert.deepEqual(template.name, { zh: '自定义模板', en: 'Custom template' })
    assert.equal(template.content.zh.length, 2)
  })

  it('版本号给出时原样保留', () => {
    assert.equal(parseTemplate(userTemplate({ version: '2.1.0' })).version, '2.1.0')
  })

  it('顶层不是对象时失败', () => {
    rejects(null, /模板必须是 JSON 对象/)
    rejects([], /模板必须是 JSON 对象/)
    rejects('x', /模板必须是 JSON 对象/)
  })

  it('id 形状：非法字符、过短、过长、首字符非字母数字都被拒', () => {
    rejects(userTemplate({ id: 'Bad_Id' }), /模板 id 不合法/)
    rejects(userTemplate({ id: 'a' }), /模板 id 不合法/)
    rejects(userTemplate({ id: `a${'b'.repeat(64)}` }), /模板 id 不合法/)
    rejects(userTemplate({ id: '' }), /id 必须是非空字符串/)
  })

  it('mode 只认 user / system / iterate', () => {
    rejects(userTemplate({ mode: 'basic' }), /mode 只能是 user、system 或 iterate/)
  })

  it('名称与说明要求 { zh, en } 双语非空', () => {
    rejects(userTemplate({ name: 'x' }), /name 必须是 \{ zh, en \} 对象/)
    rejects(userTemplate({ name: { zh: '只有中文' } }), /name\.en 必须是非空字符串/)
    rejects(
      userTemplate({ description: { zh: 'x'.repeat(201), en: 'ok' } }),
      /description 不能超过 200 个字符/,
    )
  })

  it('content 三种形态：字符串补成 system + user，单个数组双语共用', () => {
    const fromText = parseTemplate(userTemplate({ content: '你是一名助手' }))
    assert.deepEqual(fromText.content.zh, [
      { role: 'system', text: '你是一名助手' },
      { role: 'user', text: '{{originalPrompt}}' },
    ])

    const shared = [
      { role: 'system', text: '共用指令' },
      { role: 'user', text: '{{originalPrompt}}' },
    ]
    const fromArray = parseTemplate(userTemplate({ content: shared }))
    assert.equal(fromArray.content.zh, fromArray.content.en, '单数组形态双语共用同一引用')
  })

  it('system 消息禁止引用用户变量（防 Prompt Injection）', () => {
    rejects(
      userTemplate({ content: '你是一名助手 {{originalPrompt}}' }),
      /system 消息禁止引用用户变量：originalPrompt/,
    )
    rejects(
      userTemplate({
        content: [
          { role: 'system', text: '按 {{direction}} 改写' },
          { role: 'user', text: '{{originalPrompt}}' },
        ],
      }),
      /system 消息禁止引用用户变量：direction/,
    )
    rejects(
      userTemplate({
        mode: 'iterate',
        content: [
          { role: 'system', text: '旧版：{{lastOptimizedPrompt}}' },
          { role: 'user', text: '{{lastOptimizedPrompt}} {{iterateInput}}' },
        ],
      }),
      /system 消息禁止引用用户变量：lastOptimizedPrompt/,
    )
  })

  it('content 形状错误与消息条数上限', () => {
    rejects(userTemplate({ content: 1 }), /content 必须是字符串、消息数组或 \{ zh, en \} 对象/)
    rejects(userTemplate({ content: [] }), /content 必须是 1–8 条消息的数组/)
    rejects(
      userTemplate({ content: { zh: [{ role: 'user', text: 'x' }] } }),
      /content\.en 必须是 1–8 条消息的数组/,
    )
  })

  it('消息 role 只认 system / user / assistant，content 或 text 二选一', () => {
    rejects(
      userTemplate({ content: [{ role: 'tool', text: 'x' }] }),
      /content\[0\]\.role 只能是 system、user 或 assistant/,
    )
    rejects(userTemplate({ content: [{ role: 'user' }] }), /content\[0\]\.content 必须是非空字符串/)
    assert.equal(
      parseTemplate(userTemplate({ content: [{ role: 'assistant', text: '示例' }] })).content.zh[0]
        ?.text,
      '示例',
    )
  })

  it('变量白名单', () => {
    rejects(
      userTemplate({ content: [{ role: 'user', text: '{{unknownVar}}' }] }),
      /出现未知变量：unknownVar/,
    )
    // 白名单只有 4 个变量，数量上限恒被白名单兜住；未知变量一律拒绝。
    rejects(
      userTemplate({
        content: [
          { role: 'user', text: '{{a1}} {{a2}} {{a3}} {{a4}} {{a5}} {{a6}} {{a7}} {{a8}}' },
        ],
      }),
      /出现未知变量：a1、a2/,
    )
  })

  it('iterate 模式必须同时使用 lastOptimizedPrompt 与 iterateInput', () => {
    rejects(
      userTemplate({
        mode: 'iterate',
        content: [{ role: 'user', text: '{{lastOptimizedPrompt}}' }],
      }),
      /iterate 模式的模板必须同时使用 lastOptimizedPrompt 与 iterateInput/,
    )
    const ok = parseTemplate(
      userTemplate({
        mode: 'iterate',
        content: [{ role: 'user', text: '{{lastOptimizedPrompt}} 依据 {{iterateInput}} 改写' }],
      }),
    )
    assert.equal(ok.mode, 'iterate')
  })

  it('单条消息、正文合计与文件大小的字节上限', () => {
    rejects(
      userTemplate({ content: [{ role: 'user', text: 'x'.repeat(32 * 1024 + 1) }] }),
      /content 单条消息不能超过 32768 字节/,
    )
    // 两条各 20 KiB：单条未超限，合计 40 KiB 也未超 64 KiB；三条按语言分组仍按总量计。
    assert.doesNotThrow(() =>
      parseTemplate(
        userTemplate({
          content: [
            { role: 'user', text: 'x'.repeat(20 * 1024) },
            { role: 'user', text: 'x'.repeat(20 * 1024) },
          ],
        }),
      ),
    )
    assert.throws(
      () => assertTemplateFileSize('x'.repeat(64 * 1024 + 1)),
      /模板文件不能超过 65536 字节/,
    )
    assert.doesNotThrow(() => assertTemplateFileSize('x'))
  })

  it('变量名两侧空白会被去掉，同名只算一个', () => {
    const template = parseTemplate(
      userTemplate({
        content: [{ role: 'user', text: '{{ originalPrompt }} 与 {{originalPrompt}}' }],
      }),
    )
    assert.equal(template.content.zh[0]?.text, '{{ originalPrompt }} 与 {{originalPrompt}}')
    assert.equal(parseTemplate(userTemplate()).content.zh[0]?.role, 'system')
  })

  it('拒绝全空白消息正文、按 UTF-8 字节计 32 KiB 上限，iterate 双变量按 zh ∪ en 判定（M-13）', () => {
    rejects(
      userTemplate({ content: [{ role: 'user', text: '   \n\t ' }] }),
      /content\[0\]\.content 必须是非空字符串/,
    )
    // 「中」为 3 字节 UTF-8：10923 个 = 32769 字节 > 32768。
    rejects(
      userTemplate({ content: [{ role: 'user', text: '中'.repeat(10_923) }] }),
      /content 单条消息不能超过 32768 字节/,
    )
    // zh 与 en 各自仅含一个变量，但并集包含两个迭代变量时允许通过。
    assert.doesNotThrow(() =>
      parseTemplate(
        userTemplate({
          mode: 'iterate',
          content: {
            zh: [{ role: 'user', text: '{{lastOptimizedPrompt}}' }],
            en: [{ role: 'user', text: '{{iterateInput}}' }],
          },
        }),
      ),
    )
  })
})
