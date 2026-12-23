#!/usr/bin/env node
/**
 * 校验 `docs/requirements.md` 的结构约束与单源命中。
 *
 * 需求文档以当前源码、运行期行为与测试为唯一事实来源，但此前的校验全靠评审与验证子代理
 * 临时逐条核对：UR ID 是否重复、每条是否都有验收与单源、单源指向的路径和符号是否还存在、
 * 正文有没有把已漂移的 `docs/spec/` 当依据。任何一条漏掉，文档就会再次漂移。
 *
 * 这里只做机械可判定的部分：语义是否与实现一致仍由需求文档轴评审核对。
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  failProblems,
  readOrFail,
  repoRootFromHere,
  rootFromArgv,
  runMain,
  section,
} from './check-lib.mjs'

const repoRoot = rootFromArgv(repoRootFromHere())

/** `UR-<DOMAIN>-NN` 允许的域（见 docs/requirements.md §14 M2）。 */
const ALLOWED_DOMAINS = new Set([
  'ENTRY',
  'OPEN',
  'TPL',
  'RUN',
  'STOP',
  'CLOSE',
  'DIR',
  'ITER',
  'ORIG',
  'RESULT',
  'HIST',
  'ERR',
  'NFR',
  'NG',
])

/** 单源只允许指向这四棵树（见 M3）。 */
const SOURCE_PREFIXES = ['src/', 'test/', 'locale/', 'scripts/']

const ENTRY = /^- \*\*(UR-([A-Z]+)-(\d+))\*\* (.+)$/
const SOURCE = /^  - 单源：`([^`]+)`（(.+)）。\s*$/
const ACCEPTANCE = /^  - 验收：(.+)$/
const LINE_REF = /\.(?:ts|tsx|js|mjs|json):\d+|#L\d+/
const SECTION_ANCHOR = /§/
const RELATION_LINE = /^> 关系：/

function parseEntries(lines, problems) {
  const entries = []
  let current = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const match = ENTRY.exec(line)
    if (match !== null) {
      current = {
        id: match[1],
        domain: match[2],
        number: Number(match[3]),
        line: index + 1,
        title: match[4],
        acceptance: null,
        source: null,
      }
      entries.push(current)
      continue
    }
    if (line.startsWith('- **UR-')) {
      problems.push(`docs/requirements.md:${index + 1} 条目 ID 格式不合法：${line}`)
      continue
    }
    if (current === null) continue
    if (ACCEPTANCE.test(line)) {
      if (current.acceptance !== null) {
        problems.push(`docs/requirements.md:${index + 1} ${current.id} 出现多个「验收」行`)
      }
      current.acceptance = line
      continue
    }
    if (line.startsWith('  - 单源：')) {
      if (current.source !== null) {
        problems.push(`docs/requirements.md:${index + 1} ${current.id} 出现多个「单源」行`)
      }
      current.source = { line, number: index + 1 }
      continue
    }
    // 条目到下一个一级/二级标题或空行后的非缩进行为止；只把紧邻的验收/单源挂到当前条目。
    if (!line.startsWith('  ')) current = null
  }
  return entries
}

function checkIds(entries, text, problems) {
  const seen = new Set()
  const byDomain = new Map()
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      problems.push(`docs/requirements.md:${entry.line} UR ID 重复：${entry.id}`)
    }
    seen.add(entry.id)
    if (!ALLOWED_DOMAINS.has(entry.domain)) {
      problems.push(`docs/requirements.md:${entry.line} 未知域：${entry.domain}`)
    }
    const numbers = byDomain.get(entry.domain) ?? []
    numbers.push(entry.number)
    byDomain.set(entry.domain, numbers)
  }
  for (const [domain, numbers] of byDomain) {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b)
    const max = sorted[sorted.length - 1]
    for (let number = 1; number <= max; number += 1) {
      if (sorted.includes(number)) continue
      const id = `UR-${domain}-${String(number).padStart(2, '0')}`
      if (!text.includes(`${id} 移除`)) {
        problems.push(`docs/requirements.md 编号不连续：缺少 ${id}，且变更记录未写「${id} 移除」`)
      }
    }
  }
}

function checkSource(entry, repoRoot, problems) {
  const match = SOURCE.exec(entry.source.line)
  if (match === null) {
    problems.push(
      `docs/requirements.md:${entry.source.number} ${entry.id} 单源格式应为「- 单源：\`路径\`（符号）。」`,
    )
    return 0
  }
  const [, path, symbol] = match
  if (LINE_REF.test(path)) {
    problems.push(`docs/requirements.md:${entry.source.number} ${entry.id} 单源不得写行号：${path}`)
    return 0
  }
  if (!SOURCE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    problems.push(
      `docs/requirements.md:${entry.source.number} ${entry.id} 单源只能指向 ${SOURCE_PREFIXES.join('、')}：${path}`,
    )
    return 0
  }
  const full = join(repoRoot, path)
  if (!existsSync(full) || !statSync(full).isFile()) {
    problems.push(`docs/requirements.md:${entry.source.number} ${entry.id} 单源文件不存在：${path}`)
    return 0
  }
  const body = readFileSync(full, 'utf8')
  if (!body.includes(symbol)) {
    problems.push(
      `docs/requirements.md:${entry.source.number} ${entry.id} 单源符号在 ${path} 中找不到：${symbol}`,
    )
    return 0
  }
  return 1
}

function main() {
  const file = join(repoRoot, 'docs', 'requirements.md')
  const text = readOrFail(file, 'docs/requirements.md')
  const lines = text.split('\n')
  const problems = []

  const header = lines.slice(0, 12).join('\n')
  if (!/> 版本：v\d/.test(header)) problems.push('docs/requirements.md 文档头缺少「版本：vN」')
  if (!/> 日期：\d{4}-\d{2}-\d{2}/.test(header))
    problems.push('docs/requirements.md 文档头缺少「日期」')
  if (!/> 基准 commit：/.test(header))
    problems.push('docs/requirements.md 文档头缺少「基准 commit」')
  const relationLines = lines.filter((line) => line.includes('docs/spec'))
  if (!relationLines.some((line) => RELATION_LINE.test(line))) {
    problems.push('docs/requirements.md 文档头缺少指向 docs/spec 的关系声明行')
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.includes('docs/spec') && !RELATION_LINE.test(line)) {
      problems.push(`docs/requirements.md:${index + 1} 只有文档头关系声明行可以提到 docs/spec`)
    }
    if (LINE_REF.test(line)) {
      problems.push(`docs/requirements.md:${index + 1} 正文不得写行号引用`)
    }
    if (SECTION_ANCHOR.test(line)) {
      problems.push(`docs/requirements.md:${index + 1} 正文不得写章节锚点`)
    }
  }

  const entries = parseEntries(lines, problems)
  checkIds(entries, text, problems)

  let sourcesChecked = 0
  for (const entry of entries) {
    if (entry.acceptance === null) {
      problems.push(`docs/requirements.md:${entry.line} ${entry.id} 缺少「验收」行`)
    }
    if (entry.source === null) {
      problems.push(`docs/requirements.md:${entry.line} ${entry.id} 缺少「单源」行`)
      continue
    }
    sourcesChecked += checkSource(entry, repoRoot, problems)
  }

  const pending = entries.filter((entry) => entry.title.includes('【待确认】'))
  const ledger = section(text, '## 12. 待确认与假设')
  if (ledger === null) {
    problems.push('docs/requirements.md 缺少「## 12. 待确认与假设」小节')
  } else if (pending.length === 0) {
    if (!ledger.includes('无待确认项')) {
      problems.push('docs/requirements.md 没有【待确认】条目，但第 12 节未写「无待确认项」')
    }
  } else {
    if (ledger.includes('无待确认项')) {
      problems.push('docs/requirements.md 存在【待确认】条目，但第 12 节仍写「无待确认项」')
    }
    for (const entry of pending) {
      if (!ledger.includes(entry.id)) {
        problems.push(`docs/requirements.md 第 12 节未列出待确认条目：${entry.id}`)
      }
    }
  }

  failProblems(
    problems,
    '[check-requirements] docs/requirements.md 结构或单源失配：按提示修正；语义是否与实现一致仍需人工评审。',
  )

  console.log(
    `[check-requirements] docs/requirements.md：${entries.length} 条需求，${sourcesChecked} 处单源全部命中，结构校验通过`,
  )
}

runMain(main, 'check-requirements')
