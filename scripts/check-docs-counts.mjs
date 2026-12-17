#!/usr/bin/env node
/**
 * 校验文档里的门禁计数。
 *
 * 计数曾经是散在散文里的手写缓存——「N 条自检」「N 项里任何一项」「N 步」，
 * 门禁靠匹配这些中文措辞去读它。两个问题：措辞一改，正则就静默失配；而
 * 「N 个自检脚本」这类同义写法根本抓不到（2026-12-07 实测：改了措辞门禁照绿）。
 *
 * 现在只有一处权威：`CONTRIBUTING.md` 顶部的机器可读块
 *
 *     <!-- gate-counts: gates=10 probes=50 steps=6 -->
 *
 * 散文里也不再写这三个数字，所以没有第二处可漂移。本脚本只做一件事：
 * 把块里的三个值与 `package.json`、`scripts/quality-probe.mjs` 的实际值比。
 *
 * 不覆盖：数字本身的语义是否合理（多一道门禁是否值得）。
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { repoRootFromHere, rootFromArgv, runMain } from './check-lib.mjs'

const root = rootFromArgv(repoRootFromHere())

function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    console.error(`[check-docs-counts] 读不出 ${label}：${error.message}`)
    process.exit(1)
  }
}

/**
 * 「对应规格条款」列：每一行都必须有非空第四列，且列里的每个锚点（`NN §X`、`NN FR-YY`、
 * `NN S-YY`、`NN T-YY`）都要在对应规格文件里真实存在。
 *
 * 为什么补这一条：加了第四列却不校验，等于给了一个可以留空、可以写错编号的装饰位——
 * 表看着「有索引」，实际指到不存在的条款也没人知道。这里只做机械核对（文件在、标题
 * 或编号在），不判断「这道门禁是否真的该管这一条」，那是评审的事。
 */
function checkSpecClauses(table) {
  const problems = []
  const rows = table.split(/\r?\n/).filter((line) => line.startsWith('| `'))
  if (rows.length === 0)
    return ['门禁脚本表解析不出数据行（应形如 | `check-x.mjs` | … | … | 条款 |）']

  for (const row of rows) {
    // 单元格以 `|` 分隔，首尾各多一个空段，所以第 1 个数据格是 cells[1]。
    const cells = row.split('|').map((one) => one.trim())
    const name = cells[1] ?? ''
    const clause = cells[cells.length - 2] ?? ''
    if (clause === '') {
      problems.push(`门禁脚本表「对应规格条款」列留空：${name}`)
      continue
    }
    for (const anchor of parseAnchors(clause)) {
      const target = specFileFor(anchor.num)
      if (target === null) {
        problems.push(
          `${name} 的条款 ${anchor.raw} 指向不存在的规格文件 docs/spec/${anchor.num}-*.md`,
        )
        continue
      }
      const body = readOrFail(join(root, 'docs', 'spec', target.name), `docs/spec/${target.name}`)
      const hit = anchor.section
        ? new RegExp(`^#{2,3}\\s*${anchor.section}\\.`, 'm').test(body)
        : body.includes(anchor.id)
      if (!hit) {
        problems.push(`${name} 的条款 ${anchor.raw} 在 docs/spec/${target.name} 里找不到`)
      }
    }
  }
  return problems
}

/** 从条款列里解析锚点：`01 §NFR-07`、`06 §11`、`00 S-09`、`01 FR-27`、`09 T-19`。 */
function parseAnchors(clause) {
  const found = []
  for (const match of clause.matchAll(/(\d{2})\s*§\s*([0-9A-Za-z-]+)/g)) {
    const token = match[2]
    found.push({
      raw: `${match[1]} §${token}`,
      num: match[1],
      section: /^\d+$/.test(token) ? token : null,
      id: token,
    })
  }
  for (const match of clause.matchAll(/(\d{2})\s+([A-Z]{1,4}-\d+)/g)) {
    // `NN §FR-27` 已被上面的 § 分支收走，这里只认裸编号 `NN FR-27`。
    const already = found.some((one) => one.raw === `${match[1]} §${match[2]}`)
    if (already) continue
    found.push({ raw: `${match[1]} ${match[2]}`, num: match[1], section: null, id: match[2] })
  }
  return found
}

/** 按两位编号找 `docs/spec/NN-*.md`。 */
function specFileFor(num) {
  const specDir = join(root, 'docs', 'spec')
  let names
  try {
    names = readdirSync(specDir)
  } catch {
    return null
  }
  const hit = names.find((one) => one.startsWith(`${num}-`) && one.endsWith('.md'))
  return hit === undefined ? null : { name: hit }
}

function main() {
  const pkg = JSON.parse(readOrFail(join(root, 'package.json'), 'package.json'))
  const scripts = pkg.scripts ?? {}
  const lint = scripts.lint ?? ''
  const verify = scripts.verify ?? ''

  const gateNames = [...lint.matchAll(/scripts\/(check-[a-z-]+\.mjs)/g)].map((m) => m[1])
  if (gateNames.length === 0) {
    console.error('[check-docs-counts] package.json 的 lint 串里找不到任何 scripts/check-*.mjs')
    process.exit(1)
  }
  const gateCount = gateNames.length
  const stepCount = verify.split('&&').filter((step) => step.trim() !== '').length
  if (stepCount === 0) {
    console.error('[check-docs-counts] package.json 的 verify 串为空，数不出步骤')
    process.exit(1)
  }

  const probeSource = readOrFail(
    join(root, 'scripts', 'quality-probe.mjs'),
    'scripts/quality-probe.mjs',
  )
  // 数「一个检查项」而不是「一行 check(」：quality-probe 里既可能直接调 `check(...)`，
  // 也可能走 `gate(bin, args, name, verdict)`（内部跑完 bin 再 check）。
  // 只数 main() 体内两空格缩进的调用：门禁助手自己的 `check` 写在函数体里，
  // 分支里嵌套的调用缩进更深，两者都不算一层。
  const mainStart = probeSource.search(/^function main\(\) \{/m)
  if (mainStart === -1) {
    console.error('[check-docs-counts] scripts/quality-probe.mjs 里找不到 main() 函数')
    process.exit(1)
  }
  const probeCount = [...probeSource.slice(mainStart).matchAll(/^ {2}(?:check|gate)\(/gm)].length
  if (probeCount === 0) {
    console.error(
      '[check-docs-counts] scripts/quality-probe.mjs 的 main() 里找不到任何顶层 check( / gate( 调用',
    )
    process.exit(1)
  }

  const contributing = readOrFail(join(root, 'CONTRIBUTING.md'), 'CONTRIBUTING.md')

  // 缺块与「字段顺序写反」必须报不同的错：前者是忘了加，后者是块写坏了。
  const blockLine = contributing.split(/\r?\n/).find((line) => line.includes('gate-counts'))
  if (blockLine === undefined) {
    console.error('[check-docs-counts] CONTRIBUTING.md 顶部找不到 gate-counts 注释块')
    process.exit(1)
  }

  // 逐字段解析，不依赖书写顺序。
  const claimed = {}
  for (const [, key, value] of blockLine.matchAll(/([a-z]+)=(\d+)/g)) claimed[key] = Number(value)
  const missing = ['gates', 'probes', 'steps'].filter((key) => claimed[key] === undefined)
  if (missing.length > 0) {
    console.error(
      `[check-docs-counts] gate-counts 块缺字段：${missing.join('、')}；应形如 <!-- gate-counts: gates=N probes=N steps=N -->`,
    )
    process.exit(1)
  }

  const problems = []
  const compare = (field, actual) => {
    if (claimed[field] !== actual) {
      problems.push(`gate-counts 的 ${field} 写 ${claimed[field]}，实际是 ${actual}`)
    }
  }
  compare('gates', gateCount)
  compare('probes', probeCount)
  compare('steps', stepCount)

  // 门禁脚本表必须逐条列出 lint 链里的每个脚本：行数对上而条目错位是查不出来的。
  const tableStart = contributing.indexOf('| 脚本')
  if (tableStart === -1) {
    problems.push('CONTRIBUTING.md 找不到「门禁脚本」表')
  } else {
    const tableEnd = contributing.indexOf('\n\n', tableStart)
    const table = contributing.slice(tableStart, tableEnd === -1 ? undefined : tableEnd)
    for (const name of gateNames) {
      if (!table.includes(name)) problems.push(`门禁脚本表没列出 ${name}`)
    }
    problems.push(...checkSpecClauses(table))
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-docs-counts] ${problem}`)
    console.error(
      '[check-docs-counts] CONTRIBUTING.md 顶部的 gate-counts 块与 package.json / quality-probe 对不上。',
    )
    process.exit(1)
  }

  console.log(
    `[check-docs-counts] 计数一致：${gateCount} 道门禁、${probeCount} 项探针、${stepCount} 步 verify`,
  )
}

runMain(main, 'check-docs-counts')
