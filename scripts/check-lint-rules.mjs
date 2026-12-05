// 校验 .oxlintrc.json 里每条生效规则所依赖的插件都已启用。
//
// 为什么需要：oxlint 的规则按插件门控。规则写进配置、插件没列进 plugins 时，
// 规则在 `oxlint --rules` 里仍然可见，但一条都不会触发——配置看着全绿，实际是空规则。
// 这类失效没有任何输出，只有机器能兜住。

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CONFIG_PATH = '.oxlintrc.json'

// oxlint 的内建插件不需要列进 `plugins`，列了反而会报未知插件。
const IMPLICIT_PLUGINS = new Set(['eslint'])

/** 定位 oxlint 可执行入口，不依赖 PATH（直接 `node scripts/…` 跑时 PATH 里没有它）。 */
function resolveOxlintBin() {
  const require = createRequire(import.meta.url)
  try {
    return join(dirname(require.resolve('oxlint/package.json')), 'bin', 'oxlint')
  } catch {
    // pnpm 的 node_modules 布局下走相对路径兜底
    const local = join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      'node_modules',
      'oxlint',
      'bin',
      'oxlint',
    )
    if (existsSync(local)) return local
    throw new Error('[check-lint-rules] 找不到 oxlint，请先 pnpm install')
  }
}

/** 去掉 JSONC 的注释与尾逗号，字符串内的 // 与 /* 不受影响。 */
function parseJsonc(text) {
  let out = ''
  let inString = false
  let inLineComment = false
  let inBlockComment = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    const next = text[i + 1]

    if (inLineComment) {
      if (char === '\n') {
        inLineComment = false
        out += char
      }
      continue
    }
    if (inBlockComment) {
      if (char === '*' && next === '/') {
        inBlockComment = false
        i += 1
      }
      continue
    }
    if (inString) {
      out += char
      if (char === '\\') {
        out += next
        i += 1
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      continue
    }
    if (char === '/' && next === '/') {
      inLineComment = true
      i += 1
      continue
    }
    if (char === '/' && next === '*') {
      inBlockComment = true
      i += 1
      continue
    }
    out += char
  }

  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

/** 从 `oxlint --rules` 的表格里解析「规则名 → 所属插件」。 */
function readRuleSources() {
  let table
  try {
    table = execFileSync(process.execPath, [resolveOxlintBin(), '--rules'], { encoding: 'utf8' })
  } catch (error) {
    // oxlint 自己会拒绝解析含未知规则的配置，这里把原始输出交出来，不吞错误。
    const detail = String(error.stdout ?? error.message).trim()
    throw new Error(`[check-lint-rules] oxlint 无法解析 ${CONFIG_PATH}：\n${detail}`)
  }
  const sources = new Map()

  for (const line of table.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim())
    // 表格行形如 `| 规则名 | 插件 | 默认 | 启用 | 可修 |`
    if (cells.length < 4 || cells[0] !== '') continue
    const rule = cells[1]
    const source = cells[2]
    if (!rule || !source || rule === 'Rule name' || rule.startsWith('-')) continue
    sources.set(rule, source)
  }

  return sources
}

function main() {
  const config = parseJsonc(readFileSync(CONFIG_PATH, 'utf8'))
  const enabledPlugins = new Set(config.plugins ?? [])
  const ruleSettings = config.rules ?? {}
  const sources = readRuleSources()

  const inert = []
  const unknown = []

  for (const [rule, setting] of Object.entries(ruleSettings)) {
    if (setting === 'off' || (Array.isArray(setting) && setting[0] === 'off')) continue

    const [prefix, bare] = rule.includes('/') ? rule.split('/') : [undefined, rule]
    const plugin = prefix ?? sources.get(bare)

    if (!plugin) {
      unknown.push(rule)
      continue
    }
    if (IMPLICIT_PLUGINS.has(plugin)) continue
    if (!enabledPlugins.has(plugin)) {
      inert.push({ rule, plugin })
    }
  }

  if (unknown.length > 0) {
    console.error(`[check-lint-rules] 配置里出现 oxlint 不认识的规则：${unknown.join(', ')}`)
  }

  if (inert.length > 0) {
    console.error('[check-lint-rules] 以下规则的插件未启用，写在配置里也不会触发：')
    for (const { rule, plugin } of inert) {
      console.error(`  - ${rule}（需要 plugins 含 "${plugin}"）`)
    }
    console.error(`[check-lint-rules] 当前 plugins：${[...enabledPlugins].join(', ') || '（空）'}`)
  }

  if (unknown.length > 0 || inert.length > 0) {
    process.exitCode = 1
    return
  }

  const checked = Object.keys(ruleSettings).length
  console.log(
    `[check-lint-rules] ${checked} 条规则全部可触发（plugins：${[...enabledPlugins].join(', ')}）`,
  )
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
