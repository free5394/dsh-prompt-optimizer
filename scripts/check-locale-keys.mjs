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
 * 4. 反方向：`zh` 的每个键都必须在 `src/`、`test/`、`scripts/` 里被引用过，否则是
 *    死键（退役键例外，见下）。#58 实测——删掉底部【关闭】按钮后 `action.close` 只剩文档和词典两处，
 *    三道配置自检全绿，唯一手段是人眼 grep。键名可文本判定，所以归到脚本里。
 *    例外：登记在 `RETIRED_KEYS` 的退役键豁免死键检查（仍须在词典与 §7 表**行**里，
 *    且不得再被源码引用）。这里认「§7 表行」而不是「全文出现过该键」——退役注记
 *    本身就写着键名，按全文判会让删表行也照样通过。
 * 5. 引用扫描必须是闭集：除 `SOURCE_SCAN` 外任何被跟踪的源码/夹具都属于「没被扫」，
 *    出现即失败。往 `src/` 新加一层目录而忘了登记，会让死键检查静默变成半分。
 * 6. 反方向的另一条：源码里 `t('a.b')` 或 `translate('a.b')` 这种整条字面量键，必须存在于
 *    `zh` 词典。缺了运行时原样返回键名，界面直接显示 `a.b`，而所有测试全绿（2026-12-08 复盘实测）。
 *    `ConfigForm.tsx` 收的是 `translate` 这个别名，只认 `t(` 会漏掉整片配置表单文案。
 *    键名由变量拼出来的（`translate(issue.key)`、`config.field.${field}`）判不了，只能靠人眼。
 *
 * 不覆盖：同一键在两种语言里的措辞差异，以及文档表格里非键名的字面量。
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { abort, argValue, failProblems, gitAt, readOrFail, runMain } from './check-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** `--zh` / `--en` / `--doc` / `--src` 覆盖默认路径，便于用夹具验证检查器本身。 */
function argPath(flag, fallback) {
  return resolve(process.cwd(), argValue(flag.slice(2), fallback))
}

/**
 * 引用扫描的根目录列表。
 *
 * 生产环境不传 `--src`，只扫 `SOURCE_SCAN` 这三处——绝不能退化成扫整个仓库：本地
 * `dist/`、`coverage/` 等产物里会把词典键整条烘进去，于是死键一律「有引用」，CI
 * 干净检出却全部报死键（#69 实测：本地绿、CI 红，就是扫了 `dist/`）。
 *
 * 夹具传 `--src <临时目录>`，把「引用扫描」这一层单独验出来——否则夹具里的键会被
 * 本仓库真实源码误判成已引用。
 */
const srcFlag = process.argv.reduce(
  (accumulated, arg, index) =>
    arg === '--src' && process.argv[index + 1] ? process.argv[index + 1] : accumulated,
  '',
)
const srcRoots = () =>
  srcFlag === ''
    ? SOURCE_SCAN.map((root) => join(repoRoot, root))
    : [resolve(process.cwd(), srcFlag)]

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
 * 退役名单（数据在 `scripts/locale-retired.json`；不放 `locale/`，宿主会把该目录下的
 * json 当展示清单扫，放进去会让插件详情页打不开）：已被新键取代、界面不再渲染，但按决定暂留
 * 词典与 §7 表等待清理批次的键。`test/locale.test.ts` 的死键用例读同一份文件。
 *
 * 为什么单列：死键检查会拦「zh 有、源码无引用」，而「保留退役」恰恰要求暂时留下
 * 无引用的键；这份名单就是那个显式豁免。退役键仍受其余规则约束：
 * - 必须同时在 `zh`、`en` 词典与 `06-ui.md` §7 里（值级比对照常做）；
 * - 不得再被 `src/`、`test/` 引用（`scripts/` 是门禁与夹具，不算引用点）——退役没做干净
 *   （还有调用点）要报错。
 * 清理批次删除键时，连同这里的条目与 §7 行一起删；已从词典或文档消失的条目会作为
 * stale 提示打印出来。
 */
const RETIRED_KEYS = new Set(
  JSON.parse(readFileSync(new URL('./locale-retired.json', import.meta.url), 'utf8')),
)

/**
 * 冻结的「文档里有、locale 里还没有」名单。
 *
 * 这些是规格提前定稿、实现尚未落地的键（或文档引用的代码标识），属于已知欠账。
 * 只有这份名单内的文档独有键允许存在；出现新的即失败，防止「退役一个键、只删
 * locale 不删规格行」悄悄滑进 pending。名单里的键一旦进了 locale 或从文档消失，
 * 会被 `stalePending` 提示删除。
 */
const PENDING_ALLOWLIST = new Set([])

/** 扫描根：仓库内相对 POSIX 路径，只用正斜杠，便于与 `git ls-files` 输出直接比对。 */
const SOURCE_SCAN = ['src/', 'test/', 'scripts/']

/** 认作源码或夹具的扩展名；`vue`/`html` 之类真出现时由闭集检查逼着登记。 */
const SOURCE_EXT_RE = /\.(?:tsx?|mjs|cjs|jsx?)$/

/**
 * 由模板字面量动态拼出的键前缀：配置表单按 schema 字段名拼键，源码里只有
 * `` `config.field.${field.key}` `` 这种形态，整条键名并不逐字出现。这类前缀只要
 * 在源码里出现过模板字面量（`` `config.field. ``）就认作该前缀下所有键的引用——
 * 键清单由 schema 决定，不能凭空多出词典里没有的键。
 */
const DYNAMIC_KEY_PREFIXES = ['config.field.', 'config.hint.']

/**
 * 键被「引用」的判定依据：源码里逐字出现的 `'键'` / `"键"` / `` `键` ``。
 *
 * 只认字面量——`t(someVar)` 这种推导键不算引用。唯一例外是 `DYNAMIC_KEY_PREFIXES`
 * 下的键：`config.field.${field.key}` 这类模板字面量，整条键名不逐字出现，但前缀
 * `` `config.field. `` 可见，且键清单由 schema 决定，故按前缀认作引用。
 */
function referencesKey(source, key) {
  if (source.includes(`'${key}'`) || source.includes(`"${key}"`) || source.includes(`\`${key}\``)) {
    return true
  }
  return DYNAMIC_KEY_PREFIXES.some(
    (prefix) => key.startsWith(prefix) && source.includes(`\`${prefix}`),
  )
}

/**
 * 源码里调用了翻译函数的整条字面量键：`t('a.b')` / `t("a.b")`。
 *
 * 这是反方向的第二条：`referencesKey` 判「词典里的键有没有被引用」，这里判「引用的键
 * 在不在词典里」。缺了运行时原样返回键名（`t('a.b')` 渲染成 `a.b`），界面错、测试全绿。
 *
 * 只认整条字面量：`t(key)`、`` t(`config.field.${field}`) `` 键名不是静态的，判不了，
 * 留白而不是误判。
 */
function collectCalledKeys(source) {
  const keys = new Set()
  for (const match of source.matchAll(/\b(?:t|translate)\(\s*(['"])([^'"\\\n]+)\1/g)) {
    if (KEY_RE.test(match[2])) keys.add(match[2])
  }
  return keys
}

/**
 * 宿主清单文案：宿主在加载插件时直接读 `locale/*.json` 的 `meta` 对象，从不经过
 * `src/` 的 `flatten`/`translate`，所以源码里没有引用是正确形态。豁免只给这两条。
 */
const HOST_MANIFEST_KEYS = new Set(['meta.title', 'meta.description'])

/** 列出扫描根下的源码与夹具文件（绝对路径）。 */
function listSourceFiles(root) {
  const files = []
  const pending = [root]
  while (pending.length > 0) {
    const dir = pending.pop()
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) pending.push(path)
      else if (SOURCE_EXT_RE.test(entry.name)) files.push(path)
    }
  }
  return files
}

/** 仓库内被跟踪的源码与夹具，POSIX 相对路径；用来证明扫描根是闭集。 */
function trackedSourceFiles() {
  const result = gitAt(repoRoot, ['ls-files', ...SOURCE_SCAN])
  if (result.status !== 0) abort(`[check-locale-keys] git ls-files 失败：${result.stderr ?? ''}`)
  return result.stdout
    .split('\n')
    .filter((line) => SOURCE_EXT_RE.test(line))
    .sort()
}

/**
 * 递归取叶子字符串键值对，按点号拼接路径。
 *
 * 与运行时 `src/client/locale.ts` 的 flatten 有一处刻意的差异：那边丢弃 `meta`
 * 对象（宿主清单用，不进 `LocaleDict`），这里展开成 `meta.title` / `meta.description`
 * ——规格表 §7 末尾就登记了这两条。除此之外口径一致。
 */
function walkLeaves(source, prefix = '') {
  const entries = []
  for (const [key, value] of Object.entries(source)) {
    const path = prefix === '' ? key : `${prefix}.${key}`
    if (typeof value === 'string') entries.push([path, value])
    else if (value !== null && typeof value === 'object') entries.push(...walkLeaves(value, path))
  }
  return entries
}

function readJson(path) {
  return JSON.parse(readOrFail(path, path))
}

function readDoc() {
  return readOrFail(docPath, docPath)
}

/**
 * 文档里登记过的键：全文任意位置的反引号片段都算，不限于表格首列——规格正文引用
 * 某个键（「只在 `history.readonly` 时显示」）同样是登记。
 */
/** DOM/运行时全局对象前缀：避免把 `` `document.documentElement.lang` `` 误判为文案键。 */
const DOM_GLOBAL_PREFIXES = ['document.', 'window.', 'globalThis.']

function collectDocumentedKeys(text) {
  const keys = new Set()
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1]
    if (DOM_GLOBAL_PREFIXES.some((prefix) => token.startsWith(prefix))) continue
    if (KEY_RE.test(token)) keys.add(token)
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
 * 文档没有 `## 7.` 这一节时返回 null，由调用方跳过（夹具里的小文档不必造整张表）。
 * 有这一节却一行也没解析出来时返回空数组——那是表格形状变了，必须显性失败，
 * 不能当「没有表」静默放行。
 */
function collectDocumentedValues(text) {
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
  const malformed = []
  for (let i = start; i < end; i += 1) {
    const row = tableRow(lines[i], i + 1)
    if (row === undefined) continue
    if ('malformed' in row) {
      malformed.push(row.malformed)
      continue
    }
    rows.push(row.ok)
  }
  return { rows, malformed }
}

/**
 * 一行文案表格：合法行返回 `{ ok }`，键对但列数不对返回 `{ malformed }`，不是文案行返回
 * undefined（表头、分隔行、正文都不算）。
 *
 * 单元格里的 `\\|` 是转义后的竖线，还原后再比值——文档表里「选项 A | 选项 B」很常见。
 */
function tableRow(line, lineNumber) {
  if (!line.startsWith('|')) return undefined
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((cell) => cell.trim())
  const key = cells[0]?.match(/^`([^`]+)`$/)?.[1]
  if (key === undefined || !KEY_RE.test(key)) return undefined
  if (cells.length !== 3) return { malformed: { key, line: lineNumber, cells: cells.length } }
  const unescape = (cell) => cell.replace(/\\\|/g, '|')
  return {
    ok: { key, line: lineNumber, zh: unescape(cells[1]), en: unescape(cells[2]) },
  }
}

function main() {
  const zhSource = readJson(zhPath)
  const enSource = readJson(enPath)
  const docText = readDoc()
  const zhKeys = new Set(walkLeaves(zhSource).map(([key]) => key))
  const enKeys = new Set(walkLeaves(enSource).map(([key]) => key))
  const documented = collectDocumentedKeys(docText)
  const zhValues = Object.fromEntries(walkLeaves(zhSource))
  /**
   * §7 文案表的行键集。
   *
   * 退役键必须登记在 §7 表里，不能只出现在别处的反引号里：`06-ui.md` 的退役注记本身就
   * 写着 `history.title`，用它判「登记过」的话，删掉 §7 行也照样被判成已登记——值级
   * 比对随之静默消失，退役键文案就能漂移而门禁全绿。所以只认表行。
   */
  const documentedValues = collectDocumentedValues(docText)
  /** §7 表行键集；`documentedValues === null`（文档没有 §7）时为空集，调用方须先判空。 */
  const section7Keys =
    documentedValues === null ? new Set() : new Set(documentedValues.rows.map((row) => row.key))
  const enValues = Object.fromEntries(walkLeaves(enSource))

  const problems = []
  const pending = []
  const staleBaseline = []
  const stalePending = []
  const staleRetired = []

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
  for (const key of RETIRED_KEYS) {
    // 文档压根没有 §7 一节时不判「有没有表行」：表格不存在，谈不上登记被绕开，而且
    // 值级比对本身在这一情形下也跳过（见下方 documentedValues === null 分支），两边口径
    // 必须一致，否则会对着一个不存在的表报「退役键没登记」。
    if (documentedValues === null) continue
    if (!zhKeys.has(key) || !enKeys.has(key)) {
      staleRetired.push(key)
      continue
    }
    // 退役键仍在词典里却丢了 §7 行：不是「可以清理」，而是登记被绕开了。注记里那处反引号
    // 会让全文扫描误判成已登记，值级比对随之静默少一行，所以这条必须计失败而不是只提示。
    // 注意这里不能再同时 staleRetired.push —— 否则同一条键既「可以删」又「必须补」。
    if (!section7Keys.has(key)) {
      problems.push(`${key}（在 RETIRED_KEYS 里，但 §7 表没有它的行）：退役键也必须登记在 §7 表里`)
    }
  }
  for (const key of PENDING_ALLOWLIST) {
    if (zhKeys.has(key) || !documented.has(key)) stalePending.push(key)
  }

  // 闭集：被跟踪的源码与夹具必须全部落在扫描根下，否则死键检查只扫了一半。
  const tracked = trackedSourceFiles()
  const scanned = srcRoots()
    .flatMap((root) => listSourceFiles(root))
    .map((path) => relative(repoRoot, path).split(sep).join('/'))
    .sort()
  const unscanned = tracked.filter(
    (path) => !SOURCE_SCAN.some((root) => path.startsWith(root)) && !path.endsWith('.d.ts'),
  )
  if (unscanned.length > 0) {
    problems.push(
      `这些源码不在 SOURCE_SCAN（${SOURCE_SCAN.join(' ')}）里，死键检查扫不到它们：${unscanned.join('、')}——把它加进 SOURCE_SCAN`,
    )
  }

  // 引用扫描：词典里的键必须在源码或夹具里被逐字引用过，否则就是删了调用点没删文案。
  // RETIRED_KEYS 里的键反过来——豁免死键，但不得再被引用。
  // 读取一律用 resolve：夹具在 os.tmpdir() 时可能与仓库跨盘，relative() 会原样返回带盘符的
  // 绝对路径，join(repoRoot, 绝对路径) 会拼出 `D:\repo\C:\...` 这种非法路径（Windows 实测）。
  const sources = scanned.map((path) => readFileSync(resolve(repoRoot, path), 'utf8'))
  const deadKeys = []
  let referencedCount = 0
  for (const key of zhKeys) {
    if (HOST_MANIFEST_KEYS.has(key)) continue
    if (RETIRED_KEYS.has(key)) continue
    if (sources.some((source) => referencesKey(source, key))) {
      referencedCount += 1
      continue
    }
    deadKeys.push(key)
  }
  for (const key of deadKeys) {
    problems.push(
      `${key}（zh 有、源码没有引用）：删掉这条文案，或补回它的调用点——留着只会让词典与界面各说一套`,
    )
  }
  // 退役键不得再被产品代码或测试引用；scripts/ 是门禁与夹具（含本脚本的名单定义），
  // 不算引用点。夹具模式（--src）下扫描根就是夹具目录，整体当作源码看。
  const retiredSources = scanned
    .filter((path) => srcFlag !== '' || path.startsWith('src/') || path.startsWith('test/'))
    .map((path) => readFileSync(resolve(repoRoot, path), 'utf8'))
  for (const key of RETIRED_KEYS) {
    if (zhKeys.has(key) && retiredSources.some((source) => referencesKey(source, key))) {
      problems.push(
        `${key}（在 RETIRED_KEYS 里，但源码仍有引用）：退役键不应再被引用——要么恢复使用并从退役名单移除，要么删掉调用点`,
      )
    }
  }

  // 反方向的第二条：源码引用了词典里没有的键，运行时原样显示键名，测试全绿。
  //
  // 只扫 `src/`（夹具传 `--src` 时扫该根）：`test/` 与 `scripts/` 里的 `t('a.b')` 多是
  // 夹具字面量——`quality-probe.mjs` 自己就写着 `t('a.ghost')` 当反例，一起扫会把它
  // 当成真实调用，门禁自己咬自己。
  const orphanScan = srcFlag === '' ? scanned.filter((path) => path.startsWith('src/')) : scanned
  const calledKeys = new Set()
  for (const path of orphanScan) {
    for (const key of collectCalledKeys(readFileSync(resolve(repoRoot, path), 'utf8')))
      calledKeys.add(key)
  }
  for (const key of calledKeys) {
    if (zhKeys.has(key)) continue
    problems.push(
      `${key}（源码里有 t('${key}') 或 translate('${key}')、locale/zh.json 没有）：补上中英文案，或把键名改对`,
    )
  }

  // 值级比对：§7 的中英两列必须与 locale 词典逐字一致。
  let valueChecked = 0
  if (documentedValues === null) {
    console.log('[check-locale-keys] 文档没有 §7 文案表，跳过值级比对')
  } else {
    for (const row of documentedValues.malformed) {
      problems.push(
        `06-ui.md 第 ${row.line} 行的 ${row.key} 分成 ${row.cells} 列（应为 3 列）：表格形状变了，值级比对会漏掉这一行`,
      )
    }
    for (const row of documentedValues.rows) {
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

  failProblems(problems, '[check-locale-keys] 文案键与规格文档、源码引用对不上，先补齐再提交。')

  const noted = zhKeys.size - [...zhKeys].filter((key) => !documented.has(key)).length
  console.log(
    `[check-locale-keys] ${zhKeys.size} 条文案：${noted} 条已登记、` +
      `${zhKeys.size - noted} 条属历史缺口（BASELINE ${BASELINE.size} 条）、` +
      `${valueChecked} 条中英值与 §7 一致、` +
      `${referencedCount} 条有源码引用（${scanned.length} 个文件，另 ${HOST_MANIFEST_KEYS.size} 条由宿主清单读取、` +
      `${[...RETIRED_KEYS].filter((key) => zhKeys.has(key)).length} 条为退役保留）、` +
      `${calledKeys.size} 个 t(…)/translate(…) 调用键都在词典里`,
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
  if (staleRetired.length > 0) {
    console.log(
      `[check-locale-keys] RETIRED_KEYS 里这几条已不在词典或 §7 表里，可以删：${staleRetired.join('、')}`,
    )
  }
}

runMain(main, 'check-locale-keys')
