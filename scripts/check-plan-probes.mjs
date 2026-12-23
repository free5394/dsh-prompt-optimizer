#!/usr/bin/env node
/**
 * 校验 `docs/development/plans/` 下**新增**的计划文档带「高风险实现假设」格。
 *
 * 起因：2026-12-21 复盘。`docs/agents/plan-template.md` 早就要求落笔前填这一格，但它是
 * 靠自觉的散文约定——23 份计划里只有 3 份真填了。三区样式统一那轮跳过了它，代价是三处
 * 只有上真机才暴露的返工：`locale/retired.json` 放在 `locale/` 下被宿主当展示清单扫、
 * 探针采样点落在「原文」视图取到 textarea、以及一个「未定义 `var()` 会解析成 `var(...)`
 * 字样」的假设被当成事实、连错三次。这三条都是「5 分钟最小脚本就能验掉」的类型。
 *
 * 判定（只查本分支新增的文件，不追溯存量）：
 *
 * 1. 每个新增计划文档必须含机器可读块：`<!-- risk-probe: none -->`（确无高风险假设）或
 *    `<!-- risk-probe: table -->`（下方紧跟一张「假设 | 最小验证脚本 | 实测结果 | 计划是否改道」的表）。
 * 2. 选 `table` 时表必须至少一行数据，且四列都不为空、不留「【待填】」。
 *
 * 为什么只查新增：存量 20 份补不动也不该补——那是历史产物，改它们只会制造噪音提交。
 * 边界取「与本分支共同祖先相比新增的 `docs/development/plans/*.md`」，这样 rebase / cherry-pick
 * 不会把老文档重新判一遍。
 *
 * 不覆盖：假设填得对不对、探针是否真跑了——那是评审的事，机器判不了。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  abort,
  failProblems,
  gitAt,
  repoRootFromHere,
  rootFromArgv,
  runMain,
} from './check-lib.mjs'

const root = rootFromArgv(repoRootFromHere())

/** 计划文档目录（仓库相对 POSIX）。 */
const PLAN_DIR = 'docs/development/plans/'

/** 机器可读块。 */
const MARKER = /<!--\s*risk-probe:\s*(none|table)\s*-->/g

/** 表头四列的期望顺序；写成常量便于报错文案指出「缺哪一列」。 */
const COLUMNS = ['假设', '最小验证脚本', '实测结果', '计划是否改道']

/**
 * 本分支相对共同祖先新增的计划文档；读不到 git 时返回 null（由调用方报错）。
 *
 * 所有 git 调用都必须 `cwd: root` 且剥掉 `GIT_*`（`gitAt` 两者都做了）：不指定 cwd 会跑在
 * **当前工作目录**的仓库里，`--root` 造出来的夹具便永远看不到自己新增的计划文档，整条检查
 * 静默空转；而钩子里的 `GIT_DIR` 会压过 cwd，同样让夹具读成真实仓库。
 */
function addedPlans() {
  const gitInRoot = (args) => {
    const result = gitAt(root, args)
    return result.status === 0 ? (result.stdout ?? '').trim() : null
  }
  const base =
    gitInRoot(['merge-base', 'HEAD', '@{u}']) ?? gitInRoot(['merge-base', 'HEAD', 'main'])
  if (base === null) return null
  // `-z` + `core.quotePath=false`：中文路径默认会被转成八进制转义并加引号，
  // 那样 `.endsWith('.md')` 永远为假、整条检查静默变成空转（本脚本第一版就栽在这里）。
  const result = gitAt(root, [
    '-c',
    'core.quotePath=false',
    'diff',
    '--name-only',
    '-z',
    '--diff-filter=A',
    `${base}...HEAD`,
    '--',
    PLAN_DIR,
  ])
  if (result.status !== 0) return null
  return (result.stdout ?? '')
    .split('\0')
    .filter((path) => path.endsWith('.md'))
    .filter((path) => {
      // 目录整体搬移会让 `--diff-filter=A` 把这些存量计划当成「新增」：改名/搬移
      // 不算新写一份计划，按搬移前的路径排除（只补到同一次 diff 限定的范围）。
      const old = gitAt(root, [
        '-c',
        'core.quotePath=false',
        'diff',
        '--name-only',
        '--diff-filter=DA',
        `${base}...HEAD`,
        '--',
        oldPlanPath(path),
      ])
      return old.status !== 0 || (old.stdout ?? '').trim() === ''
    })
}

/** 计划文档搬到 docs/development/plans/ 之前的历史路径。 */
function oldPlanPath(path) {
  return path.replace('/development/plans/', '/plans/')
}

/** 解析 `table` 块下方那张表；返回 `{ rows, header, problems }`。 */
function readTable(lines, startIndex) {
  const problems = []
  let index = startIndex
  while (index < lines.length && !(lines[index] ?? '').trimStart().startsWith('|')) {
    if ((lines[index] ?? '').trimStart().startsWith('## ')) break
    index += 1
  }
  const header = (lines[index] ?? '')
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim())
  for (const column of COLUMNS) {
    if (!header.some((cell) => cell.includes(column))) problems.push(`表头缺少「${column}」列`)
  }
  const rows = []
  index += 2 // 跳过表头与分隔行
  while (index < lines.length && (lines[index] ?? '').trimStart().startsWith('|')) {
    rows.push(
      (lines[index] ?? '')
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    index += 1
  }
  return { rows, header, problems }
}

function main() {
  const plans = addedPlans()
  if (plans === null) {
    abort('[check-plan-probes] 算不出本分支新增的计划文档：先确认 HEAD 有上游分支或 main')
  }
  const problems = []
  for (const plan of plans) {
    const text = readFileSync(join(root, plan), 'utf8')
    const lines = text.split('\n')
    const markers = [...text.matchAll(MARKER)]
    if (markers.length === 0) {
      problems.push(
        `${plan}：缺 <!-- risk-probe: none --> 或 <!-- risk-probe: table -->（见 docs/agents/plan-template.md）`,
      )
      continue
    }
    const kind = markers[0][1]
    if (kind === 'none') continue
    const { rows, problems: tableProblems } = readTable(
      lines,
      text.slice(0, markers[0].index).split('\n').length,
    )
    for (const problem of tableProblems) problems.push(`${plan}：${problem}`)
    if (rows.length === 0) problems.push(`${plan}：risk-probe: table 但表里没有数据行`)
    for (const [rowIndex, row] of rows.entries()) {
      if (row.some((cell) => cell === '' || cell.includes('【待填】'))) {
        problems.push(`${plan}：高风险实现假设表第 ${rowIndex + 1} 行有空列或「【待填】」`)
      }
    }
  }
  failProblems(
    problems,
    '[check-plan-probes] 新增计划文档缺「高风险实现假设」格；补 <!-- risk-probe: … --> 或按模板填表。',
  )
  console.log(`[check-plan-probes] 本分支新增 ${plans.length} 份计划文档，均带 risk-probe 块`)
}

runMain(main, 'check-plan-probes')
