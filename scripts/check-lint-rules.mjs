#!/usr/bin/env node
/**
 * 校验 .oxlintrc.json 里配置的规则是否真的生效。
 *
 * oxlint 的规则按插件门控：规则写进配置、对应插件没加载时，规则既不报错也不生效
 * （`ban-ts-comment` 就这样空转过四个提交）。判定方式：
 *
 * - 配置声明了 `plugins` 时，oxlint 只加载这些插件，外加 `eslint` 内建规则。
 *   实测（oxlint 1.96.0，`plugins: ["react","typescript"]` 下逐插件探针）：
 *   eslint/eqeqeq 生效；typescript 需显式列出；unicorn、oxc、import、node、
 *   promise、jest、vitest、jsx-a11y 列不列都不生效。所以隐式集只有 eslint。
 * - 因此每条生效规则都必须写成 `plugin/rule`，且 plugin 在 `plugins` 里（或为
 *   eslint）。裸名无法判定归属插件，直接报错要求补前缀——宁可让配置多写五个
 *   字符，也不放一条会静默失效的规则进来。
 * - 配置完全没声明 `plugins` 时，插件集由 oxlint 默认值决定，静态推导不出来，
 *   自检跳过并说明原因（别假装它检查过）。
 *
 * 不覆盖：`categories` 展开的规则——它们的来源与数量由 oxlint 内建决定。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const configArgIndex = process.argv.indexOf('--config')
const configPath =
  configArgIndex > -1 && process.argv[configArgIndex + 1]
    ? resolve(process.cwd(), process.argv[configArgIndex + 1])
    : join(repoRoot, '.oxlintrc.json')

/** 声明 `plugins` 时仍然生效的插件：eslint 的内建 js 规则。实测见文件头。 */
const IMPLICIT_PLUGINS = new Set(['eslint'])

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

  const configured = collectConfigured(config)
  const active = configured.filter((rule) => rule.severity !== 'off')
  const off = configured.filter((rule) => rule.severity === 'off')

  if (!Array.isArray(config.plugins)) {
    // 声明了规则却没声明 plugins，是最容易漏掉插件的场景；不能当「没问题」放行。
    if (active.length > 0) {
      console.error(
        `[check-lint-rules] 配置有 ${active.length} 条生效规则，却没有 plugins 数组：` +
          '插件集不可判定，插件名写错时规则会静默不触发。补上 plugins 再提交。',
      )
      process.exit(1)
    }
    console.log('[check-lint-rules] 配置没有声明 plugins，且没有生效规则，跳过')
    return
  }

  const loaded = new Set([...config.plugins, ...IMPLICIT_PLUGINS])
  const problems = []
  for (const rule of active) {
    const slash = rule.name.indexOf('/')
    if (slash <= 0) {
      problems.push(
        `${rule.name}（${rule.where}）：没写插件前缀，无法判断归属插件——改成 "eslint/${rule.name}" 这类写法`,
      )
      continue
    }
    const plugin = rule.name.slice(0, slash)
    if (!loaded.has(plugin)) {
      problems.push(
        `${rule.name}（${rule.where}）：插件 "${plugin}" 没在 plugins 里（当前：${[...loaded].join(', ')}），这条规则不会触发`,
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
