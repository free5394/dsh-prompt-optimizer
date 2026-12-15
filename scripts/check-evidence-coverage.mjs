#!/usr/bin/env node
/**
 * 证据覆盖门禁：探针写进 evidence.json 的每个键，判定侧必须真的读到。
 *
 * 由来：`evidence.running.heads` 一直在采集两个区头的矩形与「是否同帧」，判定文件里
 * 却一个字节都没读它——检查看着对、实际不生效。那一轮唯一一次返工（两区头不同帧、
 * 只能靠人看 PNG）就是这么来的。CONTRIBUTING「宿主界面探针」的原话是「只记录不判定
 * 等于没验」，这里把它变成一条机械门禁。
 *
 * 判定方式故意宽松，只抓「整条被遗忘」：探针里 `evidence.a.b = …` 的写法取叶子键
 * `b`，要求 `b` 以整词出现在配对的判定模块里。它不证明判定语义正确，只证明这个键
 * 没被彻底忘掉；语义对不对由判定单测与评审负责。
 *
 * 历史欠账走 RECORD_ONLY：那些键喂给别的判据、或只供人工核对截图。这张表只能变小，
 * 某个键一旦被判定就必须从表里删掉，否则本门禁报「登记过期」。
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** 只认成对的探针：`ui-<中段>-probe` 对应同中段的 `-assert` 模块。 */
const PROBE_PATTERN = /^ui-.+-probe\.mjs$/
const PROBE_SUFFIX = '-probe.mjs'
const ASSERT_SUFFIX = '-assert.ts'

/** 探针与判定模块不同名的例外；同名的按 `-probe` 换 `-assert` 推。 */
const ALIASES = new Map([['ui-optimize-probe.mjs', 'ui-probe-assert.ts']])

/**
 * 允许「只记录不判定」的键，按探针分组。分两类：
 * - 中间量：喂给别的判据后再由那个判据兜底（`clipboard` 之于 `clipboardMatchesResult`
 *   这一路，`draftAfterType` 之于 `editApplied` 那一路）。
 * - 人眼核对用：截图时对着看，本身不构成判据（`logs`、`cardParent`）。
 *
 * 同一个键在不同探针里待遇不同：配置侧的判定模块判了 `templateOptions` 与
 * `logs`，所以配置探针那边一个都不许登记。
 */
const RECORD_ONLY = new Map([
  [
    'ui-optimize-probe.mjs',
    new Set([
      'draftAfterType',
      'draftAfterRetry',
      'clipboard',
      'clipboardAfterEdit',
      'composerAfterReplace',
      'composerContainsResult',
      'composerTextEqualsResult',
      'footerButtonsAfterReplace',
      'copiedLabel',
      'replacedLabel',
      'optimizeResponse',
      'cardParent',
      'compare',
      'regionTitle',
      'hasGroupTitle',
      'doneStatus',
      'readyText',
      'startEnabled',
      'templateOptions',
      'logs',
    ]),
  ],
])

/** 行首的 `evidence.<点分路径> =`；`(?!=)` 排除 `==` 比较。 */
const EVIDENCE_WRITE = /^\s*evidence\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*=(?!=)/gm

/** 取出探针写过的证据键：叶子键 → 完整点分路径。 */
function evidenceKeys(source) {
  const keys = new Map()
  for (const match of source.matchAll(EVIDENCE_WRITE)) {
    const path = match[1]
    const leaf = path.split('.').pop()
    if (leaf !== undefined) keys.set(leaf, path)
  }
  return keys
}

/** 判定模块里是否以整词提到这个键。 */
function isJudged(assertSource, leaf) {
  const escaped = leaf.replace(/\$/g, '\\$')
  return new RegExp(`\\b${escaped}\\b`).test(assertSource)
}

function main() {
  const rootArg = process.argv.indexOf('--root')
  const root = resolve(rootArg === -1 ? '.' : (process.argv[rootArg + 1] ?? '.'))
  const scriptsDir = join(root, 'scripts')
  if (!existsSync(scriptsDir)) {
    console.error(`[check-evidence-coverage] 找不到 ${scriptsDir}：检查器自己失效了`)
    process.exit(1)
  }
  const probes = readdirSync(scriptsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && PROBE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  if (probes.length === 0) {
    console.error(`[check-evidence-coverage] ${scriptsDir} 下没有 ui-*-probe.mjs：检查器自己失效了`)
    process.exit(1)
  }

  const problems = []
  let scanned = 0
  let judged = 0
  let recorded = 0

  for (const probe of probes) {
    const assertName = ALIASES.get(probe) ?? probe.slice(0, -PROBE_SUFFIX.length) + ASSERT_SUFFIX
    if (!existsSync(join(scriptsDir, assertName))) {
      problems.push(
        `scripts/${probe} 没有配套判定模块 scripts/${assertName}：探针写了证据却无人判定`,
      )
      continue
    }
    const assertSource = readFileSync(join(scriptsDir, assertName), 'utf8')
    const keys = evidenceKeys(readFileSync(join(scriptsDir, probe), 'utf8'))
    const recordOnly = RECORD_ONLY.get(probe) ?? new Set()
    scanned += 1
    for (const [leaf, path] of keys) {
      if (isJudged(assertSource, leaf)) {
        judged += 1
        if (recordOnly.has(leaf)) {
          problems.push(
            `scripts/${probe} 的 evidence.${path} 已经被 scripts/${assertName} 判定，` +
              '请从 check-evidence-coverage.mjs 的 RECORD_ONLY 里删掉这条登记',
          )
        }
        continue
      }
      if (recordOnly.has(leaf)) {
        recorded += 1
        continue
      }
      problems.push(
        `scripts/${probe} 写了 evidence.${path}，但 scripts/${assertName} 从不读它：` +
          '只记录不判定等于没验（要么判定，要么登记进 RECORD_ONLY 并写清理由）',
      )
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-evidence-coverage] ${problem}`)
    process.exit(1)
  }
  console.log(
    `[check-evidence-coverage] ${scanned} 个探针写出 ${judged + recorded} 个证据键：` +
      `${judged} 个有判定，${recorded} 个登记为仅供人工核对`,
  )
}

main()
