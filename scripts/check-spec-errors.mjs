#!/usr/bin/env node
/**
 * 校验「错误码数量」在规格与源码间口径一致。
 *
 * 起因：`00-overview.md` S-09 曾写「六类错误码；五类展示可读文案」，`01` FR-27 写
 * 「前五类展示」、`09` T-19 写「六类 + E_INTERNAL」，而 `errors.ts` 实际是 7 个码、
 * 6 个有文案键。三处口径互斥，`check-spec-paths` 与 `check-locale-keys` 都抓不到。
 *
 * 检查面：
 * - 真值：`src/shared/errors.ts` 的 `ERROR_CODES` 项数 N；
 * - `03-data-model.md §5` 与 `04-api.md §6` 的错误码表行数必须等于 N；
 * - `00` S-09、`01` FR-27、`09` T-19 三行里「N 个错误码」的数字必须等于 N。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality`。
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

function section(text, heading) {
  const start = text.indexOf(heading)
  if (start < 0) return null
  const rest = text.slice(start + heading.length)
  const next = rest.search(/\n##\s/)
  return next < 0 ? rest : rest.slice(0, next)
}

/** `ERROR_CODES` 的项数。 */
function errorCodeCount(text) {
  const m = text.match(/ERROR_CODES[^=]*=\s*\[([\s\S]*?)\]/)
  if (m === null) return null
  return [...m[1].matchAll(/'([A-Z_]+)'/g)].length
}

/** 表格里以 `E_XXX` 开头的行数。 */
function errorTableRows(block) {
  return block.split('\n').filter((line) => /^\|\s*`E_[A-Z_]+`/.test(line)).length
}

/** 取命中正则的第一行。 */
function findLine(text, re) {
  return text.split('\n').find((line) => re.test(line))
}

/** 从一行里抽「N 个错误码」的 N；抽不到返回 null。 */
function claimedCount(line) {
  if (line === undefined) return null
  const m = line.match(/(\d+)\s*个错误码/)
  return m === null ? null : Number(m[1])
}

function main() {
  const srcText = readOrNull(join(repoRoot, 'src', 'shared', 'errors.ts'))
  if (srcText === null) {
    console.error('[check-spec-errors] 读不到 src/shared/errors.ts')
    process.exit(1)
  }
  const n = errorCodeCount(srcText)
  if (n === null) {
    console.error('[check-spec-errors] src/shared/errors.ts 里找不到 ERROR_CODES 数组')
    process.exit(1)
  }

  const problems = []

  const dataModel = readOrNull(join(repoRoot, 'docs', 'spec', '03-data-model.md'))
  if (dataModel === null) {
    console.error('[check-spec-errors] 读不到 docs/spec/03-data-model.md')
    process.exit(1)
  }
  const sec5 = section(dataModel, '## 5. ')
  if (sec5 === null) {
    console.error('[check-spec-errors] 03-data-model.md 找不到「## 5.」小节')
    process.exit(1)
  }
  const rows03 = errorTableRows(sec5)
  if (rows03 !== n)
    problems.push(`03-data-model §5 错误码表 ${rows03} 行，源码 ERROR_CODES ${n} 项`)

  const api = readOrNull(join(repoRoot, 'docs', 'spec', '04-api.md'))
  if (api === null) {
    problems.push('读不到 docs/spec/04-api.md')
  } else {
    const sec6 = section(api, '## 6. ')
    if (sec6 === null) {
      problems.push('04-api.md 找不到「## 6.」小节')
    } else {
      const rows04 = errorTableRows(sec6)
      if (rows04 !== n) problems.push(`04-api §6 错误码表 ${rows04} 行，源码 ERROR_CODES ${n} 项`)
    }
  }

  const claims = [
    ['00-overview S-09', 'docs/spec/00-overview.md', /^\|\s*S-09\s*\|/],
    ['01-requirements FR-27', 'docs/spec/01-requirements.md', /^\|\s*FR-27\s*\|/],
    ['09-plan T-19', 'docs/spec/09-plan.md', /^\|\s*T-19\s*\|/],
  ]
  for (const [label, rel, re] of claims) {
    const text = readOrNull(join(repoRoot, rel))
    if (text === null) {
      problems.push(`${label} 读不到 ${rel}`)
      continue
    }
    const line = findLine(text, re)
    const claimed = claimedCount(line)
    if (claimed === null) problems.push(`${label} 找不到「N 个错误码」的表述`)
    else if (claimed !== n) problems.push(`${label} 写 ${claimed} 个错误码，源码是 ${n} 个`)
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-spec-errors] ${problem}`)
    console.error(
      '[check-spec-errors] 错误码数量口径与 src/shared/errors.ts 不一致：统一成同一数字。',
    )
    process.exit(1)
  }
  console.log(
    `[check-spec-errors] 错误码口径一致：${n} 个（03 §5 / 04 §6 表行数与 00/01/09 表述对齐）`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-spec-errors] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
