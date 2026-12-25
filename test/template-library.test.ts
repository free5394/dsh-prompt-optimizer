/**
 * 模板库单测：目录扫描、单文件隔离、重名裁决、变量校验与重扫。
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { BUILTIN_TEMPLATES } from '../src/server/builtin-templates.ts'
import { createTemplateLibrary } from '../src/server/template-library.ts'
import { renderPrompt } from '../src/server/templates.ts'

const dirs: string[] = []

/** 建一个独立的临时模板目录。 */
function templateDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-po-library-'))
  dirs.push(dir)
  return dir
}

/** 一个确定不存在的目录路径；先建再删，避免与真实残留目录撞名。 */
function missingDir(): string {
  const dir = templateDir()
  rmSync(dir, { recursive: true, force: true })
  return dir
}

/** 写一个模板文件。 */
function writeTemplate(dir: string, file: string, value: unknown): void {
  writeFileSync(join(dir, file), JSON.stringify(value, null, 2), 'utf8')
}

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

/** 建一个临时目录、写入若干模板文件、再建库；等价于原先手写的三段式。 */
function libraryFrom(files: Array<[string, unknown]>): {
  dir: string
  library: ReturnType<typeof createTemplateLibrary>
} {
  const dir = templateDir()
  for (const [file, value] of files) writeTemplate(dir, file, value)
  return { dir, library: createTemplateLibrary({ dir }) }
}

after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('createTemplateLibrary', () => {
  it('目录不存在时只有内置模板且没有错误', () => {
    const library = createTemplateLibrary({ dir: missingDir() })
    assert.equal(library.list().length, BUILTIN_TEMPLATES.length)
    assert.deepEqual(library.errors(), [])
  })

  it('加载合法用户模板并标记为非内置', () => {
    const { library } = libraryFrom([['custom.json', userTemplate()]])
    const custom = library.list().find((template) => template.id === 'user-custom')
    assert.ok(custom !== undefined)
    assert.equal(custom.builtin, false)
    assert.equal(custom.mode, 'user')
    assert.deepEqual(custom.variables, ['originalPrompt'])
  })

  it('非法 JSON 只跳过该文件并记进 errors', () => {
    const dir = templateDir()
    writeFileSync(join(dir, 'broken.json'), '{ not json', 'utf8')
    writeTemplate(dir, 'custom.json', userTemplate())
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((template) => template.id === 'user-custom'),
      true,
    )
    assert.equal(library.errors().length, 1)
    assert.equal(library.errors()[0]?.file, 'broken.json')
    assert.ok((library.errors()[0]?.message ?? '').length > 0)
  })

  it('非 .json 文件被忽略', () => {
    const dir = templateDir()
    writeFileSync(join(dir, 'notes.md'), '# 说明', 'utf8')
    const library = createTemplateLibrary({ dir })
    assert.equal(library.list().length, BUILTIN_TEMPLATES.length)
    assert.deepEqual(library.errors(), [])
  })

  it('与内置模板重名时内置优先，只告警不进 errors', () => {
    const dir = templateDir()
    writeTemplate(dir, 'shadow.json', userTemplate({ id: 'user-basic' }))
    const warnings: string[] = []
    const library = createTemplateLibrary({
      dir,
      logger: { warn: (message) => warnings.push(message) },
    })
    const basic = library.list().filter((template) => template.id === 'user-basic')
    assert.equal(basic.length, 1)
    assert.equal(basic[0]?.builtin, true)
    assert.deepEqual(library.errors(), [])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0] ?? '', /与内置模板重名/)
  })

  it('用户模板之间重名按文件名先到先得', () => {
    const dir = templateDir()
    writeTemplate(dir, 'a.json', userTemplate())
    writeTemplate(dir, 'b.json', userTemplate({ name: { zh: '后来者', en: 'Later' } }))
    const library = createTemplateLibrary({ dir })
    const custom = library.list().filter((template) => template.id === 'user-custom')
    assert.equal(custom.length, 1)
    assert.equal(custom[0]?.name.zh, '自定义模板')
    assert.equal(library.errors()[0]?.file, 'b.json')
    assert.match(library.errors()[0]?.message ?? '', /与其他用户模板重名/)
  })

  it('未知变量视为模板写错', () => {
    const dir = templateDir()
    const template = userTemplate({
      content: {
        zh: [{ role: 'system', text: '未知 {{unknownVar}}' }],
        en: [{ role: 'system', text: 'Unknown {{unknownVar}}' }],
      },
    })
    writeTemplate(dir, 'custom.json', template)
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'user-custom'),
      false,
    )
    assert.match(library.errors()[0]?.message ?? '', /未知变量/)
  })

  it('iterate 模板必须同时使用两个迭代变量', () => {
    const dir = templateDir()
    const template = userTemplate({
      id: 'iterate-custom',
      mode: 'iterate',
      content: {
        zh: [{ role: 'user', text: '只用了 {{lastOptimizedPrompt}}' }],
        en: [{ role: 'user', text: 'Only {{lastOptimizedPrompt}}' }],
      },
    })
    writeTemplate(dir, 'iterate.json', template)
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'iterate-custom'),
      false,
    )
    assert.match(library.errors()[0]?.message ?? '', /lastOptimizedPrompt/)
  })

  it('id 不合法时拒绝整个文件', () => {
    const { library } = libraryFrom([['bad-id.json', userTemplate({ id: 'Bad_ID' })]])
    assert.equal(library.list().length, BUILTIN_TEMPLATES.length)
    assert.match(library.errors()[0]?.message ?? '', /id 不合法/)
  })

  it('mode 只接受三种取值', () => {
    const { library } = libraryFrom([['bad-mode.json', userTemplate({ mode: 'both' })]])
    assert.match(library.errors()[0]?.message ?? '', /user、system 或 iterate/)
  })

  it('新增文件后下一次读取自动重扫', () => {
    const { dir, library } = libraryFrom([])
    assert.equal(
      library.list().some((template) => template.id === 'user-custom'),
      false,
    )
    writeTemplate(dir, 'custom.json', userTemplate())
    assert.equal(
      library.list().some((template) => template.id === 'user-custom'),
      true,
    )
  })

  it('reload 幂等且只统计用户模板', () => {
    const { library } = libraryFrom([['custom.json', userTemplate()]])
    const first = library.reload()
    const second = library.reload()
    assert.equal(first.count, 1)
    assert.deepEqual(second, first)
  })

  it('接受规格示例的单数组 content 与 content 字段名', () => {
    const dir = templateDir()
    writeTemplate(dir, 'spec.json', {
      id: 'my-reviewer',
      name: { zh: '我的评审模板', en: 'My reviewer' },
      description: { zh: '按团队规范评审技术方案。', en: 'Review designs against team rules.' },
      mode: 'user',
      version: '1.2.0',
      content: [
        { role: 'system', content: '你是技术方案评审专家。' },
        { role: 'user', content: '{{originalPrompt}}' },
      ],
    })
    const library = createTemplateLibrary({ dir })
    const reviewer = library.list().find((item) => item.id === 'my-reviewer')
    assert.ok(reviewer !== undefined)
    assert.equal(reviewer.version, '1.2.0')
    assert.deepEqual(reviewer.variables, ['originalPrompt'])
  })

  it('字符串型 content 视为 system 指令并自动补 user 消息', () => {
    const dir = templateDir()
    writeTemplate(dir, 'string.json', {
      id: 'string-template',
      name: { zh: '字符串模板', en: 'String template' },
      description: { zh: '只有一条 system 指令。', en: 'Single system instruction.' },
      mode: 'user',
      content: '把原文改写得更清晰。',
    })
    const library = createTemplateLibrary({ dir })
    const resolved = library.resolve('string-template', 'user', 'user-basic')
    assert.equal(resolved?.content.zh.length, 2)
    assert.deepEqual(
      resolved?.content.zh.map((message) => message.role),
      ['system', 'user'],
    )
    assert.deepEqual(library.list().find((item) => item.id === 'string-template')?.variables, [
      'originalPrompt',
    ])
  })

  it('缺省 version 为 1.0.0', () => {
    const { library } = libraryFrom([['custom.json', userTemplate()]])
    assert.equal(library.list().find((item) => item.id === 'user-custom')?.version, '1.0.0')
  })

  it('assistant 角色合法', () => {
    const dir = templateDir()
    writeTemplate(
      dir,
      'assistant.json',
      userTemplate({
        content: {
          zh: [
            { role: 'system', text: '系统指令' },
            { role: 'assistant', text: '示例回答' },
            { role: 'user', text: '{{originalPrompt}}' },
          ],
          en: [
            { role: 'system', text: 'System' },
            { role: 'assistant', text: 'Example answer' },
            { role: 'user', text: '{{originalPrompt}}' },
          ],
        },
      }),
    )
    const library = createTemplateLibrary({ dir })
    assert.deepEqual(library.errors(), [])
    assert.equal(
      library.list().some((item) => item.id === 'user-custom'),
      true,
    )

    // assistant 消息渲染后仍保持 assistant 角色，不能被降级成 user。
    const template = library.resolve('user-custom', 'user', 'user-basic')
    assert.ok(template)
    const rendered = renderPrompt(template, 'zh', { originalPrompt: '原文' })
    assert.deepEqual(
      rendered.messages.map((message) => message.role),
      ['assistant', 'user'],
    )
  })

  it('同模式下内置模板排在用户模板之前', () => {
    const dir = templateDir()
    writeTemplate(
      dir,
      'aaa.json',
      userTemplate({ id: 'aaa-early', name: { zh: '啊模板', en: 'Aaa' } }),
    )
    const library = createTemplateLibrary({ dir })
    const userMode = library.list().filter((item) => item.mode === 'user')
    const lastBuiltin = userMode.map((item) => item.builtin).lastIndexOf(true)
    const firstUser = userMode.findIndex((item) => !item.builtin)
    assert.ok(lastBuiltin < firstUser)
  })

  it('目录存在时 directoryExists 为 true', () => {
    const dir = templateDir()
    assert.equal(createTemplateLibrary({ dir }).directoryExists(), true)
    assert.equal(createTemplateLibrary({ dir: missingDir() }).directoryExists(), false)
  })
})

describe('模板体积上限', () => {
  /** 造一段指定字节数的纯 ASCII 正文。 */
  function text(bytes: number): string {
    return 'a'.repeat(bytes)
  }

  it('单数组 content 只按一份正文计字节（不按双语重复累加）', () => {
    const dir = templateDir()
    // 3 条 × 15000 字节 = 45000 字节，低于 64 KiB；按双语累加会变成 90000 字节被误拒。
    writeTemplate(dir, 'shared.json', {
      id: 'shared-content',
      name: { zh: '共享正文', en: 'Shared content' },
      description: { zh: '单数组形态。', en: 'Single array.' },
      mode: 'user',
      content: [
        { role: 'system', text: text(15000) },
        { role: 'user', text: text(15000) },
        { role: 'user', text: text(15000) },
      ],
    })
    const library = createTemplateLibrary({ dir })
    assert.deepEqual(library.errors(), [])
    assert.equal(
      library.list().some((item) => item.id === 'shared-content'),
      true,
    )
  })

  it('单条消息超过 32 KiB 仍按一份正文拒绝', () => {
    const dir = templateDir()
    writeTemplate(dir, 'long-message.json', {
      id: 'long-message',
      name: { zh: '超长消息', en: 'Long message' },
      description: { zh: '单条超出上限。', en: 'Single message too long.' },
      mode: 'user',
      content: [{ role: 'system', text: text(33 * 1024) }],
    })
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'long-message'),
      false,
    )
    assert.match(library.errors()[0]?.message ?? '', /单条消息/)
  })

  it('整份模板文件超过 64 KiB 时按文件大小拒绝（读前短路）', () => {
    const dir = templateDir()
    writeTemplate(dir, 'too-big.json', {
      id: 'too-big',
      name: { zh: '超大文件', en: 'Too big' },
      description: { zh: '整份超限。', en: 'Whole file over the limit.' },
      mode: 'user',
      content: [{ role: 'system', text: text(64 * 1024 + 1) }],
    })
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'too-big'),
      false,
    )
    assert.match(library.errors()[0]?.message ?? '', /模板文件不能超过 65536 字节/)
  })
})

describe('resolve', () => {
  it('按 id 命中用户模板', () => {
    const { library } = libraryFrom([['custom.json', userTemplate()]])
    const resolved = library.resolve('user-custom', 'user', 'user-basic')
    assert.equal(resolved?.id, 'user-custom')
  })

  it('模式不匹配时返回 undefined', () => {
    const library = createTemplateLibrary({ dir: missingDir() })
    assert.equal(library.resolve('user-basic', 'system', 'user-basic'), undefined)
  })

  it('缺省模板缺失时回落到同模式的首个内置模板', () => {
    const library = createTemplateLibrary({ dir: missingDir() })
    assert.equal(library.resolve(undefined, 'user', 'not-exist')?.id, 'user-basic')
    assert.equal(library.resolve(undefined, 'system', 'not-exist')?.id, 'system-basic')
    assert.equal(library.resolve(undefined, 'iterate', 'not-exist')?.id, 'iterate-general')
  })
})

describe('符号链接', () => {
  it('跳过指向目录外的符号链接，不作为模板加载', (t) => {
    const dir = templateDir()
    const outside = templateDir()
    writeTemplate(outside, 'real.json', userTemplate({ id: 'user-linked' }))
    try {
      symlinkSync(join(outside, 'real.json'), join(dir, 'link.json'))
    } catch {
      t.skip('当前平台不允许创建符号链接')
      return
    }
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'user-linked'),
      false,
    )
    assert.deepEqual(library.errors(), [])
  })

  it('不递归子目录、忽略非普通目录项、删除后自动卸载并支持双语 text 别名（M-14 / S-10）', () => {
    const dir = templateDir()
    const sub = join(dir, 'nested')
    mkdirSync(sub)
    writeTemplate(sub, 'deep.json', userTemplate({ id: 'user-deep' }))
    mkdirSync(join(dir, 'fake-dir.json'))
    writeTemplate(dir, 'alias.json', {
      id: 'user-alias',
      name: { zh: '别名示例', en: 'Alias example' },
      description: { zh: '双语 text 别名。', en: 'Bilingual text alias.' },
      mode: 'user',
      content: {
        zh: [{ role: 'user', text: '{{originalPrompt}}' }],
        en: [{ role: 'user', text: '{{originalPrompt}}' }],
      },
    })
    const library = createTemplateLibrary({ dir })
    assert.equal(
      library.list().some((item) => item.id === 'user-deep'),
      false,
    )
    assert.equal(
      library.list().some((item) => item.id === 'user-alias'),
      true,
    )
    assert.deepEqual(library.errors(), [])
    rmSync(join(dir, 'alias.json'))
    assert.equal(
      library.list().some((item) => item.id === 'user-alias'),
      false,
    )
  })

  it('重名模板告警只记一次（S-10）', () => {
    const warnings: string[] = []
    const dir = templateDir()
    writeTemplate(dir, 'dup.json', userTemplate({ id: 'user-basic' }))
    const library = createTemplateLibrary({
      dir,
      logger: { warn: (message) => warnings.push(message) },
    })
    library.list()
    library.list()
    assert.equal(warnings.length, 1)
    assert.match(warnings[0] ?? '', /user-basic/)
  })
})
