#!/usr/bin/env node
/**
 * 校验 `CONTRIBUTING.md` 与 `AGENTS.md` 里手写的门禁计数。
 *
 * 那两个数字是 `package.json` 与 `scripts/quality-probe.mjs` 的手写缓存：
 * 「八条自检」对应 `lint` 串里的 `check-*.mjs` 个数，「三十七项」对应探针的
 * `check()` 条数，「六步」对应 `verify` 的步骤数。2026-12-07 加两道规格门禁时，
 * 计数漂移是靠人工评审才发现的——没有任何检查守着它。这里把它变成一条命令。
 *
 * 判定：
 *
 * 1. `lint` 串里每个 `scripts/check-*.mjs` 的条数 == 文档写的「N 条自检」。
 * 2. `quality-probe.mjs` 顶层 `check(` 的条数 == 文档写的「N 项里任何一项」。
 * 3. `verify` 串按 `&&` 拆出的步骤数 == 文档写的每一处「N 步」。
 * 4. `lint` 串里的每个脚本文件名都要在 `CONTRIBUTING.md` 的目录结构里列出。
 *
 * 不覆盖：计数之外的散文表述，以及数字本身的语义是否合理（多一道门禁是否值得）。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** `--root` 覆盖仓库根，便于用夹具验证检查器本身。 */
function argRoot() {
  const index = process.argv.indexOf('--root')
  if (index === -1 || !process.argv[index + 1]) return repoRoot
  return resolve(process.cwd(), process.argv[index + 1])
}

const root = argRoot()

const DIGITS = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 把「八」「三十七」这类中文数字与阿拉伯数字统一成 number；无法解析时返回 null。 */
function toNumber(text) {
  if (/^\d+$/.test(text)) return Number(text)
  let total = 0
  let current = 0
  for (const char of text) {
    if (char === '十') {
      total += (current === 0 ? 1 : current) * 10
      current = 0
    } else if (char === '百') {
      total += (current === 0 ? 1 : current) * 100
      current = 0
    } else if (char in DIGITS) {
      current = DIGITS[char]
    } else {
      return null
    }
  }
  return total + current
}

function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    console.error(`[check-docs-counts] 读不出 ${label}：${error.message}`)
    process.exit(1)
  }
}

const NUM = '[零一二三四五六七八九十百\\d]+'

function main() {
  const pkg = JSON.parse(readOrFail(join(root, 'package.json'), 'package.json'))
  const scripts = pkg.scripts ?? {}
  const lint = scripts.lint ?? ''
  const verify = scripts.verify ?? ''

  const gateNames = [...lint.matchAll(/scripts\/(check-[a-z-]+\.mjs)/g)].map((match) => match[1])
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
    join(root, 'scripts/quality-probe.mjs'),
    'scripts/quality-probe.mjs',
  )
  const probeCount = [...probeSource.matchAll(/^\s*check\(/gm)].length
  if (probeCount === 0) {
    console.error('[check-docs-counts] scripts/quality-probe.mjs 里找不到任何顶层 check( 调用')
    process.exit(1)
  }

  const contributing = readOrFail(join(root, 'CONTRIBUTING.md'), 'CONTRIBUTING.md')
  const agents = readOrFail(join(root, 'AGENTS.md'), 'AGENTS.md')

  const problems = []
  const compare = (label, claimed, actual) => {
    if (claimed === null) {
      problems.push(`${label} 里的数字读不懂`)
      return
    }
    if (claimed !== actual) problems.push(`${label} 写 ${claimed}，实际是 ${actual}`)
  }

  // 文档里数字与量词之间可能带空格（「9 条自检」），统一放宽。
  const gateMatch = contributing.match(new RegExp(`(${NUM})\\s*条自检`))
  if (gateMatch === null) problems.push('CONTRIBUTING.md 找不到「N 条自检」的表述')
  else compare('CONTRIBUTING.md「N 条自检」', toNumber(gateMatch[1]), gateCount)

  const probeMatch = contributing.match(new RegExp(`(${NUM})\\s*项里任何一项不合预期`))
  if (probeMatch === null) problems.push('CONTRIBUTING.md 找不到「N 项里任何一项不合预期」的表述')
  else compare('CONTRIBUTING.md「N 项里任何一项不合预期」', toNumber(probeMatch[1]), probeCount)

  // 只认「六步，定义见 package.json」「六步的顺序」「六步内容与顺序」这三处指代 verify 的表述；
  // 裸「N 步」会命中「这一步」「三步顺序反过来」等无关行文。
  const stepPattern = new RegExp(`(${NUM})\\s*步(?:，定义见|的顺序|内容与顺序)`, 'g')
  let stepSeen = 0
  for (const [file, text] of [
    ['CONTRIBUTING.md', contributing],
    ['AGENTS.md', agents],
  ]) {
    for (const match of text.matchAll(stepPattern)) {
      stepSeen += 1
      compare(`${file}「${match[0]}」`, toNumber(match[1]), stepCount)
    }
  }
  if (stepSeen === 0) problems.push('CONTRIBUTING.md 与 AGENTS.md 都找不到「N 步」的表述')

  for (const name of gateNames) {
    if (!contributing.includes(name)) {
      problems.push(`CONTRIBUTING.md 的目录结构没列出 ${name}`)
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-docs-counts] ${problem}`)
    console.error(
      '[check-docs-counts] 文档里的门禁计数与 package.json / quality-probe 对不上，先改文档再提交。',
    )
    process.exit(1)
  }

  console.log(
    `[check-docs-counts] 计数一致：${gateCount} 条自检、${probeCount} 项探针、${stepCount} 步 verify`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-docs-counts] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
