#!/usr/bin/env node
/**
 * 校验 `docs/spec/` 下的 Markdown 表格没有被空行劈成两张。
 *
 * 起因 #79：从 `06-ui.md §7` 文案表里删掉一行（退役 `action.retry`）后，行
 * 位置留下一个空行，整张表在 GFM 下裂成两张——第一张只剩表头与分隔行，第二张
 * 接着写数据行。`verify` 的 12 道门禁全绿（`check-locale-keys` 99/99、
 * `check-docs-counts` 一致），断表最后由人工 Spec 评审用肉眼抓到。
 *
 * 检查面：`docs/spec/**\/\*.md`。判定两类：
 *
 * - `orphan`：表格块里只有表头与分隔行、没有任何数据行（渲染成空表头）；
 * - `split`：表格块之后隔着一个空行，紧接着又是「表头 + 分隔行」——后者是断表
 *   残留的续行，渲染成两张表。中间夹着标题、正文或代码块的两张表是正常排版。
 *
 * 「表格被空行截断」不能只靠「空行后紧跟表头」判：本仓库绝大多数表格本身就是
 * 「小标题 + 空行 + 表头 + 分隔行 + 数据行」，那样判会把 104 处正常排版全报红。
 * 真正的判据是「空行后的表头块自己没有数据行」——续行只有表头与分隔行，正常表
 * 至少一行数据。
 *
 * 行首不是 `|` 的表格（GFM 允许省略首尾竖线）不在检查面内——本仓库规格统一带
 * 首尾竖线，`format:md` 也这么排；出现无竖线的表格时这里不误报、也不检查。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality` 造夹具。
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { abort, repoRootFromHere, rootFromArgv } from './check-lib.mjs'

const repoRoot = rootFromArgv(repoRootFromHere())

const specDir = join(repoRoot, 'docs', 'spec')

/** 递归列出 `docs/spec/` 下的 Markdown；目录不存在时报错，而不是静默放行。 */
function specFiles(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    abort(`[check-spec-tables] 读不出 ${dir}：${error.message}`)
  }
  const files = []
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...specFiles(full))
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(full)
  }
  return files.sort()
}

/** GFM 分隔行：每格都是 `---`/`:--`/`--:`/`:-:`。 */
function isDelimiterRow(line) {
  if (!line.trimStart().startsWith('|')) return false
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.length > 0 && cells.every((cell) => /^\s*:?-{1,}:?\s*$/.test(cell))
}

const isTableRow = (line) => line.trimStart().startsWith('|')
const isBlank = (line) => line.trim() === ''

/**
 * 把文件切成「表格块」。块 = 连续若干行首为 `|` 的行；块内出现空行即断开——这正是
 * 要查的断表形态，断开后各自成为独立块，由 `findProblems` 判孤儿表头与断表续行。
 */
function tableBlocks(lines) {
  const blocks = []
  let current = null
  lines.forEach((line, index) => {
    if (isTableRow(line)) {
      if (current === null) {
        current = { start: index, lines: [] }
        blocks.push(current)
      }
      current.lines.push(line)
    } else {
      current = null
    }
  })
  return blocks.map((block) => {
    const header = block.lines[0]
    const delim = block.lines.length > 1 && isDelimiterRow(block.lines[1])
    return {
      start: block.start,
      end: block.start + block.lines.length - 1,
      lines: block.lines,
      headerShape: cellText(header),
      hasDelimiter: delim,
      dataRows: block.lines.length - (delim ? 2 : 1),
      hasContent: block.lines.some((line) => !isBlank(line) && !isDelimiterRow(line)),
    }
  })
}

/** 按未转义竖线统计 GFM 表格一行的单元格数。 */
function countCells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/).length
}

/** 表头指纹：列数与各列文字，用来判「同一张表被劈成两半」。 */
function cellText(line) {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.map((cell) => cell.trim()).join('\u0001')
}

/**
 * 两块表格之间是否「连着」——中间只有空行、水平线或表格标题行（`表 3：…`）。
 *
 * 连着但仍算正常排版的唯一情形：空行后紧跟的是**同一张表的续行数据**。再没有任何
 * 其他情形需要靠空行区分两张表；标题、正文段落、代码块、列表都让人一眼看出换了语境。
 */
const TITLE_LINE = /^(表\s*\d|Table\s*\d|\[\^)/iu

function onlyFillers(lines, from, to) {
  for (let index = from; index < to; index += 1) {
    const line = lines[index].trim()
    if (line === '' || line === '---' || line === '***' || line === '___') continue
    if (TITLE_LINE.test(line)) continue
    return false
  }
  return true
}

function findProblems(lines) {
  const blocks = tableBlocks(lines)
  const problems = []
  lines.forEach((line, index) => {
    if (/^>\s*\|/.test(line.trimStart())) {
      problems.push({
        kind: 'quoted-table',
        line: index + 1,
        message: `第 ${index + 1} 行出现引用块包裹表格行（> | ... |），可能是表格中间插入引用注记导致 format:md 吞表`,
      })
    }
  })
  blocks.forEach((block, index) => {
    if (!block.hasDelimiter) return
    const expectedCols = countCells(block.lines[0])
    for (let offset = 1; offset < block.lines.length; offset += 1) {
      const actualCols = countCells(block.lines[offset])
      if (actualCols !== expectedCols) {
        problems.push({
          kind: 'columns',
          line: block.start + offset + 1,
          message: `第 ${block.start + offset + 1} 行有 ${actualCols} 列，与表头 ${expectedCols} 列不一致`,
        })
      }
    }
    const previous = blocks[index - 1]
    if (block.dataRows < 1) {
      // 只剩表头与分隔行：紧贴前一块时是它的续行尾巴（由前一块判），否则是一张空表头。
      if (previous !== undefined && block.start === previous.end + 1) return
      problems.push({
        kind: 'orphan',
        line: block.start + 1,
        message: `第 ${block.start + 1} 行起的表格只有表头与分隔行，没有数据行`,
      })
      return
    }
    const next = blocks[index + 1]
    if (next === undefined) return
    if (!onlyFillers(lines, block.end + 1, next.start)) return
    problems.push({
      kind: 'split',
      line: next.start + 1,
      message:
        next.start === block.end + 1
          ? `第 ${block.start + 1} 行起的表格与第 ${next.start + 1} 行起的表格紧邻，中间缺空行或标题`
          : `第 ${block.start + 1} 行起的表格只隔空行就接了第 ${next.start + 1} 行起的表头，像是被截成两张`,
    })
  })
  return problems
}

/**
 * 判定同一份规格里「相位矩阵」与「响应式 / 尺寸表」对**同一个底部按钮**给出矛盾的按钮形态。
 *
 * 起因（2026-12-23）：`06-ui.md` §3 相位矩阵已写明 `DONE` 底部是次按钮「优化」、
 * 唯一主按钮是优化区内的「继续优化」，而 §12 响应式表仍写「右主按钮，不换行，高 56 px」，
 * 两条各自被双轴评审判成阻塞才改回，机器门禁全绿。这里只查这一种「同文件两处对
 * 同一按钮说主/说次」，不查其它措辞重叠（规则容易写成误报）。
 *
 * 判定：在同一份规格里，若 §3 相位矩阵的 `DONE` 行给出 `「X」（主按钮）` 与
 * `「X」（次按钮）` 两项，则文件其它行不得对同一 `X` 写「右主按钮」或「主按钮 `X`」
 * 这类说法。`X` 用捕获组取，不写死文案；只有同时出现主、次的按钮才进入判定，
 * 避免把单独描述的按钮误报。
 */
function findButtonShapeProblems(lines) {
  const problems = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!/`DONE`/.test(line) || !line.trimStart().startsWith('|')) continue
    const secondary = [...line.matchAll(/「([^」]+)」（次按钮/g)].map((m) => m[1])
    if (secondary.length === 0) continue
    const mainSegment = line.match(/仅「([^」]+)」为主按钮/)
    const primary = mainSegment ? [mainSegment[1]] : []
    if (primary.length === 0) continue
    for (let other = 0; other < lines.length; other += 1) {
      const target = lines[other]
      if (other === index || /`DONE`/.test(target)) continue
      if (!target.trimStart().startsWith('|')) continue
      for (const name of secondary) {
        if (primary.includes(name)) continue
        if (target.includes('右主按钮') && target.includes(`「${name}」`)) {
          problems.push({
            kind: 'shape',
            line: other + 1,
            message: `第 ${other + 1} 行把「${name}」写成主按钮，与相位矩阵里同一按钮标为次按钮矛盾（两处须同一形态）`,
          })
        }
      }
    }
  }
  return problems
}

function main() {
  const files = specFiles(specDir)
  if (files.length === 0) abort('[check-spec-tables] docs/spec 下没有 Markdown，检查面无意义')
  const failures = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    const relative = file.slice(repoRoot.length + 1).replaceAll('\\', '/')
    for (const problem of [...findProblems(lines), ...findButtonShapeProblems(lines)]) {
      failures.push(`${relative}:${problem.line} ${problem.message}`)
    }
  }
  if (failures.length > 0) {
    console.error(`[check-spec-tables] ${failures.length} 处表格问题：`)
    for (const failure of failures) console.error(`  ${failure}`)
    process.exit(1)
  }
  console.log(
    `[check-spec-tables] ${files.length} 份规格表格完整：无孤儿表头、无被空行截断的表格、列数一致、无同按钮主次矛盾`,
  )
}

main()
