/**
 * 文案与配置字段的一致性护栏。
 *
 * 五处手工维护的表必须始终对齐：`locale/zh.json`、`locale/en.json`、
 * `src/client/config-ops.ts` 的 `FIELDS`、`src/shared/config.ts` 的 `CONFIG_KEYS`
 * 与 `src/shared/errors.ts` 的 `ERROR_I18N_KEY`。缺键不会让任何其它测试失败——
 * `ConfigForm` 用 `` translate(`config.field.${key}`) `` 动态拼键，`fallbackTranslate`
 * 缺键时原样返回键名，界面直接显示 `config.field.autoStart`，而测试全绿。
 *
 * 这里把「缺键」变成构建期失败：词典键集对齐、字段表与配置键对齐、每个字段的
 * 标签与提示中英齐全、错误码文案齐全、源码里出现的每个文案键都在词典里、
 * 词典里没有死键、宿主清单消费的 `meta` 中英对齐。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FIELDS } from '../src/client/config-ops.ts'
import { EN, ZH } from '../src/client/locale.ts'
import { CONFIG_KEYS } from '../src/shared/config.ts'
import { ERROR_CODES, ERROR_I18N_KEY, ERROR_RETRYABLE, ERROR_STATUS } from '../src/shared/errors.ts'

/** 客户端源码目录；静态文案只在这层被消费。 */
const CLIENT_DIR = fileURLToPath(new URL('../src/client/', import.meta.url))

/** 两份原始词典：`meta` 是对象，被运行时用的扁平字典过滤掉了，只能从这里查。 */
const RAW_ZH = fileURLToPath(new URL('../locale/zh.json', import.meta.url))
const RAW_EN = fileURLToPath(new URL('../locale/en.json', import.meta.url))

/** 退役键名单（与 `scripts/check-locale-keys.mjs` 读同一份）：豁免死键，但仍须在词典里。 */
const RETIRED_KEYS = new Set<string>(
  JSON.parse(readFileSync(new URL('../scripts/locale-retired.json', import.meta.url), 'utf8')),
)

/**
 * 字段族的键前缀。`ConfigForm` 用它们拼键，源码里不会出现完整字面量。
 */
const FIELD_PREFIXES = ['config.field.', 'config.hint.'] as const

/**
 * 文案键的命名空间前缀，从词典首段自动推导。
 *
 * 不写死白名单：新增命名空间（如 `toast.`）后自动纳入，不会把真实引用的键误判成
 * 死键，也不会漏扫。同样含点的标识（槽位名 `shell.overlay`、宿主 API 名
 * `plugins.bundle.config`）首段不在词典里，自然被排除。
 */
const NAMESPACES = new Set(Object.keys(ZH).map((key) => key.split('.')[0] ?? key))

/**
 * 引号包裹的文案键，单引号、双引号、反引号都收。
 *
 * 直接按「引号 + 完整键 + 同一个引号」匹配，而不是先配对引号再判断形状：源码里有
 * 模板字符串（`` ` · ${t('template.custom')}` ``），按引号两两配对会被其中的空串
 * `''` 打乱，把真实存在的键判成死键。
 *
 * 键主体只允许字母数字与点，所以 `` `config.field.${key}` `` 这类插值拼键不会命中
 * （`$` 不在字符集里，闭合引号对不上），不会被误报成不存在的键。
 */
const KEY_LITERAL = /(['"`])([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)\1/g

/** 收集 `src/client` 下所有 TS/TSX 文件里形如文案键的字符串字面量。 */
async function collectSourceKeys(): Promise<Map<string, string[]>> {
  const entries = await readdir(CLIENT_DIR, { recursive: true, withFileTypes: true })
  const found = new Map<string, string[]>()
  for (const entry of entries) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue
    const path = join(entry.parentPath, entry.name)
    const source = await readFile(path, 'utf8')
    for (const match of source.matchAll(KEY_LITERAL)) {
      const key = match[2]
      if (key === undefined || !NAMESPACES.has(key.split('.')[0] ?? key)) continue
      const owners = found.get(key) ?? []
      owners.push(path.slice(CLIENT_DIR.length).replaceAll('\\', '/'))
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
    ...FIELDS.flatMap((field) => FIELD_PREFIXES.map((prefix) => `${prefix}${field.key}`)),
    ...ERROR_CODES.flatMap((code) => ERROR_I18N_KEY[code] ?? []),
  ])
}

/** 把词典摊平成「点分路径 → 值」，含 `meta` 这类对象。 */
function flattenRaw(
  value: unknown,
  prefix = '',
  out = new Map<string, string>(),
): Map<string, string> {
  if (typeof value === 'string') {
    out.set(prefix, value)
    return out
  }
  if (value === null || typeof value !== 'object') return out
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    flattenRaw(child, prefix === '' ? key : `${prefix}.${key}`, out)
  }
  return out
}

/** 源码里出现的文案键，全文件只扫一次。 */
let sourceKeys = new Map<string, string[]>()

before(async () => {
  sourceKeys = await collectSourceKeys()
})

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

  it('宿主清单消费的 meta 中英对齐', async () => {
    const zh = flattenRaw(JSON.parse(await readFile(RAW_ZH, 'utf8')))
    const en = flattenRaw(JSON.parse(await readFile(RAW_EN, 'utf8')))
    const zhMeta = [...zh].filter(([key]) => key.startsWith('meta.'))
    const enMeta = [...en].filter(([key]) => key.startsWith('meta.'))
    assert.deepEqual(
      zhMeta.map(([key]) => key),
      enMeta.map(([key]) => key),
      'meta 被宿主插件清单直接读取，中英必须同名',
    )
    for (const [key, value] of zhMeta) {
      assert.ok(value.trim() !== '', `locale/zh.json 的 ${key} 为空`)
    }
    for (const [key, value] of enMeta) {
      assert.ok(value.trim() !== '', `locale/en.json 的 ${key} 为空`)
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
      for (const prefix of FIELD_PREFIXES) {
        const full = `${prefix}${key}`
        assert.ok(full in ZH, `locale/zh.json 缺少 ${full}`)
        assert.ok(full in EN, `locale/en.json 缺少 ${full}`)
      }
    }
  })
})

describe('错误码文案', () => {
  it('每个展示型错误码的文案键中英齐全（E_ABORTED 无专属键，异常落卡片兜底 error.internal）', () => {
    const displayed = ERROR_CODES.filter((code) => code !== 'E_ABORTED')
    assert.deepEqual(
      [...displayed].sort(),
      Object.keys(ERROR_I18N_KEY).sort(),
      '除 E_ABORTED 外的错误码与 ERROR_I18N_KEY 必须一一对应',
    )
    assert.equal(ERROR_I18N_KEY.E_ABORTED, undefined, '04-api §6：E_ABORTED 无文案键')
    for (const code of displayed) {
      const key = ERROR_I18N_KEY[code]
      assert.ok(key !== undefined && key in ZH, `locale/zh.json 缺少 ${code} 的 ${key}`)
      assert.ok(key !== undefined && key in EN, `locale/en.json 缺少 ${code} 的 ${key}`)
    }
  })
})

describe('错误码状态与可重试', () => {
  it('HTTP 状态与 04-api §6 码表一致', () => {
    assert.deepEqual(ERROR_STATUS, {
      E_BAD_REQUEST: 400,
      E_AUTH: 403,
      E_NO_MODEL: 409,
      E_TOO_LONG: 413,
      E_ABORTED: 499,
      E_MODEL_FAILED: 502,
      E_INTERNAL: 500,
    })
  })

  it('只有模型失败与内部错误可重试', () => {
    const retryable = ERROR_CODES.filter((code) => ERROR_RETRYABLE[code])
    assert.deepEqual(retryable, ['E_MODEL_FAILED', 'E_INTERNAL'])
  })
})

describe('源码文案键', () => {
  it('src/client 里出现的每个文案键都在两份词典里', () => {
    const unknown = [...sourceKeys]
      .filter(([key]) => !(key in ZH) || !(key in EN))
      .map(([key, owners]) => `${key}（${[...new Set(owners)].join('、')}）`)
    assert.deepEqual(unknown, [], '以下文案键在 locale 里不存在，界面会直接显示键名')
  })

  it('词典里没有无人引用的死键', () => {
    const dynamic = dynamicKeys()
    const dead = Object.keys(ZH).filter(
      (key) => !RETIRED_KEYS.has(key) && !sourceKeys.has(key) && !dynamic.has(key),
    )
    assert.deepEqual(dead, [], '以下文案键没有任何源码引用，属于死键')
  })
})
