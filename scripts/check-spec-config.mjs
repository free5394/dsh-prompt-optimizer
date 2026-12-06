#!/usr/bin/env node
/**
 * 校验编号规格里的「配置项」清单与源码 `CONFIG_KEYS` 一致。
 *
 * 起因 #49（优化卡片交互简化）：移除 `autoStart` 把配置从 7 项降到 6 项后，
 * `docs/spec/03-data-model.md §1` 的配置表、`01-requirements.md` 的 FR-24、
 * `06-ui.md §11` 的设置页表仍写着 7 项含 `autoStart`。`check-spec-paths.mjs`
 * 只验路径存在、`check-locale-keys.mjs` 只验文案键，两条都看不见「规格里的配置
 * 项清单和代码不一致」。这类漂移当时只有人工 Spec 评审抓到。
 *
 * 检查面（三处规格 + 一份源码）：
 * - `src/shared/config.ts` 的 `CONFIG_KEYS` 数组（真值来源）；
 * - `docs/spec/03-data-model.md` 的「## 1. 配置项」表格首列；
 * - `docs/spec/01-requirements.md` 的 `FR-24` 行里反引号包住的配置键；
 * - `docs/spec/06-ui.md` 的「## 11. 设置页」表格里的键列。
 *
 * 任一处的配置键集合与 `CONFIG_KEYS` 不一致（多了已删的键、少了新增的键）即失败。
 * 顺序不判，只判集合——规格表格顺序与源码顺序允许不同。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality` 造夹具验证检查器本身。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArgIndex = process.argv.indexOf('--root')
const repoRoot =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** 从 `src/shared/config.ts` 抽出 `CONFIG_KEYS = [ 'a', 'b' ]` 的键名。 */
function configKeysFromSource(text) {
  const arrayMatch = text.match(/CONFIG_KEYS[^=]*=\s*\[([\s\S]*?)\]/)
  if (arrayMatch === null) return null
  return [...arrayMatch[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2])
}

/** 取某个 `## ...` 小节正文（到下一个二级标题为止）；找不到返回 null。 */
function section(text, heading) {
  const start = text.indexOf(heading)
  if (start < 0) return null
  const rest = text.slice(start + heading.length)
  const next = rest.search(/\n##\s/)
  return next < 0 ? rest : rest.slice(0, next)
}

/** 按行正则收集表格里的键（命中组的第 1 个捕获组）。 */
function tableKeys(block, rowRe) {
  const keys = []
  for (const line of block.split('\n')) {
    const match = line.match(rowRe)
    if (match !== null) keys.push(match[1])
  }
  return keys
}

/** 集合差异：列出实际多出与缺失的键。 */
function diff(name, actual, expected) {
  const problems = []
  for (const key of actual)
    if (!expected.includes(key)) problems.push(`${name} 多出 ${key}（源码已无此项）`)
  for (const key of expected)
    if (!actual.includes(key)) problems.push(`${name} 缺少 ${key}（源码新增未回写）`)
  return problems
}

function main() {
  const srcText = readOrNull(join(repoRoot, 'src', 'shared', 'config.ts'))
  if (srcText === null) {
    console.error('[check-spec-config] 读不到 src/shared/config.ts')
    process.exit(1)
  }
  const keys = configKeysFromSource(srcText)
  if (keys === null) {
    console.error('[check-spec-config] src/shared/config.ts 里找不到 CONFIG_KEYS 数组')
    process.exit(1)
  }

  const problems = []

  // 03 数据结构 §1 配置项表（必需）
  const dataModel = readOrNull(join(repoRoot, 'docs', 'spec', '03-data-model.md'))
  if (dataModel === null) {
    console.error('[check-spec-config] 读不到 docs/spec/03-data-model.md')
    process.exit(1)
  }
  const sec1 = section(dataModel, '## 1. 配置项')
  if (sec1 === null) {
    console.error('[check-spec-config] 03-data-model.md 找不到「## 1. 配置项」小节')
    process.exit(1)
  }
  problems.push(...diff('03-data-model §1', tableKeys(sec1, /^\|\s*`([A-Za-z0-9_-]+)`/), keys))

  // 01 需求 FR-24（存在则校验；文件存在但缺 FR-24 行即失败）
  const requirements = readOrNull(join(repoRoot, 'docs', 'spec', '01-requirements.md'))
  if (requirements !== null) {
    const fr24 = requirements.split('\n').find((line) => /^\|\s*FR-24\s*\|/.test(line))
    if (fr24 === undefined) {
      console.error('[check-spec-config] 01-requirements.md 找不到 FR-24 行')
      process.exit(1)
    }
    const listed = [...fr24.matchAll(/`([A-Za-z0-9_-]+)`/g)]
      .map((m) => m[1])
      .filter((token) => /^[a-z]/.test(token))
    problems.push(...diff('01-requirements FR-24', listed, keys))
  }

  // 06 UI §11 设置页（存在则校验；文件存在但缺 §11 小节即失败）
  const ui = readOrNull(join(repoRoot, 'docs', 'spec', '06-ui.md'))
  if (ui !== null) {
    const sec11 = section(ui, '## 11. 设置页')
    if (sec11 === null) {
      console.error('[check-spec-config] 06-ui.md 找不到「## 11. 设置页」小节')
      process.exit(1)
    }
    problems.push(
      ...diff('06-ui §11', tableKeys(sec11, /^\|\s*\d+\s*\|\s*`([A-Za-z0-9_-]+)`/), keys),
    )
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-spec-config] ${problem}`)
    console.error(
      '[check-spec-config] 规格里的配置项清单和 src/shared/config.ts 的 CONFIG_KEYS 不一致：改配置后回写规格三处。',
    )
    process.exit(1)
  }

  console.log(
    `[check-spec-config] 配置项一致：${keys.length} 项（03 §1 / 01 FR-24 / 06 §11 与 CONFIG_KEYS 对齐）`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-spec-config] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
