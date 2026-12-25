#!/usr/bin/env node
/**
 * 校验「错误码数量」在规格与源码间口径一致。
 *
 * 起因：`00-overview.md` S-09 曾写「六类错误码；五类展示可读文案」，`01` FR-27 写
 * 「前五类展示」、另有计划表写「六类 + E_INTERNAL」，而 `errors.ts` 实际是 7 个码、
 * 6 个有文案键。三处口径互斥，`check-spec-paths` 与 `check-locale-keys` 都抓不到。
 *
 * 检查面：
 * - 真值：`src/shared/errors.ts` 的 `ERROR_CODES` 项数 N；
 * - `03-data-model.md §5` 与 `04-api.md §6` 的错误码表行数必须等于 N；
 * - `00` S-09、`01` FR-27 两行里「N 个错误码」的数字必须等于 N。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality`。
 */

import { join } from 'node:path'
import { readOrNull, repoRootFromHere, rootFromArgv, runMain, section } from './check-lib.mjs'
import { abort, failProblems } from './check-lib.mjs'

const repoRoot = rootFromArgv(repoRootFromHere())

/** `ERROR_CODES` 的码名列表。 */
function errorCodes(text) {
  const m = text.match(/ERROR_CODES[^=]*=\s*\[([\s\S]*?)\]/)
  if (m === null) return null
  return [...m[1].matchAll(/'([A-Z_]+)'/g)].map((item) => item[1])
}

/** 表格里以 `E_XXX` 开头的码名列表。 */
function errorTableCodes(block) {
  const codes = []
  for (const line of block.split('\n')) {
    const m = line.match(/^\|\s*`(E_[A-Z_]+)`/)
    if (m !== null) codes.push(m[1])
  }
  return codes
}

/** 对比某张错误码表与源码 `ERROR_CODES` 的项数与码名集合。 */
function compareErrorTable(label, tableCodes, expectedCodes, problems) {
  const n = expectedCodes.length
  if (tableCodes.length !== n) {
    problems.push(`${label} 错误码表 ${tableCodes.length} 行，源码 ERROR_CODES ${n} 项`)
  }
  const seen = new Set()
  const dup = []
  for (const code of tableCodes) {
    if (seen.has(code)) dup.push(code)
    seen.add(code)
  }
  if (dup.length > 0) {
    problems.push(`${label} 错误码表存在重复项：${dup.join('、')}`)
  }
  const expectedSet = new Set(expectedCodes)
  const missing = expectedCodes.filter((code) => !seen.has(code))
  const extra = [...seen].filter((code) => !expectedSet.has(code))
  if (missing.length > 0) {
    problems.push(`${label} 缺少源码 ERROR_CODES 中的码：${missing.join('、')}`)
  }
  if (extra.length > 0) {
    problems.push(`${label} 含源码 ERROR_CODES 不存在的码：${extra.join('、')}`)
  }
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
  if (srcText === null) abort('[check-spec-errors] 读不到 src/shared/errors.ts')
  const codes = errorCodes(srcText)
  if (codes === null) abort('[check-spec-errors] src/shared/errors.ts 里找不到 ERROR_CODES 数组')
  const n = codes.length

  const problems = []

  const dataModel = readOrNull(join(repoRoot, 'docs', 'spec', '03-data-model.md'))
  if (dataModel === null) abort('[check-spec-errors] 读不到 docs/spec/03-data-model.md')
  const sec5 = section(dataModel, '## 5. ')
  if (sec5 === null) abort('[check-spec-errors] 03-data-model.md 找不到「## 5.」小节')
  compareErrorTable('03-data-model §5', errorTableCodes(sec5), codes, problems)

  const api = readOrNull(join(repoRoot, 'docs', 'spec', '04-api.md'))
  if (api === null) {
    problems.push('读不到 docs/spec/04-api.md')
  } else {
    const sec6 = section(api, '## 6. ')
    if (sec6 === null) {
      problems.push('04-api.md 找不到「## 6.」小节')
    } else {
      compareErrorTable('04-api §6', errorTableCodes(sec6), codes, problems)
    }
  }

  const claims = [
    ['00-overview S-09', 'docs/spec/00-overview.md', /^\|\s*S-09\s*\|/],
    ['01-requirements FR-27', 'docs/spec/01-requirements.md', /^\|\s*FR-27\s*\|/],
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

  failProblems(
    problems,
    '[check-spec-errors] 错误码口径（项数或码名集合）与 src/shared/errors.ts 不一致：统一后再提交。',
  )
  console.log(
    `[check-spec-errors] 错误码口径一致：${n} 个（03 §5 / 04 §6 项数与码名集合、00/01 表述均对齐）`,
  )
}

runMain(main, 'check-spec-errors')
