#!/usr/bin/env node
/**
 * 探针脚本里禁止用类名定位（门禁）。
 *
 * 探针用 `locator('.dsh-po-xxx')` 找元素时，改一个 BEM 修饰符就会连带坏掉证据，
 * 而失败信息只说「找不到」，看不出是把类名写错了。定位一律走 `data-dsh-po-*`
 * 锚点（见 `GLOSSARY.md`「探针锚点」与 `docs/spec/06-ui.md` §7）。
 *
 * jsdom 测试里按动作文案找按钮也会静默失配：删掉按钮后 `findButton('action.xxx')`
 * 返回 `undefined`，`?.click()` 一跳过，用例就退化成假绿。测试要找动作按钮一律用
 * `data-dsh-po-action` 锚点（`findAction` / `clickAction`），不再传 `action.*`、
 * `history.*`、`iterate.*` 文案键。
 *
 * 例外：`#dsh-po-config-*` 这类 id 允许——表单里它是 `<label htmlFor>` 的绑定目标，
 * 改名是显式改动、不会静默失效。规则与例外同见 `CODING_STANDARDS.md`。
 */

import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { rootFromArgv } from './check-lib.mjs'

const root = rootFromArgv('.')

/** 会取选择器的调用；正则只抓第一个字符串实参。 */
const CALL =
  /\b(?:locator|querySelector|querySelectorAll|waitForSelector)\s*\(\s*(['"`])([^'"`]*)\1/g

/** 类名选择器：`.dsh-po-` 后跟字母，排除 `.dsh-po.po` 这种连写。 */
const CLASS = /\.dsh-po-[a-z]/i

/** 需要扫描的脚本：宿主界面探针统一叫 `ui-*.mjs`。 */
const FILE = /^ui-[^/]*\.mjs$/

/** jsdom 测试文件。 */
const TEST_FILE = /^[^/]*\.test\.ts$/

/** 测试里把动作文案键当按钮查找入口的调用。 */
const TEST_ACTION_CALL =
  /\b(?:findButton|findButtonIn|clickLabel)\s*\([^\n;]*?['"`]([a-z]+\.[a-zA-Z0-9-]+)['"`]/g

/** 动作按钮文案键前缀。 */
const ACTION_LABEL_KEY = /^(?:action|history|iterate)\./

/** 找出一个文件里所有违规的类名选择器。 */
function problemsIn(file, source) {
  const problems = []
  for (const match of source.matchAll(CALL)) {
    const selector = match[2]
    if (!CLASS.test(selector)) continue
    const line = source.slice(0, match.index).split('\n').length
    problems.push(`${file}:${line} ${match[1]}${selector}${match[1]}`)
  }
  return problems
}

/** 找出测试里按动作文案键查找按钮的调用。 */
function testProblemsIn(file, source) {
  const problems = []
  for (const match of source.matchAll(TEST_ACTION_CALL)) {
    if (!ACTION_LABEL_KEY.test(match[1])) continue
    const line = source.slice(0, match.index).split('\n').length
    problems.push(`${file}:${line} ${match[0].trim()}`)
  }
  return problems
}

const entries = await readdir(join(root, 'scripts'), { withFileTypes: true }).catch(() => [])
const files = entries
  .filter((entry) => entry.isFile() && FILE.test(entry.name))
  .map((entry) => join(root, 'scripts', entry.name))
  .sort()

const testEntries = await readdir(join(root, 'test'), { withFileTypes: true }).catch(() => [])
const testFiles = testEntries
  .filter((entry) => entry.isFile() && TEST_FILE.test(entry.name))
  .map((entry) => join(root, 'test', entry.name))
  .sort()

const problems = []
for (const file of files) {
  problems.push(
    ...problemsIn(relative(root, file).replaceAll('\\', '/'), await readFile(file, 'utf8')),
  )
}
for (const file of testFiles) {
  problems.push(
    ...testProblemsIn(relative(root, file).replaceAll('\\', '/'), await readFile(file, 'utf8')),
  )
}

if (problems.length > 0) {
  console.error('[check-probe-selectors] 探针或测试仍按不稳定入口定位：')
  for (const problem of problems) console.error(`  ${problem}`)
  console.error(
    '探针改用 data-dsh-po-* 锚点；测试动作按钮改用 findAction/clickAction（规则见 CODING_STANDARDS.md）。',
  )
  process.exit(1)
}

console.log(
  `[check-probe-selectors] ${files.length} 个探针脚本与 ${testFiles.length} 个 jsdom 测试全部按 data-* 锚点定位`,
)
