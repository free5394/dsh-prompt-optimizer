#!/usr/bin/env node
/**
 * 变异助手：把一处代码临时改坏、跑指定命令、还原，并用退出码回答「这条改动能不能被抓住」。
 *
 * 起因：2026-12-21 复盘。验证「新断言是否真有区分度」时全靠手工 `cp` 备份、改字、跑、还原，
 * 一晚上做了十余次；其中两次因为**变异本身没生效**（替换字符串没匹配上）而得出了
 * 「测试没抓住」的假结论，又花时间重做。变异没生效不可能伪装成变异成功——这是本脚本
 * 存在的唯一理由：替换未命中直接报错，而不是静默跑一个什么都没改的测试。
 *
 * 用法：
 *
 *   node scripts/mutate.mjs --file <path> --find <原文> --replace <新文> --cmd <命令>
 *
 * - `--find` / `--replace` 是字面量（不是正则），可多次重复成对出现，按顺序依次替换。
 * - `--file` 里的 `--find` 默认必须恰好命中一次；命中 0 次直接判失败（不执行 `--cmd`）。
 *   命中多次时要么写更长的上下文让它唯一，要么用 `--nth N` 指定只替换第 N 次命中
 *   （1 起算）——显式指定比「随便改到一处」安全得多。
 * - `--cmd` 用 `sh -c` 执行。退出码非 0 记为「变异被抓住」（正常结果）；退出码 0 记为
 *   「变异未被抓住」，本脚本以 1 退出——这个退出码方向按使用者的意图定：你要的是
 *   「变异应当被抓住」，所以「没抓住」是失败。
 * - 无论 `--cmd` 成败，工作区都会还原；还原失败也明确报错（不会留下改坏的文件）。
 *
 * 不覆盖：菱形依赖、并发跑同一文件、语义级变异（本脚本只做字面量替换）。
 */

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { abort, argValue, repoRootFromHere, runMain } from './check-lib.mjs'

/** 收集 `--find` / `--replace` 的全部配对；数量不等即判用法错误。 */
function pairs() {
  const argv = process.argv.slice(2)
  const collects = (name) =>
    argv.reduce((acc, arg, index) => (arg === `--${name}` ? [...acc, argv[index + 1]] : acc), [])
  const finds = collects('find')
  const replaces = collects('replace')
  if (finds.length === 0) abort('[mutate] 至少要一组 --find / --replace')
  if (finds.length !== replaces.length) {
    abort(`[mutate] --find 有 ${finds.length} 个、--replace 有 ${replaces.length} 个，必须成对`)
  }
  for (const [index, find] of finds.entries()) {
    if (typeof find !== 'string') abort(`[mutate] 第 ${index + 1} 个 --find 缺值`)
    if (typeof replaces[index] !== 'string') abort(`[mutate] 第 ${index + 1} 个 --replace 缺值`)
  }
  return finds.map((find, index) => ({ find, replace: replaces[index] ?? '' }))
}

/** `--nth N`：只替换第 N 次命中（1 起算）；缺省要求唯一命中。 */
function nthArg() {
  const raw = argValue('nth')
  if (raw === undefined) return undefined
  const value = Number.parseInt(raw, 10)
  if (!Number.isInteger(value) || value < 1) abort(`[mutate] --nth 必须是 ≥1 的整数：${raw}`)
  return value
}

/** 把第 `nth` 次（1 起算）命中的 `find` 换成 `replace`。 */
export function replaceNth(text, find, replace, nth) {
  let count = 0
  let from = 0
  for (;;) {
    const index = text.indexOf(find, from)
    if (index === -1) return text
    count += 1
    if (count === nth) {
      return `${text.slice(0, index)}${replace}${text.slice(index + find.length)}`
    }
    from = index + find.length
  }
}

/**
 * 统计字面量出现次数（不用正则：`--find` 里可能有 `$`、`(` 这类字符）。
 *
 * 用 `indexOf` 循环而不是 `split` —— 后者对空串与部分边界的行为容易和直觉不一致。
 */
export function countOf(haystack, needle) {
  if (needle === '') return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

function main() {
  const file = argValue('file')
  const command = argValue('cmd')
  if (file === undefined) abort('[mutate] 缺 --file <path>')
  if (command === undefined) abort('[mutate] 缺 --cmd <命令>')
  const target = resolve(repoRootFromHere(), file)
  const original = readFileSync(target, 'utf8')
  const planned = pairs()
  const nth = nthArg()

  // 先全部校验命中次数，一处不对就整体放弃——不留半改的文件。
  const problems = []
  for (const [index, { find }] of planned.entries()) {
    const count = countOf(original, find)
    if (count === 0) problems.push(`第 ${index + 1} 处 --find 未命中（变异不会生效，已中止）`)
    if (count > 1 && nth === undefined) {
      problems.push(
        `第 ${index + 1} 处 --find 命中 ${count} 次：写更长的上下文让它唯一，或用 --nth 指定第几次`,
      )
    }
    if (nth !== undefined && nth > count) {
      problems.push(`第 ${index + 1} 处 --find 只命中 ${count} 次，--nth ${nth} 越界`)
    }
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`[mutate] ${problem}`)
    process.exit(1)
  }

  const mutated = planned.reduce(
    (text, { find, replace }) => replaceNth(text, find, replace, nth ?? 1),
    original,
  )
  writeFileSync(target, mutated, 'utf8')
  let status
  try {
    const result = spawnSync(command, {
      stdio: 'inherit',
      cwd: repoRootFromHere(),
      shell: true,
    })
    status = result.status
  } finally {
    // 还原放在 finally：命令被信号打断也要把文件放回去。
    writeFileSync(target, original, 'utf8')
  }

  if (status === 0) {
    console.error('[mutate] 未被抓住：变异后命令仍然通过，说明这条断言不区分该改动')
    process.exit(1)
  }
  console.log(`[mutate] 已抓住（命令退出 ${String(status)}），工作区已还原`)
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runMain(main, 'mutate')
}
