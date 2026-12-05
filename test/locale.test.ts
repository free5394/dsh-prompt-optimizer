/**
 * 文案与配置字段的一致性护栏。
 *
 * 三处手工维护的表必须始终对齐：`locale/zh.json`、`locale/en.json` 与
 * `src/client/config-ops.ts` 的 `FIELDS`。缺键不会让任何测试失败——
 * `ConfigForm` 用 `` translate(`config.field.${key}`) `` 动态拼键，`fallbackTranslate`
 * 缺键时原样返回键名，界面直接显示 `config.field.autoStart`，而测试全绿。
 *
 * 这里把「缺键」变成构建期失败：词典键集对齐、字段表与配置键对齐、每个字段的
 * 标签与提示中英齐全、源码里出现的每个文案键都在词典里、词典里没有死键。
 */

import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FIELDS } from '../src/client/config-ops.ts'
import { EN, ZH } from '../src/client/locale.ts'
import { CONFIG_KEYS } from '../src/shared/config.ts'
import { ERROR_CODES, ERROR_I18N_KEY } from '../src/shared/errors.ts'

/**
 * 文案键的命名空间前缀。
 *
 * 只扫这些前缀的字符串字面量，避免把槽位名（`shell.overlay`）、宿主 API 名
 * （`plugins.bundle.config`）这类同样含点的标识误判成文案键。
 */
const NAMESPACES = [
  'entry',
  'card',
  'config',
  'template',
  'direction',
  'state',
  'result',
  'action',
  'confirm',
  'error',
] as const

/**
 * 直接按「引号包裹的文案键」匹配，而不是先配对引号再判断形状。
 *
 * 源码里有模板字符串（`` ` · ${t('template.custom')}` ``），按引号两两配对会被
 * 其中的空串 `''` 打乱，导致真实存在的键被判成死键。锚定键本身的形状就不会错位。
 */
const KEY_LITERAL = new RegExp(`'((?:${NAMESPACES.join('|')})(?:\\.[A-Za-z0-9]+)+)'`, 'g')

/** 客户端源码目录；静态文案只在这层被消费。 */
const CLIENT_DIR = fileURLToPath(new URL('../src/client/', import.meta.url))

/** 收集 `src/client` 下所有 TS/TSX 文件里形如文案键的字符串字面量。 */
async function collectSourceKeys(): Promise<Map<string, string[]>> {
  const entries = await readdir(CLIENT_DIR, { recursive: true, withFileTypes: true })
  const found = new Map<string, string[]>()
  for (const entry of entries) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue
    const source = await readFile(join(entry.parentPath, entry.name), 'utf8')
    for (const match of source.matchAll(KEY_LITERAL)) {
      const key = match[1]
      if (key === undefined) continue
      const owners = found.get(key) ?? []
      owners.push(entry.name)
      found.set(key, owners)
    }
  }
  return found
}

/**
 * 动态消费的键：字段族由 `ConfigForm` 拼键，错误码由 `ERROR_I18N_KEY` 查表，
 * 都不会以字面量形式出现在源码里。
 */
function dynamicKeys(): Set<string> {
  return new Set([
    ...FIELDS.flatMap((field) => [`config.field.${field.key}`, `config.hint.${field.key}`]),
    ...ERROR_CODES.map((code) => ERROR_I18N_KEY[code]),
  ])
}

describe('locale 词典', () => {
  it('中英键集完全相同', () => {
    assert.deepEqual(
      Object.keys(ZH).sort(),
      Object.keys(EN).sort(),
      'locale/zh.json 与 locale/en.json 的键集必须一致',
    )
  })

  it('没有空文案', () => {
    for (const [locale, dict] of [
      ['zh', ZH],
      ['en', EN],
    ] as const) {
      const blank = Object.entries(dict)
        .filter(([, value]) => value.trim() === '')
        .map(([key]) => key)
      assert.deepEqual(blank, [], `${locale} 存在空文案`)
    }
  })
})

describe('配置字段表', () => {
  it('FIELDS 与 CONFIG_KEYS 顺序一致', () => {
    assert.deepEqual(
      FIELDS.map((field) => field.key),
      [...CONFIG_KEYS],
      '设置页字段表必须与配置键表逐项对齐，否则有配置项在界面上无法编辑',
    )
  })

  it('每个字段的标签与提示中英齐全', () => {
    for (const { key } of FIELDS) {
      for (const prefix of ['config.field.', 'config.hint.']) {
        const full = `${prefix}${key}`
        assert.notEqual(ZH[full], undefined, `locale/zh.json 缺少 ${full}`)
        assert.notEqual(EN[full], undefined, `locale/en.json 缺少 ${full}`)
      }
    }
  })
})

describe('错误码文案', () => {
  it('每个错误码的文案键中英齐全', () => {
    assert.deepEqual(
      [...ERROR_CODES].sort(),
      Object.keys(ERROR_I18N_KEY).sort(),
      'ERROR_CODES 与 ERROR_I18N_KEY 必须一一对应',
    )
    for (const code of ERROR_CODES) {
      const key = ERROR_I18N_KEY[code]
      assert.notEqual(ZH[key], undefined, `locale/zh.json 缺少 ${code} 的 ${key}`)
      assert.notEqual(EN[key], undefined, `locale/en.json 缺少 ${code} 的 ${key}`)
    }
  })
})

describe('源码文案键', () => {
  it('src/client 里出现的每个文案键都在两份词典里', async () => {
    const sourceKeys = await collectSourceKeys()
    const unknown = [...sourceKeys]
      .filter(([key]) => ZH[key] === undefined || EN[key] === undefined)
      .map(([key, owners]) => `${key}（${[...new Set(owners)].join('、')}）`)
    assert.deepEqual(unknown, [], '以下文案键在 locale 里不存在，界面会直接显示键名')
  })

  it('词典里没有无人引用的死键', async () => {
    const sourceKeys = await collectSourceKeys()
    const dynamic = dynamicKeys()
    const dead = Object.keys(ZH).filter((key) => !sourceKeys.has(key) && !dynamic.has(key))
    assert.deepEqual(dead, [], '以下文案键没有任何源码引用，属于死键')
  })
})
