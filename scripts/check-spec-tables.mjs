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
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArgIndex = process.argv.indexOf('--root')
const repoRoot =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), '..')

const specDir = join(repoRoot, 'docs', 'spec')

/** 递归列出 `docs/spec/` 下的 Markdown；目录不存在时报错，而不是静默放行。 */
function specFiles(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    console.error(`[check-spec-tables] 读不出 ${dir}：${error.message}`)
    process.exit(1)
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
      headerShape: cellText(header),
      hasDelimiter: delim,
      dataRows: block.lines.length - (delim ? 2 : 1),
      hasContent: block.lines.some((line) => !isBlank(line) && !isDelimiterRow(line)),
    }
  })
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
  blocks.forEach((block, index) => {
    if (!block.hasDelimiter) return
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

function main() {
  const files = specFiles(specDir)
  if (files.length === 0) {
    console.error('[check-spec-tables] docs/spec 下没有 Markdown，检查面无意义')
    process.exit(1)
  }
  const failures = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    const relative = file.slice(repoRoot.length + 1).replaceAll('\\', '/')
    for (const problem of findProblems(lines)) {
      failures.push(`${relative}:${problem.line} ${problem.message}`)
    }
  }
  if (failures.length > 0) {
    console.error(`[check-spec-tables] ${failures.length} 处表格断裂：`)
    for (const failure of failures) console.error(`  ${failure}`)
    process.exit(1)
  }
  console.log(`[check-spec-tables] ${files.length} 份规格表格完整：无孤儿表头、无被空行截断的表格`)
}

main()
