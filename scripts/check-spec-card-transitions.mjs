#!/usr/bin/env node
/**
 * 规格状态迁移表（`docs/spec/02-flows.md` §8 的 TM 行）与状态机（`src/shared/card.ts`）的相位集合比对。
 *
 * `check-spec-card-state` 比的是 `03-data-model.md` §2 的状态**模型**（字段定义），本文件比的是
 * `02-flows.md` §8 的状态**迁移**（谁在什么事件下走到哪个相位）。两者查的不是同一件事：
 * #79 把「点击即折叠」写进 02 的表，`card.ts` 也照着改了，但若只改一处，模型检查仍然全绿——
 * 因为字段一个没变。这条门禁补的就是那类漏：表里写了个不相干的相位，或代码加了相位而 02 没跟上。
 *
 * 只比相位词表：事件名与副作用是散文，机器判不了，靠评审。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality` 造夹具。
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argRoot = process.argv.indexOf('--root')
const root = argRoot === -1 ? ROOT : resolve(process.argv[argRoot + 1])

const SPEC_FILE = 'docs/spec/02-flows.md'
const SOURCE_FILE = 'src/shared/card.ts'

function read(relative) {
  try {
    return readFileSync(resolve(root, relative), 'utf8')
  } catch {
    return undefined
  }
}

function codePhases() {
  const source = read(SOURCE_FILE)
  if (source === undefined) return undefined
  // 联合类型常换行写：`export type CardPhase =\n  | 'ready'\n  | 'done'`。
  // 先截到类型别名的主体（下一个空行或下一个顶层声明之前），再扫单引号里的成员。
  const match = /export type CardPhase =([\s\S]*?)(?:\n\s*\n|\nexport |$)/.exec(source)
  if (match === null) return undefined
  return new Set([...match[1].matchAll(/'([a-z_-]+)'/gi)].map((item) => item[1].toLowerCase()))
}

function specPhases(content, universe) {
  const start = content.indexOf('## 8. 状态迁移表')
  if (start === -1) return undefined
  const rest = content.slice(start)
  const end = rest.search(/\n## /)
  const table = end === -1 ? rest : rest.slice(0, end)
  const found = new Set()
  const ghosts = new Set()
  const removed = new Set()
  // 只记「`X` 相位已移除」这种紧贴写法；TM-05 括号里是 `EMPTY → CLOSED` 的原迁移，`CLOSED` 仍在用。
  for (const match of table.matchAll(/（[^）]*）/gu)) {
    for (const item of match[0].matchAll(/`([a-z_-]+)`[^`]*已移除/gi)) {
      removed.add(item[1].toLowerCase())
    }
  }
  for (const line of table.split('\n')) {
    if (!line.trimStart().startsWith('|')) continue
    // 只比「起始」与「终止」两栏（第 1、4 个单元格）：事件与副作用里的 `draftRev`、
    // `templateId` 是字段名，不是相位。表头行在这两栏是中文，不会命中。
    const cells = line.split('|')
    for (const index of [1, 4]) {
      for (const item of (cells[index] ?? '').matchAll(/`([a-z_-]+)`/gi)) {
        const phase = item[1].toLowerCase()
        if (universe.has(phase)) found.add(phase)
        else ghosts.add(phase)
      }
    }
  }
  for (const phase of removed) found.delete(phase)
  return { found, ghosts }
}

const code = codePhases()
// 词表 = 代码里的相位 ∪ 已移除的历史相位（`EMPTY` 这类，允许继续留在散文里）。
const KNOWN_RETIRED = new Set(['empty'])
const universe = code === undefined ? undefined : new Set([...code, ...KNOWN_RETIRED])
const spec = universe === undefined ? undefined : specPhases(read(SPEC_FILE) ?? '', universe)

if (code === undefined || spec === undefined || code.size === 0) {
  console.error(
    `[check-spec-card-transitions] 读不到 ${SOURCE_FILE} 的 CardPhase，或 ${SPEC_FILE} 缺 §8 状态迁移表`,
  )
  process.exit(1)
}

const missingInSpec = [...code].filter((phase) => !spec.found.has(phase)).sort()
const missingInCode = [...spec.ghosts].sort()

if (missingInSpec.length === 0 && missingInCode.length === 0) {
  console.log(
    `[check-spec-card-transitions] ${code.size} 个相位在 02 §8 与 card.ts 中对得上：${[...code].sort().join('、')}`,
  )
  process.exit(0)
}

console.error('[check-spec-card-transitions] 状态迁移表与状态机不一致：')
for (const phase of missingInSpec) {
  console.error(`  card.ts 有 ${phase}，02 §8 没有任何一条 TM 行用到它`)
}
for (const phase of missingInCode) {
  console.error(`  02 §8 用了 ${phase}，card.ts 的 CardPhase 里没有它`)
}
process.exit(1)
