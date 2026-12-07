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
const BASELINE = new Set([])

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

/**
 * §7 文案表里的键与中英两列的值。
 *
 * 键集比对只能证明「登记过」，证明不了「写对」：§7 是权威来源，locale 是运行时
 * 词典，两边的文案正文必须逐字一致。2026-12-07 复盘时这项比对尚不存在，只能靠
 * 人眼扫表。
 *
 * 只解析 `## 7.` 到下一个 `## ` 之间的三列表格；文档没有这一节时返回 null，
 * 由调用方跳过（夹具里的小文档不必造整张表）。
 */
function collectDocumentedValues() {
  let text
  try {
    text = readFileSync(docPath, 'utf8')
  } catch (error) {
    console.error(`[check-locale-keys] 读不出 ${docPath}：${error.message}`)
    process.exit(1)
  }
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith('## 7. '))
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith('## ')) {
      end = i
      break
    }
  }
  const rows = []
  for (let i = start; i < end; i += 1) {
    const line = lines[i]
    if (!line.startsWith('|')) continue
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim())
    if (cells.length !== 3) continue
    const key = cells[0].match(/^`([^`]+)`$/)?.[1]
    if (key === undefined || !KEY_RE.test(key)) continue
    rows.push({
      key,
      line: i + 1,
      zh: cells[1].replace(/\\\|/g, '|'),
      en: cells[2].replace(/\\\|/g, '|'),
    })
  }
  return rows
}

/**
 * 键 → 值。`locale/*.json` 用的是扁平点号键（`"state.done": "已完成"`），
 * 所以按 `collectKeys` 拼出来的路径查，而不是把键再按点号拆开下钻。
 */
function collectValues(source, prefix = '') {
  const entries = []
  for (const [key, value] of Object.entries(source)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string') entries.push([path, value])
    else if (value !== null && typeof value === 'object')
      entries.push(...collectValues(value, path))
  }
  return entries
}

function main() {
  const zhSource = readJson(zhPath)
  const enSource = readJson(enPath)
  const zhKeys = new Set(collectKeys(zhSource))
  const enKeys = new Set(collectKeys(enSource))
  const documented = collectDocumentedKeys()
  const zhValues = Object.fromEntries(collectValues(zhSource))
  const enValues = Object.fromEntries(collectValues(enSource))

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

  // 值级比对：§7 的中英两列必须与 locale 词典逐字一致。
  const documentedValues = collectDocumentedValues()
  let valueChecked = 0
  if (documentedValues === null) {
    console.log('[check-locale-keys] 文档没有 §7 文案表，跳过值级比对')
  } else {
    for (const row of documentedValues) {
      if (!(row.key in zhValues)) continue
      valueChecked += 1
      if (row.zh !== zhValues[row.key]) {
        problems.push(
          `${row.key}（第 ${row.line} 行中文与 locale/zh.json 不一致）：文档写「${row.zh}」，词典是「${zhValues[row.key]}」`,
        )
      }
      if (row.key in enValues && row.en !== enValues[row.key]) {
        problems.push(
          `${row.key}（第 ${row.line} 行英文与 locale/en.json 不一致）：文档写「${row.en}」，词典是「${enValues[row.key]}」`,
        )
      }
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-locale-keys] ${problem}`)
    console.error('[check-locale-keys] 文案键与规格文档对不上，先补文档或补另一种语言再提交。')
    process.exit(1)
  }

  const noted = zhKeys.size - [...zhKeys].filter((key) => !documented.has(key)).length
  console.log(
    `[check-locale-keys] ${zhKeys.size} 条文案：${noted} 条已登记、` +
      `${zhKeys.size - noted} 条属历史缺口（BASELINE ${BASELINE.size} 条）、` +
      `${valueChecked} 条中英值与 §7 一致`,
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
