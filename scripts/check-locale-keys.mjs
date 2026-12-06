#!/usr/bin/env node
/**
 * 校验客户端文案与规格文档互相登记。
 *
 * `locale/*.json` 是运行时词典，`docs/spec/06-ui.md` 的文案表是权威来源：新增
 * 一条用户可见文案，两边都要动。实测过缺口——实现侧加了 `replace.manualPaste`
 * / `replace.notWritten` / `replace.failed`，locale 有了、规格表没有，只有人工
 * standards 评审抓得出来。键名是可比的，所以这条引到脚本里。
 *
 * 判定：
 *
 * 1. `zh` 的每个键必须在 `06-ui.md` 里出现过，或在 `BASELINE` 里（历史缺口）。
 *    新增键不得进 `BASELINE`——那是「旧账」名单，不是许可名单。
 * 2. `zh` 与 `en` 的键集合必须一致：只加一边，另一个语言会静默回退。
 * 3. 文档里有、`zh` 里没有的键：默认提示；但只允许出现在 `PENDING_ALLOWLIST`
 *    （冻结的「尚未实现」名单）里。出现新的文档独有键即失败——否则退役一个键、只从
 *    locale 删掉而忘了删规格行，会以「pending」名义静默留在规格里（#49 实测）。
 *
 * 不覆盖：同一键在两种语言里的措辞差异，以及文档表格里非键名的字面量。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** `--zh` / `--en` / `--doc` 覆盖默认路径，便于用夹具验证检查器本身。 */
function argPath(flag, fallback) {
  const index = process.argv.indexOf(flag)
  if (index === -1 || !process.argv[index + 1]) return fallback
  return resolve(process.cwd(), process.argv[index + 1])
}

const zhPath = argPath('--zh', join(repoRoot, 'locale/zh.json'))
const enPath = argPath('--en', join(repoRoot, 'locale/en.json'))
const docPath = argPath('--doc', join(repoRoot, 'docs/spec/06-ui.md'))

/** 形如 `state.done` 的键；表格里的 `EMPTY`/`READY` 这类状态名不会命中。 */
const KEY_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/

/**
 * 历史缺口：配置区文案与几处早先新增的卡片文案从未进过规格表。补文档后应从这里
 * 删掉；新写的键一律直接进 06-ui.md，不进这个名单。
 *
 * 局限说明（不能假装它是强制的）：脚本分不清「旧账」和「刚塞进来的新键」——往这里
 * 加一条就能绕过检查。守住这条线靠评审看 diff。已补进文档或已从 locale 删除的条目
 * 会被 `staleBaseline` 打印出来提醒清理。
 */
const BASELINE = new Set([
  'action.copied',
  'action.openSettings',
  'card.close',
  'config.conflict',
  'config.failed',
  'config.field.countdownSeconds',
  'config.field.defaultTemplateId',
  'config.field.maxInputChars',
  'config.field.modelOverride',
  'config.field.stream',
  'config.field.templateDir',
  'config.hint.countdownSeconds',
  'config.hint.defaultTemplateId',
  'config.hint.maxInputChars',
  'config.hint.modelOverride',
  'config.hint.stream',
  'config.hint.templateDir',
  'config.intro',
  'config.invalidModel',
  'config.invalidNumber',
  'config.loading',
  'config.readonly',
  'config.required',
  'config.save',
  'config.saved',
  'config.saving',
  'config.title',
  'config.unavailable',
  'entry.ariaLabel',
  'error.code',
  'state.done',
  'state.emptyHint',
  'state.error',
  'state.ready',
  'state.stillGenerating',
  'state.waiting',
])

/**
 * 冻结的「文档里有、locale 里还没有」名单。
 *
 * 这些是规格提前定稿、实现尚未落地的键（或文档引用的代码标识），属于已知欠账。
 * 只有这份名单内的文档独有键允许存在；出现新的即失败，防止「退役一个键、只删
 * locale 不删规格行」悄悄滑进 pending。名单里的键一旦进了 locale 或从文档消失，
 * 会被 `stalePending` 提示删除。
 */
const PENDING_ALLOWLIST = new Set([
  'conversation.input.left',
  'document.body',
  'done.text',
  'plugins.bundle.config',
  'settings.title',
  'state.history',
  'template.builtin',
])

/**
 * 递归取叶子字符串键，按点号拼接。
 *
 * 与运行时 `src/client/locale.ts` 的 flatten 有一处刻意的差异：那边丢弃 `meta`
 * 对象（宿主清单用，不进 `LocaleDict`），这里展开成 `meta.title` / `meta.description`
 * ——规格表 §7 末尾就登记了这两条。除此之外口径一致。
 */
function collectKeys(source, prefix = '') {
  const keys = []
  for (const [key, value] of Object.entries(source)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string') keys.push(path)
    else if (value !== null && typeof value === 'object') keys.push(...collectKeys(value, path))
  }
  return keys
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    console.error(`[check-locale-keys] 读不出 ${path}：${error.message}`)
    process.exit(1)
  }
}

/**
 * 文档里登记过的键：全文任意位置的反引号片段都算，不限于表格首列——规格正文引用
 * 某个键（「只在 `history.readonly` 时显示」）同样是登记。
 */
function collectDocumentedKeys() {
  let text
  try {
    text = readFileSync(docPath, 'utf8')
  } catch (error) {
    console.error(`[check-locale-keys] 读不出 ${docPath}：${error.message}`)
    process.exit(1)
  }
  const keys = new Set()
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    if (KEY_RE.test(match[1])) keys.add(match[1])
  }
  return keys
}

function main() {
  const zhKeys = new Set(collectKeys(readJson(zhPath)))
  const enKeys = new Set(collectKeys(readJson(enPath)))
  const documented = collectDocumentedKeys()

  const problems = []
  const pending = []
  const staleBaseline = []
  const stalePending = []

  for (const key of zhKeys) {
    if (documented.has(key)) continue
    if (BASELINE.has(key)) continue
    problems.push(`${key}（zh 有、06-ui.md 没有）：把它的中英文登记进 §7 文案表`)
  }
  for (const key of zhKeys) if (!enKeys.has(key)) problems.push(`${key}（zh 有、en 没有）`)
  for (const key of enKeys) if (!zhKeys.has(key)) problems.push(`${key}（en 有、zh 没有）`)
  for (const key of documented) if (!zhKeys.has(key)) pending.push(key)
  // 文档独有键只允许出现在冻结名单里；否则退役键会借 pending 名义留在规格中。
  for (const key of pending) {
    if (!PENDING_ALLOWLIST.has(key)) {
      problems.push(
        `${key}（06-ui.md 有、zh 没有，且不在 PENDING_ALLOWLIST）：删掉这条文档键，或补中英文案`,
      )
    }
  }
  for (const key of BASELINE) if (documented.has(key) || !zhKeys.has(key)) staleBaseline.push(key)
  for (const key of PENDING_ALLOWLIST) {
    if (zhKeys.has(key) || !documented.has(key)) stalePending.push(key)
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-locale-keys] ${problem}`)
    console.error('[check-locale-keys] 文案键与规格文档对不上，先补文档或补另一种语言再提交。')
    process.exit(1)
  }

  const noted = zhKeys.size - [...zhKeys].filter((key) => !documented.has(key)).length
  console.log(
    `[check-locale-keys] ${zhKeys.size} 条文案：${noted} 条已登记、` +
      `${zhKeys.size - noted} 条属历史缺口（BASELINE ${BASELINE.size} 条）`,
  )
  if (pending.length > 0) {
    console.log(
      `[check-locale-keys] 文档里另有 ${pending.length} 条尚未实现（均在 PENDING_ALLOWLIST）：${pending.join('、')}`,
    )
  }
  if (staleBaseline.length > 0) {
    console.log(
      `[check-locale-keys] BASELINE 里这几条已经不需要了，可以删：${staleBaseline.join('、')}`,
    )
  }
  if (stalePending.length > 0) {
    console.log(
      `[check-locale-keys] PENDING_ALLOWLIST 里这几条已经落地或不再出现，可以删：${stalePending.join('、')}`,
    )
  }
}

try {
  main()
} catch (error) {
  console.error(`[check-locale-keys] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
