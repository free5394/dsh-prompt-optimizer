#!/usr/bin/env node
/**
 * 校验 .oxlintrc.json 里显式配置的规则是否真的生效。
 *
 * oxlint 的规则按插件门控：规则写进配置、对应插件没加载时，规则既不报错也不生效。
 * 判定不靠猜「哪些插件默认开启」，而是读 `oxlint --rules` 的表格——它的「启用」列
 * 反映真实状态（插件未加载时该列为空，实测 typescript 插件即如此）。
 *
 * 覆盖范围：rules 与 overrides[].rules 里显式配置的规则。
 * 不覆盖：categories 展开出来的规则——数量与来源由 oxlint 内建决定，没法从配置侧
 * 反推「应该有哪些插件」，因此这里不假装能校验它。
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const configPath = join(repoRoot, '.oxlintrc.json')

/** 去掉 JSONC 的注释，字符串里的 // 不动。 */
function stripComments(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      continue
    }
    if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      out += '\n'
      continue
    }
    if (char === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    out += char
  }
  return out
}

/** 去掉尾逗号，字符串里的 `,}` 不动。 */
function stripTrailingCommas(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (inString) {
      out += char
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      out += char
      continue
    }
    if (char === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j])) j += 1
      if (text[j] === '}' || text[j] === ']') continue
    }
    out += char
  }
  return out
}

/** oxlint 的 bin：`node scripts/...` 直跑时 PATH 里没有 oxlint，按包内路径找。 */
function resolveOxlintBin() {
  const require = createRequire(import.meta.url)
  const pkgPath = require.resolve('oxlint/package.json')
  return join(dirname(pkgPath), 'bin', 'oxlint')
}

/**
 * 读 `oxlint --rules` 的表格。表里规则用不带前缀的裸名，同名可能分属多个插件。
 * 表格边框在 Windows 上是 `|`、在 Linux 上是 `│`，列位置也可能随版本增减，所以按表头定位列。
 */
function readRuleTable() {
  const attempts = []
  const runViaNode = spawnSync(process.execPath, [resolveOxlintBin(), '--rules'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  attempts.push({ how: 'node bin/oxlint', result: runViaNode })
  const output = combine(runViaNode)
  const rows = parseRows(output)
  if (rows.length > 0) return rows

  // 有的平台/构建把 --rules 打到 stderr，或者干脆不出表格；直接执行二进制再试一次。
  const direct = spawnSync(resolveOxlintBin(), ['--rules'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  attempts.push({ how: 'bin/oxlint', result: direct })
  const directRows = parseRows(combine(direct))
  if (directRows.length > 0) return directRows

  const detail = attempts
    .map(({ how, result }) => {
      const out = combine(result)
      const head = out.split(/\r?\n/).slice(0, 6).join('\n')
      return `- ${how}: status=${result.status} signal=${result.signal ?? '-'} bytes=${out.length}\n${head}`
    })
    .join('\n')
  throw new Error(`--rules 没吐出可解析的规则表\n${detail}`)
}

/** 把 stdout 与 stderr 合起来：不同平台的 oxlint 往哪个流打不一定。 */
function combine(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`
}

/** 解析 `--rules` 的表格。边框可能是 `|` 或 `│`，列位置按表头定位。 */
function parseRows(output) {
  const rows = []
  let pluginIdx = 2
  let enabledIdx = 4
  for (const line of output.split(/\r?\n/)) {
    if (!/[|│]/.test(line)) continue
    const cells = line.split(/[|│]/).map((cell) => cell.trim())
    const name = cells[1] ?? ''
    if (!name || /^[-—]+$/.test(name)) continue
    if (/^rule(\s+name)?$/i.test(name) || name === '规则') {
      const source = cells.findIndex((cell) => /^source$/i.test(cell))
      const enabled = cells.findIndex((cell) => /^enabled/i.test(cell))
      if (source > 0) pluginIdx = source
      if (enabled > 0) enabledIdx = enabled
      continue
    }
    rows.push({
      name,
      plugin: cells[pluginIdx] ?? '',
      enabled: (cells[enabledIdx] ?? '') !== '',
    })
  }
  return rows
}

/** 按配置里的写法定位规则：`plugin/rule` 精确匹配，裸名匹配任一启用的同名规则。 */
function findRule(rows, configuredName) {
  const slash = configuredName.indexOf('/')
  if (slash > 0) {
    const plugin = configuredName.slice(0, slash)
    const name = configuredName.slice(slash + 1)
    const hit = rows.find((row) => row.plugin === plugin && row.name === name)
    return hit ? { found: true, enabled: hit.enabled, plugin } : { found: false }
  }
  const sameName = rows.filter((row) => row.name === configuredName)
  if (sameName.length === 0) return { found: false }
  const enabled = sameName.some((row) => row.enabled)
  return { found: true, enabled, plugin: sameName.map((row) => row.plugin).join(' / ') }
}

function severityOf(value) {
  if (Array.isArray(value)) return severityOf(value[0])
  if (value === 0 || value === 'off') return 'off'
  if (value === 1 || value === 'warn') return 'warn'
  if (value === 2 || value === 'error') return 'error'
  return String(value)
}

function collectConfigured(config) {
  const list = []
  for (const [name, value] of Object.entries(config.rules ?? {})) {
    list.push({ name, severity: severityOf(value), where: 'rules' })
  }
  const overrides = config.overrides ?? []
  overrides.forEach((override, index) => {
    for (const [name, value] of Object.entries(override.rules ?? {})) {
      list.push({ name, severity: severityOf(value), where: `overrides[${index}].rules` })
    }
  })
  return list
}

function main() {
  let config
  try {
    const raw = readFileSync(configPath, 'utf8')
    config = JSON.parse(stripTrailingCommas(stripComments(raw)))
  } catch (error) {
    console.error(`[check-lint-rules] 读不出 ${configPath}：${error.message}`)
    process.exit(1)
  }

  let table
  try {
    table = readRuleTable()
  } catch (error) {
    console.error(`[check-lint-rules] 跑不了 oxlint --rules：${error.message}`)
    process.exit(1)
  }

  const configured = collectConfigured(config)
  const active = configured.filter((rule) => rule.severity !== 'off')
  const off = configured.filter((rule) => rule.severity === 'off')

  const problems = []
  for (const rule of active) {
    const hit = findRule(table, rule.name)
    if (!hit.found) {
      problems.push(
        `${rule.name}（${rule.where}）：oxlint 的规则表里没有这条，名字可能拼错、被移除，或写成了别名`,
      )
      continue
    }
    if (!hit.enabled) {
      problems.push(
        `${rule.name}（${rule.where}）：配置为 ${rule.severity}，但 oxlint 没启用它——插件 "${hit.plugin}" 没加载`,
      )
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-lint-rules] ${problem}`)
    console.error('[check-lint-rules] 这些规则写在配置里但不会触发，先修配置或 plugins 再提交。')
    process.exit(1)
  }

  console.log(
    `[check-lint-rules] 显式配置 ${configured.length} 条：${active.length} 条已生效，` +
      `${off.length} 条 off 跳过（categories 展开的规则不在本检查范围）`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-lint-rules] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
