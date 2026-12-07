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

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArgIndex = process.argv.indexOf('--root')
const root =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    console.error(`[check-docs-counts] 读不出 ${label}：${error.message}`)
    process.exit(1)
  }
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
  // 只数 `main()` 体内两空格缩进的调用；分支里嵌套的 check 缩进更深，不算一层。
  const probeCount = [...probeSource.matchAll(/^ {2}check\(/gm)].length
  if (probeCount === 0) {
    console.error('[check-docs-counts] scripts/quality-probe.mjs 里找不到任何顶层 check( 调用')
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

try {
  main()
} catch (error) {
  console.error(`[check-docs-counts] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
