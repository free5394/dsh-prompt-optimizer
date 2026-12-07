#!/usr/bin/env node
/**
 * 校验 `docs/spec/03-data-model.md §2` 的客户端状态模型与 `src/shared/card.ts` 一致。
 *
 * 起因：`CardState` 曾在规格里保留 `countdownLeft`、`direction`，实现却是
 * `countdownEndsAt`、`templates`、`stopped`；`PendingRun` 用 `null` 而实现用缺省。
 * 这类「字段集漂移」`check-spec-paths`（只看路径）、`check-spec-config`（只看配置键）
 * 都看不见，过去只能靠人工 spec 评审。
 *
 * 检查面：`CardState` / `PendingRun` / `DraftSnapshot` 的字段名集合，以及
 * `CardPhase` 的字面量集合（规格大写、代码小写，按大小写无关比较）。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality` 造夹具。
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

/** 取某个 `## ...` 小节正文（到下一个二级标题为止）。 */
function section(text, heading) {
  const start = text.indexOf(heading)
  if (start < 0) return null
  const rest = text.slice(start + heading.length)
  const next = rest.search(/\n##\s/)
  return next < 0 ? rest : rest.slice(0, next)
}

/** 取 ```ts 代码块正文（第一个）。 */
function codeBlock(block) {
  const m = block.match(/```(?:ts|typescript)\n([\s\S]*?)```/)
  return m === null ? null : m[1]
}

/** 抽 `interface NAME { ... }` 的字段名集合。 */
function interfaceFields(text, name) {
  const re = new RegExp(`interface\\s+${name}\\s*\\{([\\s\\S]*?)\\n\\}`)
  const m = text.match(re)
  if (m === null) return null
  const fields = new Set()
  for (const line of m[1].split('\n')) {
    const fm = line.match(/^\s*(?:readonly\s+)?([A-Za-z0-9_]+)\??\s*:/)
    if (fm !== null) fields.add(fm[1])
  }
  return fields
}

/** 抽 `type NAME = 'a' | 'b' ...` 的字面量集合（统一小写）。 */
function unionLiterals(text, name) {
  const re = new RegExp(`type\\s+${name}\\s*=([\\s\\S]*?)(?:\\n\\n|\\n(?=export|interface|type)|$)`)
  const m = text.match(re)
  if (m === null) return null
  const set = new Set()
  for (const lit of m[1].matchAll(/'([^']+)'/g)) set.add(lit[1].toLowerCase())
  return set
}

function diff(name, specSet, codeSet) {
  const problems = []
  for (const f of specSet) if (!codeSet.has(f)) problems.push(`${name}.${f}（规格有、代码无）`)
  for (const f of codeSet) if (!specSet.has(f)) problems.push(`${name}.${f}（代码有、规格未写）`)
  return problems
}

function main() {
  const specText = readOrNull(join(repoRoot, 'docs', 'spec', '03-data-model.md'))
  const srcText = readOrNull(join(repoRoot, 'src', 'shared', 'card.ts'))
  if (specText === null || srcText === null) {
    console.error('[check-spec-card-state] 读不到 03-data-model.md 或 src/shared/card.ts')
    process.exit(1)
  }
  const sec = section(specText, '## 2. ')
  if (sec === null) {
    console.error('[check-spec-card-state] 03-data-model.md 找不到「## 2.」小节')
    process.exit(1)
  }
  const specCode = codeBlock(sec)
  if (specCode === null) {
    console.error('[check-spec-card-state] 03-data-model.md §2 找不到 ts 代码块')
    process.exit(1)
  }

  const problems = []
  for (const name of ['CardState', 'PendingRun', 'DraftSnapshot']) {
    const specFields = interfaceFields(specCode, name)
    const codeFields = interfaceFields(srcText, name)
    if (specFields === null || codeFields === null) {
      problems.push(`找不到 ${name} 的 interface 定义（规格或代码）`)
      continue
    }
    problems.push(...diff(name, specFields, codeFields))
  }

  const specPhase = unionLiterals(specCode, 'CardPhase')
  const codePhase = unionLiterals(srcText, 'CardPhase')
  if (specPhase === null || codePhase === null) {
    problems.push('找不到 CardPhase 的字面量定义（规格或代码）')
  } else {
    for (const p of specPhase)
      if (!codePhase.has(p)) problems.push(`CardPhase.${p}（规格有、代码无）`)
    for (const p of codePhase)
      if (!specPhase.has(p)) problems.push(`CardPhase.${p}（代码有、规格未写）`)
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-spec-card-state] ${problem}`)
    console.error(
      '[check-spec-card-state] 规格 §2 的状态模型与 src/shared/card.ts 不一致：改字段后回写规格。',
    )
    process.exit(1)
  }
  console.log(
    '[check-spec-card-state] 状态模型一致：CardState / PendingRun / DraftSnapshot 字段与 CardPhase 与 card.ts 对齐',
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-spec-card-state] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
