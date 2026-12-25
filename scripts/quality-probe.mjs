#!/usr/bin/env node
/**
 * 质量门自检：逐层证明每一层真的能拦住问题。
 *
 * 历史任务规格的 Testing Decisions
 * 第 2 条要求「每一层都能独立失败」，原先写在文档里让人手工跑。这里把它变成一条
 * 命令：在 `os.tmpdir()/dsh-quality-probe/<pid>/` 里造违规夹具（仓库之外，误落
 * 最多弄脏临时目录），逐层跑，任何一层拦不住就整体失败。
 *
 * 判定只依赖退出码与「文件被改成什么」，不看工具版本、不比对格式化字节。
 * 不碰仓库内任何被跟踪文件；临时目录用完即删。
 *
 * 验的是「仓库配置能不能拦住问题」，不是 Prettier / oxlint / tsc 自身的正确性：
 * 跑的都是仓库里的 .prettierrc.json、.oxlintrc.json 与 tsconfig.json。
 *
 * 不覆盖三层，理由写在 CONTRIBUTING.md：test 与 build（输入是本仓库的测试与源码，
 * 造必失败的断言只能证明 `node --test` 自己会红）、以及 pre-commit「只改暂存文件」
 * 与 CI 命令序列——那两条要真跑 git 提交，属于集成行为，仍靠流程与 CI 现场保证。
 *
 * 已覆盖的主题：样式缩进与文案键两条配置自检、`scripts/check-host-deps.mjs` 本身、
 * `scripts/check-spec-paths.mjs`、四个曾静默失效的分支（at-rule 块级跳过含字符串花括号、
 * 缺 `plugins`、宿主包子路径、规格路径的行号后缀与「（未创建）」粒度）、文案键的
 * 「文档独有且不在 PENDING_ALLOWLIST」、`check-spec-config.mjs` 规格配置项一致性、
 * 块注释碎屑（拦下 / 放行散文 / 认 allow / 扫描根缺失报错）、提交类别（docs、test 两类各拦，
 * feat 与 Merge 放行，docs 只含 docs 放行，消息文件分支照判）。最终项数以运行输出的
 * `results.length` 为准，序号清单不再逐项维护——条目一多就会漂。
 */

import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { abort, gitAt, gitEnv, gitOrThrow } from './check-lib.mjs'

const require = createRequire(import.meta.url)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/**
 * 夹具工作目录放在**仓库之外**的系统临时目录。
 *
 * 原先放在 `.scratch/quality-probe/<pid>/`——在仓库里面。夹具里要 `git init` + `commit`，
 * 一旦某次 git 调用没落到夹具仓库（cwd 失效、目录被并发删掉），它就会一路向上找到主仓库，
 * 把 seed/plan 提交写到真实分支上。2026-12-21 实际发生过：主分支被塞进五组 `probe@local`
 * 的 `seed`/`plan` 提交，worktree 的 HEAD 也被改成 `feat`。放到仓库外之后，这种误落最多
 * 弄脏临时目录，碰不到任何真实 ref。
 */
const workDir = join(tmpdir(), 'dsh-quality-probe', String(process.pid))

/** 解析依赖包里的可执行脚本，统一用当前 node 跑，避开 shell 与 .cmd 差异。 */
function resolveBin(pkg, subpath) {
  try {
    return require.resolve(`${pkg}/${subpath}`)
  } catch {
    const pkgDir = dirname(require.resolve(`${pkg}/package.json`))
    return join(pkgDir, subpath)
  }
}

const bins = {
  prettier: resolveBin('prettier', 'bin/prettier.cjs'),
  oxlint: resolveBin('oxlint', 'bin/oxlint'),
  tsc: resolveBin('typescript', 'bin/tsc'),
  rulesGate: join(repoRoot, 'scripts', 'check-lint-rules.mjs'),
  stylesGate: join(repoRoot, 'scripts', 'check-styles-indent.mjs'),
  specStylesGate: join(repoRoot, 'scripts', 'check-styles-spec.mjs'),
  localeGate: join(repoRoot, 'scripts', 'check-locale-keys.mjs'),
  planProbeGate: join(repoRoot, 'scripts', 'check-plan-probes.mjs'),
  hostDepsGate: join(repoRoot, 'scripts', 'check-host-deps.mjs'),
  specPathsGate: join(repoRoot, 'scripts', 'check-spec-paths.mjs'),
  specConfigGate: join(repoRoot, 'scripts', 'check-spec-config.mjs'),
  specHostDepsGate: join(repoRoot, 'scripts', 'check-spec-host-deps.mjs'),
  peersGate: join(repoRoot, 'scripts', 'check-peers.mjs'),
  specCardStateGate: join(repoRoot, 'scripts', 'check-spec-card-state.mjs'),
  specErrorsGate: join(repoRoot, 'scripts', 'check-spec-errors.mjs'),
  specTablesGate: join(repoRoot, 'scripts', 'check-spec-tables.mjs'),
  specCardTransitionsGate: join(repoRoot, 'scripts', 'check-spec-card-transitions.mjs'),
  docsCountsGate: join(repoRoot, 'scripts', 'check-docs-counts.mjs'),
  jsdomPreloadGate: join(repoRoot, 'scripts', 'check-jsdom-preload.mjs'),
  commentedCodeGate: join(repoRoot, 'scripts', 'check-commented-code.mjs'),
  commitScopeGate: join(repoRoot, 'scripts', 'check-commit-scope.mjs'),
  probeRouteGate: join(repoRoot, 'scripts', 'check-probe-route.mjs'),
  probeSelectorGate: join(repoRoot, 'scripts', 'check-probe-selectors.mjs'),
  evidenceCoverageGate: join(repoRoot, 'scripts', 'check-evidence-coverage.mjs'),
}

function run(bin, args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: gitEnv({ FORCE_COLOR: '0' }),
  })
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
  }
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok })
  const mark = ok ? 'ok  ' : 'FAIL'
  console.log(`${mark} ${name}${detail ? `  — ${detail}` : ''}`)
}

function fixture(name, content) {
  const path = join(workDir, name)
  writeFileSync(path, content, 'utf8')
  return path
}

/**
 * 跑一个门禁脚本并立刻判定：`verdict` 拿 `{ status, output }` 判是否按预期，`exit=` 自动带。
 *
 * 文案与判据逐字照各调用点原样传入，这里只省掉「先 run 再 check」的重复转录。
 */
function gate(bin, args, name, verdict) {
  const result = run(bin, args)
  check(name, verdict(result), `exit=${result.status}`)
  return result
}

/** 判「拦下且输出里有这个标记」；不传 result 时用 gate 内部跑的那次。 */
function rejects(pattern, result) {
  return (r = result) => r.status !== 0 && pattern.test(r.output)
}

/** 判「放行」。 */
function accepts(result) {
  return result.status === 0
}

/** 判「拦下且输出里出现这段文字」；不传 result 时用 gate 内部跑的那次。 */
function includes(text, result) {
  return (r = result) => r.status !== 0 && r.output.includes(text)
}

function main() {
  mkdirSync(workDir, { recursive: true })

  // 夹具在仓库外，显式给一个空的 ignore-path，避免宿主目录的忽略规则把夹具文件跳过
  const ignorePath = join(workDir, 'no-ignore')
  writeFileSync(ignorePath, '', 'utf8')
  const prettierArgs = ['--config', join(repoRoot, '.prettierrc.json'), '--ignore-path', ignorePath]

  // 1. format: 好格式通过
  const good = fixture('good.ts', 'export const value = 1\n')
  gate(
    bins.prettier,
    ['--check', ...prettierArgs, good],
    'format 层放行已格式化文件',
    (result) => result.status === 0,
  )

  // 2. format: 坏格式被拦
  const ugly = fixture('ugly.ts', 'export function ugly() {\n    return "double quoted"\n}\n')
  gate(
    bins.prettier,
    ['--check', ...prettierArgs, ugly],
    'format 层拦下未格式化文件',
    (result) => result.status !== 0,
  )

  // 3. lint: 语义问题不会被静默放过
  const looseEqual = fixture(
    'loose-equal.ts',
    'export function same(a: number, b: number): boolean {\n  return a == b\n}\n',
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), looseEqual],
    'lint 层拦下 a == b（eqeqeq）',
    (result) => result.status !== 0 && /eqeqeq/.test(result.output),
  )

  // 4. lint: 能自动修的那类确实被改了
  const reassigned = fixture(
    'never-reassigned.ts',
    'export function scale(): number {\n  let base = 10\n  return base * 2\n}\n',
  )
  gate(
    bins.oxlint,
    ['--fix', '-c', join(repoRoot, '.oxlintrc.json'), reassigned],
    'lint 层把 let 改成 const',
    () => {
      const fixedText = readFileSync(reassigned, 'utf8')
      return /const base = 10/.test(fixedText) && !/\blet base\b/.test(fixedText)
    },
  )

  // 4b. lint: 安全硬判据（07 §4 纯文本渲染、§6 不落盘、NFR-11 禁危险 API）真的会拦
  const dangerousTsx = fixture(
    'dangerous-inner-html.tsx',
    "export function Raw() {\n  return <div dangerouslySetInnerHTML={{ __html: '<b>x</b>' }} />\n}\n",
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), dangerousTsx],
    'lint 层拦下 dangerouslySetInnerHTML（07 §4）',
    (result) => result.status !== 0 && /no-danger/.test(result.output),
  )
  const storage = fixture(
    'browser-storage.ts',
    "export function leak(): void {\n  window.localStorage.setItem('k', 'v')\n}\n",
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), storage],
    'lint 层拦下 localStorage（07 §6）',
    (result) => result.status !== 0 && /no-restricted-properties/.test(result.output),
  )
  const dangerousCode = fixture(
    'dangerous-code.ts',
    'export function run(source: string): unknown {\n  return eval(source) ?? new Function(source)\n}\n',
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), dangerousCode],
    'lint 层拦下 eval 与 new Function（NFR-11）',
    (result) =>
      result.status !== 0 && /no-eval/.test(result.output) && /no-new-func/.test(result.output),
  )
  const htmlWrite = fixture(
    'html-write.ts',
    "export function paint(root: HTMLElement): void {\n  root.innerHTML = '<b>x</b>'\n}\n",
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), htmlWrite],
    'lint 层拦下直接写 innerHTML（07 §4）',
    (result) => result.status !== 0 && /innerHTML/.test(result.output),
  )
  // 测试与探针允许用 innerHTML 重置夹具容器（overrides 放行），但存储禁令仍生效
  const testDir = join(workDir, 'test')
  mkdirSync(testDir, { recursive: true })
  const testHtmlWrite = join(testDir, 'test-fixture-html.ts')
  writeFileSync(
    testHtmlWrite,
    "export function reset(root: HTMLElement): void {\n  root.innerHTML = ''\n}\n",
    'utf8',
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), testHtmlWrite],
    'lint 层对测试夹具放行 innerHTML（overrides）',
    (result) => result.status === 0,
  )
  const testStorage = join(testDir, 'test-fixture-storage.ts')
  writeFileSync(
    testStorage,
    "export function leak(): void {\n  window.localStorage.setItem('k', 'v')\n}\n",
    'utf8',
  )
  gate(
    bins.oxlint,
    ['-c', join(repoRoot, '.oxlintrc.json'), testStorage],
    'lint 层对测试夹具仍拦下 localStorage（overrides 不放宽存储）',
    (result) => result.status !== 0 && /no-restricted-properties/.test(result.output),
  )

  // 5+6. typecheck: 用仓库自己的 tsconfig（继承根配置、只换 include），否则验的是我临时写的编译选项
  fixture('clean-type.ts', 'export const count: number = 42\n')
  fixture('bad-type.ts', 'export const count: number = "not a number"\n')
  const cleanTsconfig = join(workDir, 'tsconfig.clean.json')
  writeFileSync(
    cleanTsconfig,
    // 夹具在仓库之外，tsc 找不到 node_modules/@types，须显式给 typeRoots
    JSON.stringify({
      extends: join(repoRoot, 'tsconfig.json'),
      include: ['clean-type.ts'],
      compilerOptions: { typeRoots: [join(repoRoot, 'node_modules', '@types')] },
    }),
    'utf8',
  )
  gate(
    bins.tsc,
    ['-p', cleanTsconfig, '--noEmit'],
    'typecheck 层放行正确类型',
    (result) => result.status === 0,
  )

  writeFileSync(
    join(workDir, 'tsconfig.bad.json'),
    JSON.stringify({
      extends: join(repoRoot, 'tsconfig.json'),
      include: ['bad-type.ts'],
      compilerOptions: { typeRoots: [join(repoRoot, 'node_modules', '@types')] },
    }),
    'utf8',
  )
  gate(
    bins.tsc,
    ['-p', join(workDir, 'tsconfig.bad.json'), '--noEmit'],
    'typecheck 层拦下类型错误',
    (result) => result.status !== 0,
  )

  // 7. 规则自检: 插件没加载时报错
  const blindConfig = join(workDir, 'blind.oxlintrc.json')
  writeFileSync(
    blindConfig,
    JSON.stringify({
      plugins: ['react'],
      rules: { 'typescript/ban-ts-comment': 'error' },
    }),
    'utf8',
  )
  gate(
    bins.rulesGate,
    ['--config', blindConfig],
    '规则自检拦下「插件没加载」',
    (result) => result.status !== 0 && /typescript/.test(result.output),
  )

  // 8. 规则自检: 真实配置通过（回归，别把正常配置判红）
  gate(bins.rulesGate, [], '规则自检放行真实配置', (result) => result.status === 0)

  // 9. 样式缩进: 2 空格放行
  const stylesGood = fixture(
    'styles-good.ts',
    'export const STYLES = `\n.a {\n  color: red;\n}\n`\n',
  )
  gate(
    bins.stylesGate,
    ['--file', stylesGood],
    '样式缩进层放行 2 空格缩进',
    (result) => result.status === 0,
  )

  // 10. 样式缩进: 4 空格被拦（模板字符串逃过 prettier 与 .editorconfig 的那类）
  const stylesBad = fixture(
    'styles-bad.ts',
    'export const STYLES = `\n.a {\n    color: red;\n}\n`\n',
  )
  gate(
    bins.stylesGate,
    ['--file', stylesBad],
    '样式缩进层拦下 4 空格缩进',
    (result) => result.status !== 0 && /color: red/.test(result.output),
  )

  // 11+12. 文案键: 与文档对得上就放行，有未登记的新键就拦下
  const docOk = fixture('docs-ok.md', '| `a.b` | 中文 | English |\n')
  const localeZhOk = fixture('zh-ok.json', '{"a.b":"中文"}')
  const localeEnOk = fixture('en-ok.json', '{"a.b":"English"}')
  // 死键检查要读取源码引用：给夹具一个只引用 a.b 的扫描根，别让本仓库真实源码代答。
  const localeSrc = join(workDir, 'locale-src')
  mkdirSync(localeSrc, { recursive: true })
  writeFileSync(join(localeSrc, 'refs.ts'), "export const label = t('a.b')\n", 'utf8')
  const localeArgs = ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docOk, '--src', localeSrc]
  gate(bins.localeGate, localeArgs, '文案键层放行已登记键', (result) => result.status === 0)

  const localeZhNew = fixture('zh-new.json', '{"a.b":"中文","a.new":"新文案"}')
  gate(
    bins.localeGate,
    ['--zh', localeZhNew, '--en', localeEnOk, '--doc', docOk, '--src', localeSrc],
    '文案键层拦下未登记的新键',
    (result) => result.status !== 0 && /a\.new/.test(result.output),
  )

  // 新：文档独有、又不在 PENDING_ALLOWLIST 的键必须拦下——退役键别借 pending 混过去
  const localeDocGhost = fixture(
    'docs-ghost.md',
    '| `a.b` | 中文 | English |\n| `a.ghost` | 幽灵 | Ghost |\n',
  )
  gate(
    bins.localeGate,
    ['--zh', localeZhOk, '--en', localeEnOk, '--doc', localeDocGhost, '--src', localeSrc],
    '文案键层拦下「文档独有且不在白名单的新键」',
    (result) => result.status !== 0 && /a\.ghost/.test(result.output),
  )

  // 值级比对：键对上但文案正文写错必须拦下——键集门禁看不见这种漂移
  const docValueMismatch = fixture(
    'docs-value-mismatch.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n| `a.b` | 中文写错 | English |\n\n## 8. 样式约束\n',
  )
  gate(
    bins.localeGate,
    ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docValueMismatch, '--src', localeSrc],
    '文案键层拦下「键对但文案正文不一致」',
    (result) => result.status !== 0 && /a\.b/.test(result.output),
  )

  const docValueOk = fixture(
    'docs-value-ok.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n| `a.b` | 中文 | English |\n\n## 8. 样式约束\n',
  )
  gate(
    bins.localeGate,
    ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docValueOk, '--src', localeSrc],
    '文案键层放行「键与文案正文都一致」',
    (result) => result.status === 0,
  )

  // 死键：词典里有、源码里没有任何引用——删了调用点却没删文案，必须拦下（#58 的教训）。
  const localeZhDead = fixture('zh-dead.json', '{"a.b":"中文","a.dead":"没人用"}')
  gate(
    bins.localeGate,
    ['--zh', localeZhDead, '--en', localeEnOk, '--doc', docOk, '--src', localeSrc],
    '文案键层拦下「词典有、源码无引用」的死键',
    (result) => result.status !== 0 && /a\.dead/.test(result.output),
  )

  // 退役名单：登记在 RETIRED_KEYS 的键豁免死键检查，但仍须在词典与 §7 表里。
  const docRetired = fixture(
    'docs-retired.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n' +
      '| `a.b` | 中文 | English |\n| `history.title` | 历史优化（{count}） | History ({count}) |\n\n## 8. 样式约束\n',
  )
  const zhRetired = fixture(
    'zh-retired.json',
    '{"a.b":"中文","history.title":"历史优化（{count}）"}',
  )
  const enRetired = fixture(
    'en-retired.json',
    '{"a.b":"English","history.title":"History ({count})"}',
  )
  gate(
    bins.localeGate,
    ['--zh', zhRetired, '--en', enRetired, '--doc', docRetired, '--src', localeSrc],
    '文案键层放行「退役名单里的无引用键」',
    (result) => result.status === 0 && /1 条为退役保留/.test(result.output),
  )
  const retiredSrc = join(workDir, 'locale-src-retired')
  mkdirSync(retiredSrc, { recursive: true })
  writeFileSync(
    join(retiredSrc, 'refs.ts'),
    "export const label = t('a.b')\nexport const old = t('history.title')\n",
    'utf8',
  )
  gate(
    bins.localeGate,
    ['--zh', zhRetired, '--en', enRetired, '--doc', docRetired, '--src', retiredSrc],
    '文案键层拦下「退役键仍被源码引用」',
    (result) =>
      result.status !== 0 &&
      /history\.title/.test(result.output) &&
      /RETIRED_KEYS/.test(result.output),
  )

  // 退役键丢了 §7 表行：退役注记里本身会写键名（反引号），按全文扫描会误判成已登记，
  // 值级比对随之静默少一行。只提示不算数，必须转红。
  const docRetiredNoRow = fixture(
    'docs-retired-norow.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n' +
      '| `a.b` | 中文 | English |\n\n> 注：`history.title` 已退役。\n\n## 8. 样式约束\n',
  )
  gate(
    bins.localeGate,
    ['--zh', zhRetired, '--en', enRetired, '--doc', docRetiredNoRow, '--src', localeSrc],
    '文案键层拦下「退役键只出现在注记里、§7 表没有行」',
    (result) => result.status !== 0 && /§7 表没有它的行/.test(result.output),
  )

  // 文档压根没有 §7 一节：退役键不判「有没有表行」——表不存在谈不上绕开登记，而且值级
  // 比对本身在这一情形下也跳过，两边口径必须一致，否则会对着不存在的表报「没登记」。
  const docNoSection7 = fixture('docs-nosec7.md', '| `a.b` | 中文 | English |\n')
  gate(
    bins.localeGate,
    ['--zh', zhRetired, '--en', enRetired, '--doc', docNoSection7, '--src', localeSrc],
    '文案键层在文档没有 §7 一节时不误拦退役键',
    (result) => !/§7 表没有它的行/.test(result.output),
  )

  // 退役键同时被登记为 stale（「可以删」）与问题（「必须补」）是互斥口径，只能报后者。
  gate(
    bins.localeGate,
    ['--zh', zhRetired, '--en', enRetired, '--doc', docRetiredNoRow, '--src', localeSrc],
    '文案键层不把「缺 §7 行」同时报成可删',
    (result) => result.status !== 0 && !/可以删/.test(result.output),
  )

  // 扫描根真的读到源码：换一个空目录当扫描根，a.b 就没人引用，必须转红——证明检查不是空转。
  const emptySrc = join(workDir, 'locale-src-empty')
  mkdirSync(emptySrc, { recursive: true })
  gate(
    bins.localeGate,
    ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docOk, '--src', emptySrc],
    '文案键层在空扫描根下把 a.b 判成死键（证明真读了源码）',
    (result) => result.status !== 0 && /a\.b/.test(result.output),
  )

  // 反方向的另一条：源码 `t('a.ghost')` 引用了词典里没有的键——运行时原样显示键名，
  // 而所有测试全绿（2026-12-08 复盘实测，只能靠人眼 grep 与界面现场抓）。
  //
  // 夹具里同时写一条词典有的 `t('a.b')`，让 `a.b` 不算死键：否则 exit 1 由死键那一条
  // 也能触发，断言就分不清是哪一层拦下的。
  const localeSrcOrphan = join(workDir, 'locale-src-orphan')
  mkdirSync(localeSrcOrphan, { recursive: true })
  writeFileSync(
    join(localeSrcOrphan, 'refs.ts'),
    "export const label = t('a.b')\nexport const ghost = translate('a.ghost')\n",
    'utf8',
  )
  gate(
    bins.localeGate,
    ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docOk, '--src', localeSrcOrphan],
    '文案键层拦下「源码引用、词典没有」的键',
    (result) =>
      result.status !== 0 && /a\.ghost/.test(result.output) && !/a\.b（zh 有/.test(result.output),
  )

  // 计划文档的「高风险实现假设」格：新增计划缺 risk-probe 块必须拦下，带块必须放行。
  // 用一个自带 git 仓库的临时根造夹具——脚本按 merge-base 找新增文件，空目录里没 git 会
  // 在「算不出 base」那一步 abort，那样只能证明它整崩，证明不了它判得对。
  const planProbeRoot = (name, doc, planPath = 'docs/dev/plans/2026-demo.md') => {
    const dir = join(workDir, name)
    const planDir = join(dir, 'docs', 'dev', 'plans')
    mkdirSync(planDir, { recursive: true })
    // 夹具自证落点、失败出声：落错地方就当场抛错，绝不像 2026-12-21 那样静默连写
    // 五组 seed/plan 到真实分支上。
    const git = (args) => gitOrThrow(dir, args, '夹具仓库')
    git(['init', '-q'])
    const top = git(['rev-parse', '--show-toplevel'])
    if (realpathSync(top) !== realpathSync(dir)) {
      throw new Error(`夹具仓库落到了 ${top}，不是 ${dir}——立即中止，禁止继续提交`)
    }
    git(['config', 'user.email', 'probe@local'])
    git(['config', 'user.name', 'probe'])
    git(['checkout', '-q', '-b', 'main'])
    writeFileSync(join(dir, 'README.md'), 'seed\n', 'utf8')
    git(['add', '-A'])
    git(['commit', '-qm', 'seed'])
    // 换到特性分支再提交计划文档：main 与 HEAD 同指一个提交时 merge-base 就是 HEAD，
    // `base...HEAD` 为空区间，门禁会静默判「0 份」。真实分支永远是这个形状。
    git(['checkout', '-q', '-b', 'feat'])
    writeFileSync(join(planDir, planPath.split('/').pop()), doc, 'utf8')
    git(['add', '-A'])
    git(['commit', '-qm', 'plan'])
    return dir
  }

  // 夹具隔离层：钩子里的 GIT_DIR 压过 cwd。用一个诱饵仓库当 GIT_DIR——隔离失效时
  // 夹具提交会落进诱饵仓库（而不是真实仓库），落点断言当场抛错，这条检查转红。
  const decoy = join(workDir, 'decoy-repo')
  mkdirSync(decoy, { recursive: true })
  // 诱饵初始化失败必须抛错：否则 decoyHead 为空串，末尾的 `=== decoyHead` 会退化成
  // `'' === ''` 恒真，这条隔离自检就假绿了。
  const decoyGit = (args) => gitOrThrow(decoy, args, '诱饵仓库')
  decoyGit(['init', '-q'])
  const decoyTop = decoyGit(['rev-parse', '--show-toplevel'])
  if (realpathSync(decoyTop) !== realpathSync(decoy)) {
    throw new Error(`诱饵仓库落到了 ${decoyTop}，不是 ${decoy}——立即中止，禁止继续提交`)
  }
  decoyGit(['config', 'user.email', 'probe@local'])
  decoyGit(['config', 'user.name', 'probe'])
  writeFileSync(join(decoy, 'README.md'), 'decoy\n', 'utf8')
  decoyGit(['add', '-A'])
  decoyGit(['commit', '-qm', 'decoy'])
  // --verify：没有提交时 `rev-parse HEAD` 会先把字面量 "HEAD" 打到 stdout 再以 128 退出，
  // 加 --verify 才是「只认存在的对象」，空仓库当场走 gitOrThrow 抛错。
  const decoyHead = decoyGit(['rev-parse', '--verify', 'HEAD'])
  const savedGitDir = process.env.GIT_DIR
  const savedGitWorkTree = process.env.GIT_WORK_TREE
  process.env.GIT_DIR = join(decoy, '.git')
  process.env.GIT_WORK_TREE = decoy
  let isolated
  try {
    isolated = planProbeRoot('plan-gitdir-leak', '# 计划\n\n<!-- risk-probe: none -->\n')
  } finally {
    if (savedGitDir === undefined) delete process.env.GIT_DIR
    else process.env.GIT_DIR = savedGitDir
    if (savedGitWorkTree === undefined) delete process.env.GIT_WORK_TREE
    else process.env.GIT_WORK_TREE = savedGitWorkTree
  }
  const isolatedTop = gitAt(isolated, ['rev-parse', '--show-toplevel']).stdout.trim()
  check(
    '夹具隔离层：带 GIT_DIR 时夹具仍落在自己的临时目录',
    realpathSync(isolatedTop) === realpathSync(isolated),
  )
  check(
    '夹具隔离层：带 GIT_DIR 时诱饵仓库 HEAD 不变',
    decoyGit(['rev-parse', '--verify', 'HEAD']) === decoyHead,
  )

  const planNoBlock = planProbeRoot('plan-no-block', '# 计划\n\n没有探针块。\n')
  gate(
    bins.planProbeGate,
    ['--root', planNoBlock],
    '计划探针层拦下缺 risk-probe 块的新计划',
    (result) => result.status !== 0 && /缺 <!-- risk-probe/.test(result.output),
  )
  const planWithNone = planProbeRoot('plan-with-none', '# 计划\n\n<!-- risk-probe: none -->\n')
  gate(
    bins.planProbeGate,
    ['--root', planWithNone],
    '计划探针层放行声明「无高风险假设」的新计划',
    (result) => result.status === 0,
  )
  const planEmptyTable = planProbeRoot(
    'plan-empty-table',
    '# 计划\n\n<!-- risk-probe: table -->\n\n| 假设 | 最小验证脚本 | 实测结果 | 计划是否改道 |\n| --- | --- | --- | --- |\n',
  )
  gate(
    bins.planProbeGate,
    ['--root', planEmptyTable],
    '计划探针层拦下 table 块但无数据行',
    (result) => result.status !== 0 && /没有数据行/.test(result.output),
  )

  // 文档计数：CONTRIBUTING/AGENTS 里的手写计数必须与 package.json、probe 实际值一致
  const countsRoot = join(workDir, 'counts-root')
  mkdirSync(join(countsRoot, 'scripts'), { recursive: true })
  writeFileSync(
    join(countsRoot, 'package.json'),
    JSON.stringify({
      scripts: {
        lint: 'node scripts/check-alpha.mjs && node scripts/check-beta.mjs',
        verify: 'a && b && c',
      },
    }),
    'utf8',
  )
  writeFileSync(
    join(countsRoot, 'scripts', 'quality-probe.mjs'),
    'function main() {\n  check("一", true)\n  check("二", true)\n  check("三", true)\n}\n',
    'utf8',
  )
  // 计数只认顶部机器可读块，正文措辞随便改都不影响——夹具直接造这个块。
  // 表里必须列出 lint 链的两个脚本，否则「表漏列」检查会拦下；第四列「对应规格条款」
  // 必须非空且锚点能在 docs/spec/NN-*.md 里找到，所以夹具里造一份最小规格文件。
  mkdirSync(join(countsRoot, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(countsRoot, 'docs', 'spec', '01-overview.md'),
    '# 概览\n\n## 1. 甲乙\n',
    'utf8',
  )
  const countsContributing = (gates, probes, steps) =>
    [
      '# 贡献指南',
      '',
      `<!-- gate-counts: gates=${gates} probes=${probes} steps=${steps} -->`,
      '',
      '| 脚本 | 管什么 | 漏了会怎样 | 对应规格条款 |',
      '| --- | --- | --- | --- |',
      '| `check-alpha.mjs` | 甲 | 甲 | 01 §1 |',
      '| `check-beta.mjs` | 乙 | 乙 | 01 §1 |',
      '',
    ].join('\n')
  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(2, 3, 3), 'utf8')

  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层放行一致的计数',
    (result) => result.status === 0,
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(5, 3, 3), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「门禁条数与 lint 链不符」',
    (result) => result.status !== 0 && /gates/.test(result.output),
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(2, 9, 3), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「探针项数与实际不符」',
    (result) => result.status !== 0 && /probes/.test(result.output),
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(2, 3, 5), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「verify 步数与 package.json 不符」',
    (result) => result.status !== 0 && /steps/.test(result.output),
  )

  // 缺块与「字段写坏」必须报不同的错，断言咬「找不到」才证明走的是缺块分支
  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), '# 贡献指南\n\n没有计数块。\n', 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「缺 gate-counts 块」',
    (result) => result.status !== 0 && /找不到 gate-counts/.test(result.output),
  )

  // 字段顺序写反：解析不该依赖书写顺序，但缺字段要报「缺字段」而不是「找不到块」
  writeFileSync(
    join(countsRoot, 'CONTRIBUTING.md'),
    countsContributing(2, 3, 3).replace(
      '<!-- gate-counts: gates=2 probes=3 steps=3 -->',
      '<!-- gate-counts: probes=3 gates=2 steps=3 -->',
    ),
    'utf8',
  )
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层不因字段顺序写反而误报缺块',
    (result) => result.status === 0,
  )

  // 门禁脚本表漏列某个脚本：行数对上但条目错位，必须拦下
  const tableGap = [
    '# 贡献指南',
    '',
    '<!-- gate-counts: gates=2 probes=3 steps=3 -->',
    '',
    '| 脚本 | 管什么 | 漏了会怎样 | 对应规格条款 |',
    '| --- | --- | --- | --- |',
    '| `check-alpha.mjs` | 甲 | 甲 | 01 §1 |',
    '',
  ]
  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), tableGap.join('\n'), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「门禁脚本表漏列脚本」',
    (result) => result.status !== 0 && /check-beta\.mjs/.test(result.output),
  )

  // 「对应规格条款」列：留空、指向不存在的规格文件、指向不存在的章节，三者都要拦下
  const clauseRow = (clause) =>
    [
      '# 贡献指南',
      '',
      '<!-- gate-counts: gates=2 probes=3 steps=3 -->',
      '',
      '| 脚本 | 管什么 | 漏了会怎样 | 对应规格条款 |',
      '| --- | --- | --- | --- |',
      `| \`check-alpha.mjs\` | 甲 | 甲 | ${clause} |`,
      '| `check-beta.mjs` | 乙 | 乙 | 01 §1 |',
      '',
    ].join('\n')

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), clauseRow(''), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「对应规格条款列留空」',
    (result) => result.status !== 0 && /留空/.test(result.output),
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), clauseRow('99 §1'), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「条款指向不存在的规格文件」',
    (result) => result.status !== 0 && /99-/.test(result.output),
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), clauseRow('01 §99'), 'utf8')
  gate(
    bins.docsCountsGate,
    ['--root', countsRoot],
    '文档计数层拦下「条款指向不存在的章节」',
    (result) => result.status !== 0 && /§99/.test(result.output),
  )

  // 13–18. 宿主包一致性：optional peer、漏 external、值再导出、仅类型再导出，各造一次
  const hostDepsFixture = (
    name,
    { peerOptional = false, peer = true, externals = true, entry } = {},
  ) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        peerDependencies: peer ? { '@deepseek-ai/dsh-tools': '>=0.2.2-rc.5' } : {},
        ...(peer && peerOptional
          ? { peerDependenciesMeta: { '@deepseek-ai/dsh-tools': { optional: true } } }
          : {}),
        devDependencies: { '@deepseek-ai/dsh-tools': '0.2.2-rc.5' },
      }),
      'utf8',
    )
    writeFileSync(
      join(dir, 'scripts', 'build.mjs'),
      `const SERVER_EXTERNALS = [${externals ? "'@deepseek-ai/dsh-tools'" : ''}]\nexport { SERVER_EXTERNALS }\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'src', 'entry.ts'),
      entry ??
        "import { defineTool } from '@deepseek-ai/dsh-tools'\nexport const tool = defineTool\n",
      'utf8',
    )
    return dir
  }

  const missingExternal = hostDepsFixture('host-deps-missing-external', { externals: false })
  gate(
    bins.hostDepsGate,
    ['--root', missingExternal],
    '宿主包一致性拦下「漏进 SERVER_EXTERNALS」',
    (result) => result.status !== 0 && /SERVER_EXTERNALS/.test(result.output),
  )

  const optionalPeer = hostDepsFixture('host-deps-optional-peer', { peerOptional: true })
  gate(
    bins.hostDepsGate,
    ['--root', optionalPeer],
    '宿主包一致性拦下「值导入却标 optional peer」',
    (result) => result.status !== 0 && /optional/.test(result.output),
  )

  const consistent = hostDepsFixture('host-deps-ok')
  gate(
    bins.hostDepsGate,
    ['--root', consistent],
    '宿主包一致性放行一致声明',
    (result) => result.status === 0,
  )

  gate(bins.hostDepsGate, [], '宿主包一致性放行真实仓库', (result) => result.status === 0)

  // 17–18. 再导出也算值依赖：漏 external 时值再导出被拦，`export type … from` 放行
  const reexport = hostDepsFixture('host-deps-reexport', {
    externals: false,
    entry: "export { defineTool } from '@deepseek-ai/dsh-tools'\n",
  })
  gate(
    bins.hostDepsGate,
    ['--root', reexport],
    '宿主包一致性拦下「值再导出漏进 SERVER_EXTERNALS」',
    (result) => result.status !== 0 && /SERVER_EXTERNALS/.test(result.output),
  )

  const reexportType = hostDepsFixture('host-deps-reexport-type', {
    externals: false,
    entry: "export type { ToolDefinition } from '@deepseek-ai/dsh-tools'\n",
  })
  gate(
    bins.hostDepsGate,
    ['--root', reexportType],
    '宿主包一致性放行「仅类型再导出」',
    (result) => result.status === 0,
  )

  // 19–20. 规格路径漂移：规格点名的源码路径必须真实存在
  const specPathsFixture = (name, { broken }) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(join(dir, 'docs', 'spec'), { recursive: true })
    writeFileSync(join(dir, 'src', 'real.ts'), 'export const real = 1\n', 'utf8')
    const table = broken
      ? '| T-01 | 任务 | — | `src/ghost.ts` | 1 |\n'
      : '| T-01 | 任务 | — | `src/real.ts` | 1 |\n'
    writeFileSync(join(dir, 'docs', 'spec', 'fixture.md'), `# 计划\n\n${table}`, 'utf8')
    return dir
  }

  const drifted = specPathsFixture('spec-paths-drifted', { broken: true })
  gate(
    bins.specPathsGate,
    ['--root', drifted],
    '规格路径检查拦下「点名的文件不存在」',
    (result) => result.status !== 0 && /src\/ghost\.ts/.test(result.output),
  )

  gate(bins.specPathsGate, [], '规格路径检查放行真实仓库', (result) => result.status === 0)

  // 规格配置项漂移：03 §1 / FR-24 / 06 §11 与 CONFIG_KEYS 不一致必须拦下
  const specConfigFixture = (name, { drift }) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'src', 'shared'), { recursive: true })
    mkdirSync(join(dir, 'docs', 'spec'), { recursive: true })
    writeFileSync(
      join(dir, 'src', 'shared', 'config.ts'),
      "export const CONFIG_KEYS = ['alpha', 'beta'] as const\n",
      'utf8',
    )
    const tableRows = drift ? '| `alpha` |\n| `ghost` |\n' : '| `alpha` |\n| `beta` |\n'
    writeFileSync(
      join(dir, 'docs', 'spec', '03-data-model.md'),
      `# 03\n\n## 1. 配置项（Config）\n\n| 键 |\n| - |\n${tableRows}\n## 2. 其它\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'docs', 'spec', '01-requirements.md'),
      '| FR-24 | 设置页展示两项：`alpha`、`beta` | P1 |\n',
      'utf8',
    )
    const uiRows = drift ? '| 1 | `alpha` |\n' : '| 1 | `alpha` |\n| 2 | `beta` |\n'
    writeFileSync(
      join(dir, 'docs', 'spec', '06-ui.md'),
      `# 06\n\n## 11. 设置页\n\n| 顺序 | 键 |\n| - | - |\n${uiRows}\n## 12. 其它\n`,
      'utf8',
    )
    return dir
  }

  const specConfigDrift = specConfigFixture('spec-config-drift', { drift: true })
  gate(
    bins.specConfigGate,
    ['--root', specConfigDrift],
    '规格配置项检查拦下「与 CONFIG_KEYS 不一致」',
    (result) => result.status !== 0 && /ghost/.test(result.output),
  )

  gate(bins.specConfigGate, [], '规格配置项检查放行真实仓库', (result) => result.status === 0)

  // 规格版本矩阵漂移：Node 与 peerDependencies 必须和 package.json 一致
  const specHostDepsFixture = (name, { drift }) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'docs', 'spec'), { recursive: true })
    const nodeRange = '^24.22.3 || >=26.13.1'
    const peers = {
      '@deepseek-ai/dsh': '>=0.3.0-rc.1 <0.4.0-0',
      '@deepseek-ai/dsh-tools': '>=0.3.0-rc.1 <0.4.0-0',
      '@deepseek-ai/dsh-error': '>=0.3.0-rc.1 <0.4.0-0',
      '@deepseek-ai/cordis': '>=4.1.0 <5',
      '@deepseek-ai/schemastery': '>=3.19.0 <4',
    }
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ engines: { node: nodeRange }, peerDependencies: peers }),
      'utf8',
    )
    const peerText = Object.entries(peers)
      .map(([peer, range]) => `\`${peer}@${range}\``)
      .join('、')
    const nodeText = `\`${nodeRange.replaceAll('|', '\\|')}\``
    const overviewNode = drift ? '`>=24.9.0`' : nodeText
    const nfrPeers = drift
      ? peerText.replace('、`@deepseek-ai/dsh-tools@>=0.3.0-rc.1 <0.4.0-0`', '')
      : peerText
    writeFileSync(
      join(dir, 'docs', 'spec', '00-overview.md'),
      `# 00\n\n## 2. 运行环境\n\n| 项 | 要求 |\n| - | - |\n| 宿主 | ${peerText} |\n| Node | ${overviewNode} |\n\n## 3. 其它\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'docs', 'spec', '01-requirements.md'),
      `# 01\n\n| NFR-07 | 版本兼容 | \`engines.node\` 为 ${nodeText}；\`peerDependencies\` 声明 ${nfrPeers} |\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'docs', 'spec', '08-acceptance.md'),
      `# 08\n\n| AC-37 | \`engines.node\` 为 ${nodeText}，\`peerDependencies\` 正确声明 ${peerText} | NFR-07 |\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'docs', 'spec', '04-api.md'),
      `# 04\n\n## 9.1 manifest\n\n\`\`\`json\n${JSON.stringify(
        {
          engines: { node: nodeRange },
          peerDependencies: peers,
        },
        null,
        2,
      )}\n\`\`\`\n`,
      'utf8',
    )
    return dir
  }

  const specHostDepsDrift = specHostDepsFixture('spec-host-deps-drift', { drift: true })
  gate(
    bins.specHostDepsGate,
    ['--root', specHostDepsDrift],
    '规格版本矩阵检查拦下「Node / peer 与 package.json 不一致」',
    (result) =>
      result.status !== 0 && /dsh-tools/.test(result.output) && /Node/.test(result.output),
  )

  gate(bins.specHostDepsGate, [], '规格版本矩阵检查放行真实仓库', (result) => result.status === 0)

  // peer 依赖解析结果：bad / missing / conflicts 任一非空都必须拦下
  const peersDrift = join(workDir, 'peers-drift.json')
  writeFileSync(
    peersDrift,
    JSON.stringify({
      '.': {
        bad: { '@deepseek-ai/dsh': { wanted: '>=0.3.0-rc.1 <0.4.0-0', found: '0.2.2-rc.5' } },
        missing: { '@deepseek-ai/dsh-tools': { wanted: '>=0.3.0-rc.1 <0.4.0-0' } },
        conflicts: [{ peer: '@deepseek-ai/cordis', wanted: '>=4.1.0 <5' }],
        intersections: {},
      },
    }),
    'utf8',
  )
  gate(
    bins.peersGate,
    ['--input', peersDrift],
    'peer 依赖检查拦下 bad / missing / conflicts',
    (result) =>
      result.status !== 0 &&
      /dsh-tools/.test(result.output) &&
      /版本不符/.test(result.output) &&
      /冲突/.test(result.output),
  )

  gate(bins.peersGate, [], 'peer 依赖检查放行真实仓库', (result) => result.status === 0)

  // 21–22. at-rule 块内跳过，块外继续检查：一行 @media 不能关掉整份文件的缩进检查
  const stylesMedia = fixture(
    'styles-at-rule.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n    .a {\n        color: red;\n    }\n}\n.b {\n  color: blue;\n}\n`\n',
  )
  gate(
    bins.stylesGate,
    ['--file', stylesMedia],
    '样式缩进层跳过 at-rule 块内的 4 空格',
    (result) => result.status === 0,
  )

  const stylesMediaTail = fixture(
    'styles-at-rule-tail.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n  .a {\n    color: red;\n  }\n}\n.b {\n    color: blue;\n}\n`\n',
  )
  gate(
    bins.stylesGate,
    ['--file', stylesMediaTail],
    '样式缩进层在 at-rule 之后仍拦下块外 4 空格',
    (result) => result.status !== 0 && /color: blue/.test(result.output),
  )

  const stylesMediaString = fixture(
    'styles-at-rule-string.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n  .a { content: "{"; }\n}\n.b {\n    color: blue;\n}\n`\n',
  )
  gate(
    bins.stylesGate,
    ['--file', stylesMediaString],
    '样式缩进层不被字符串里的花括号带偏 at-rule 深度',
    (result) => result.status !== 0 && /color: blue/.test(result.output),
  )

  // 06 §8 样式规格层：模板字符串同样躲过 prettier 与 oxlint，这一层是样式硬约束的唯一机器守卫
  const specStylesGood = fixture(
    'styles-spec-good.ts',
    'export const STYLES = `\n.a {\n  color: var(--dsw-alias-label-primary);\n  transition: color 120ms ease, background-color 150ms ease;\n}\n.b {\n  transition: opacity 120ms cubic-bezier(0.4, 0, 0.2, 1);\n}\n.c {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .c {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesGood],
    '样式规格层放行 token 颜色与白名单动画',
    (result) => result.status === 0,
  )

  // 实测踩过的坑：折叠箭头的 transform 过渡一路绿到 Spec 轴评审才被判为规格外
  const specStylesTransform = fixture(
    'styles-spec-transform.ts',
    'export const STYLES = `\n.a {\n  transition: transform 120ms ease;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesTransform],
    '样式规格层拦下白名单外的 transform 过渡',
    (result) => result.status !== 0 && /transform/.test(result.output),
  )

  const specStylesHex = fixture(
    'styles-spec-hex.ts',
    'export const STYLES = `\n.a {\n  color: #888;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesHex],
    '样式规格层拦下硬编码十六进制色值',
    (result) => result.status !== 0 && /#888/.test(result.output),
  )

  const specStylesSlow = fixture(
    'styles-spec-slow.ts',
    'export const STYLES = `\n.a {\n  animation: fade 200ms ease;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesSlow],
    '样式规格层拦下超过 150ms 的动画',
    (result) => result.status !== 0 && /200ms/.test(result.output),
  )

  const specStylesKeyframes = fixture(
    'styles-spec-keyframes.ts',
    'export const STYLES = `\n.a {\n  animation: spin 100ms linear;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesKeyframes],
    '样式规格层拦下 fade 之外的关键帧',
    (result) => result.status !== 0 && /spin/.test(result.output),
  )

  // 实测踩过的坑：height 过渡的 reduce 兜底只写在规格里，门禁不查——整块删掉曾一路全绿
  const specStylesNoReduce = fixture(
    'styles-spec-no-reduce.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesNoReduce],
    '样式规格层拦下没有 reduce 兜底的 height 过渡',
    (result) => result.status !== 0 && /prefers-reduced-motion/.test(result.output),
  )

  // 只查「reduce 块里有没有归零」会放过「归零了别的选择器」：必须同选择器
  const specStylesWrongSelector = fixture(
    'styles-spec-wrong-selector.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .b {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesWrongSelector],
    '样式规格层要求 reduce 归零落在同一选择器上',
    (result) => result.status !== 0 && /\.a/.test(result.output),
  )

  const specStylesReduceOk = fixture(
    'styles-spec-reduce-ok.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n}\n.b {\n  transition: color 120ms ease;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesReduceOk],
    '样式规格层放行同选择器归零的 height 过渡',
    (result) => result.status === 0,
  )

  // 归零必须落在 height 上：「归零了别的属性却留着 height」是最容易写坏的兜底
  const specStylesWrongProperty = fixture(
    'styles-spec-wrong-property.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition: opacity 0s;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesWrongProperty],
    '样式规格层拦下「reduce 里归零了别的属性」',
    (result) => result.status !== 0 && /prefers-reduced-motion/.test(result.output),
  )

  // 长写与简写是同一件事：只认简写等于给 transition-property 开后门
  const specStylesLonghand = fixture(
    'styles-spec-longhand.ts',
    'export const STYLES = `\n.a {\n  transition-property: height;\n  transition-duration: 120ms;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesLonghand],
    '样式规格层拦下没有 reduce 兜底的长写 height 过渡',
    (result) => result.status !== 0 && /prefers-reduced-motion/.test(result.output),
  )

  const specStylesLonghandOk = fixture(
    'styles-spec-longhand-ok.ts',
    'export const STYLES = `\n.a {\n  transition-property: height;\n  transition-duration: 120ms;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesLonghandOk],
    '样式规格层放行长写 height 过渡的同选择器归零',
    (result) => result.status === 0,
  )

  // 逗号选择器是两条规则：分写兜底不该被判成没兜底（误红比漏判更伤门禁可信度）
  const specStylesSelectorList = fixture(
    'styles-spec-selector-list.ts',
    'export const STYLES = `\n.a, .b {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n  .b {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesSelectorList],
    '样式规格层按逗号拆分选择器后判兜底',
    (result) => result.status === 0,
  )

  // `transition: none` 是关掉过渡，不是「动了一个叫 none 的属性」
  const specStylesNone = fixture(
    'styles-spec-none.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition: none;\n  }\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesNone],
    '样式规格层放行 reduce 内的 transition: none',
    (result) => result.status === 0,
  )

  // 一条规则里的时长属于各自的属性：`opacity 200ms, height 0ms` 里 height 仍是 0，
  // 不能因为整条规则有个非零时长就把 height 算成在动（否则合法写法被误红）。
  const specStylesItemDuration = fixture(
    'styles-spec-item-duration.ts',
    'export const STYLES = `\n.a {\n  transition: opacity 120ms ease, height 0ms;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesItemDuration],
    '样式规格层按属性配对时长，height 0ms 不因同规则 opacity 200ms 被算在动',
    (result) => result.status === 0,
  )

  // 同一配对也要能咬住：height 自己带 120ms 时仍必须报缺兜底
  const specStylesItemDurationSlow = fixture(
    'styles-spec-item-duration-slow.ts',
    'export const STYLES = `\n.a {\n  transition: opacity 120ms ease, height 120ms ease;\n}\n`\n',
  )
  gate(
    bins.specStylesGate,
    ['--file', specStylesItemDurationSlow],
    '样式规格层仍拦下 height 自身带非零时长又缺 reduce 兜底',
    (result) => result.status !== 0,
  )

  // 23. 规则自检：有生效规则却漏写 plugins，插件集不可判定，必须报错
  const noPlugins = join(workDir, 'no-plugins.oxlintrc.json')
  writeFileSync(noPlugins, JSON.stringify({ rules: { 'eslint/eqeqeq': 'error' } }), 'utf8')
  gate(
    bins.rulesGate,
    ['--config', noPlugins],
    '规则自检拦下「有生效规则却缺 plugins」',
    (result) => result.status !== 0 && /plugins/.test(result.output),
  )

  // 24–25. 宿主包子路径导入：按裸包名比对，声明齐全不误判，缺 peer 仍要报错
  const subpathOk = hostDepsFixture('host-deps-subpath-ok', {
    entry: "import { tool } from '@deepseek-ai/dsh-tools/sub'\nexport const value = tool\n",
  })
  gate(
    bins.hostDepsGate,
    ['--root', subpathOk],
    '宿主包一致性放行声明齐全的子路径导入',
    (result) => result.status === 0,
  )

  const subpathMissing = hostDepsFixture('host-deps-subpath-missing', {
    peer: false,
    entry: "import { tool } from '@deepseek-ai/dsh-tools/sub'\nexport const value = tool\n",
  })
  gate(
    bins.hostDepsGate,
    ['--root', subpathMissing],
    '宿主包一致性拦下「子路径导入但缺 peer」',
    (result) =>
      result.status !== 0 && /@deepseek-ai\/dsh-tools.*peerDependencies/.test(result.output),
  )

  // 26–27. 规格路径：#L 行号后缀可剥，免检标记只放过紧邻的那一个 code span
  const lineRefDir = join(workDir, 'spec-paths-line-ref')
  mkdirSync(join(lineRefDir, 'src'), { recursive: true })
  mkdirSync(join(lineRefDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(join(lineRefDir, 'src', 'real.ts'), 'export const real = 1\n', 'utf8')
  writeFileSync(
    join(lineRefDir, 'docs', 'spec', 'fixture.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/real.ts#L42-L58` | 1 |\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', lineRefDir],
    '规格路径检查剥掉 #L 行号后缀',
    (result) => result.status === 0,
  )

  const markerDir = join(workDir, 'spec-paths-marker')
  mkdirSync(join(markerDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(markerDir, 'docs', 'spec', 'fixture.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/ghost.ts`（未创建）；`src/ghost2.ts` | 1 |\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', markerDir],
    '规格路径检查只对紧邻（未创建）的路径免检',
    (result) => result.status !== 0 && /src\/ghost2\.ts/.test(result.output),
  )

  // 29. 规格路径：带「（未创建）」标记但文件已存在，属于过期标记，必须拦下
  const staleMarkerDir = join(workDir, 'spec-paths-stale-marker')
  mkdirSync(join(staleMarkerDir, 'src'), { recursive: true })
  mkdirSync(join(staleMarkerDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(join(staleMarkerDir, 'src', 'real.ts'), 'export const real = 1\n', 'utf8')
  writeFileSync(
    join(staleMarkerDir, 'docs', 'spec', 'fixture.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/real.ts`（未创建） | 1 |\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', staleMarkerDir],
    '规格路径检查拦下「（未创建）标记但文件已存在」',
    (result) => result.status !== 0 && /src\/real\.ts/.test(result.output),
  )

  // 30. 规格路径：带「（未创建）」标记且文件确实不存在，应放行（免检分支的正向夹具）
  const plannedOkDir = join(workDir, 'spec-paths-planned-missing')
  mkdirSync(join(plannedOkDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(plannedOkDir, 'docs', 'spec', 'fixture.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/ghost.ts`（未创建） | 1 |\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', plannedOkDir],
    '规格路径检查放行「（未创建）且确实不存在」',
    (result) => result.status === 0,
  )

  const cmdPathDir = join(workDir, 'spec-cmd-path')
  mkdirSync(join(cmdPathDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(cmdPathDir, 'docs', 'spec', '08-acceptance.md'),
    '运行 `pnpm run test:one test/missing.test.ts` 验证。\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', cmdPathDir],
    '规格路径检查拦下「命令字符串内路径不存在」',
    (result) => result.status !== 0 && /test\/missing\.test\.ts/.test(result.output),
  )

  const agentsPathDir = join(workDir, 'spec-agents-path')
  mkdirSync(join(agentsPathDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(join(agentsPathDir, 'AGENTS.md'), '入口见 `src/missing-from-agents.ts`。\n', 'utf8')
  gate(
    bins.specPathsGate,
    ['--root', agentsPathDir],
    '规格路径检查拦下「AGENTS.md 点名的文件不存在」',
    (result) => result.status !== 0 && /src\/missing-from-agents\.ts/.test(result.output),
  )

  const agentsSectionDir = join(workDir, 'spec-agents-section')
  mkdirSync(join(agentsSectionDir, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(agentsSectionDir, 'docs', 'agents'), { recursive: true })
  writeFileSync(
    join(agentsSectionDir, 'docs', 'spec', '06-ui.md'),
    '# UI\n\n## 3. 状态与按钮矩阵\n',
    'utf8',
  )
  writeFileSync(
    join(agentsSectionDir, 'docs', 'agents', 'sample.md'),
    '参见 `06-ui.md` §99。\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', agentsSectionDir],
    '规格路径检查拦下「代理文档指向不存在的规格章节」',
    (result) =>
      result.status !== 0 && /docs\/spec\/06-ui\.md.*§99.*未找到对应章节标题/.test(result.output),
  )

  const agentsDocPathDir = join(workDir, 'spec-agents-doc-path')
  mkdirSync(join(agentsDocPathDir, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(agentsDocPathDir, 'docs', 'agents'), { recursive: true })
  writeFileSync(
    join(agentsDocPathDir, 'docs', 'agents', 'sample.md'),
    '入口见 `src/missing-from-agent-doc.ts`。\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', agentsDocPathDir],
    '规格路径检查拦下「docs/agents 点名的文件不存在」',
    (result) => result.status !== 0 && /src\/missing-from-agent-doc\.ts/.test(result.output),
  )

  const agentsSectionOkDir = join(workDir, 'spec-agents-section-ok')
  mkdirSync(join(agentsSectionOkDir, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(agentsSectionOkDir, 'docs', 'agents'), { recursive: true })
  writeFileSync(
    join(agentsSectionOkDir, 'docs', 'spec', '06-ui.md'),
    '# UI\n\n## 3. 状态与按钮矩阵\n\n### 4.2 本次优化区\n',
    'utf8',
  )
  writeFileSync(
    join(agentsSectionOkDir, 'docs', 'agents', 'sample.md'),
    '参见 `06-ui.md` §3、`docs/spec/06-ui.md` §4.2 与 `CONTRIBUTING.md` §1。\n',
    'utf8',
  )
  gate(
    bins.specPathsGate,
    ['--root', agentsSectionOkDir],
    '规格路径检查放行合法规格章节与非规格裸文件名',
    (result) => result.status === 0,
  )

  // 31–32. 规格状态模型：CardState 多出一个代码没有的字段要拦下，真实仓库放行
  const cardStateDrift = join(workDir, 'spec-card-state-drift')
  mkdirSync(join(cardStateDrift, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(cardStateDrift, 'src', 'shared'), { recursive: true })
  const realSpec = readFileSync(join(repoRoot, 'docs', 'spec', '03-data-model.md'), 'utf8')
  writeFileSync(
    join(cardStateDrift, 'docs', 'spec', '03-data-model.md'),
    realSpec.replace('  stopped?: boolean;', '  stopped?: boolean;\n  ghost?: string;'),
    'utf8',
  )
  writeFileSync(
    join(cardStateDrift, 'src', 'shared', 'card.ts'),
    readFileSync(join(repoRoot, 'src', 'shared', 'card.ts'), 'utf8'),
    'utf8',
  )
  gate(
    bins.specCardStateGate,
    ['--root', cardStateDrift],
    '规格状态模型拦下「规格字段与 card.ts 不一致」',
    (result) => result.status !== 0 && /ghost/.test(result.output),
  )

  gate(bins.specCardStateGate, [], '规格状态模型放行真实仓库', (result) => result.status === 0)

  // 33–34. 规格错误码数量：表行数与 ERROR_CODES 不一致要拦下，真实仓库放行
  const errDrift = join(workDir, 'spec-errors-drift')
  mkdirSync(join(errDrift, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(errDrift, 'src', 'shared'), { recursive: true })
  writeFileSync(
    join(errDrift, 'src', 'shared', 'errors.ts'),
    "export const ERROR_CODES = ['E_A', 'E_B'] as const\n",
    'utf8',
  )
  writeFileSync(
    join(errDrift, 'docs', 'spec', '03-data-model.md'),
    '# 03\n\n## 5. 错误码\n\n| 码 | HTTP |\n| - | - |\n| `E_A` | 400 |\n\n## 6. 其它\n',
    'utf8',
  )
  gate(
    bins.specErrorsGate,
    ['--root', errDrift],
    '规格错误码检查拦下「表行数与 ERROR_CODES 不一致」',
    (result) => result.status !== 0 && /ERROR_CODES/.test(result.output),
  )

  const errNameDrift = join(workDir, 'spec-errors-name-drift')
  mkdirSync(join(errNameDrift, 'docs', 'spec'), { recursive: true })
  mkdirSync(join(errNameDrift, 'src', 'shared'), { recursive: true })
  writeFileSync(
    join(errNameDrift, 'src', 'shared', 'errors.ts'),
    "export const ERROR_CODES = ['E_A', 'E_B'] as const\n",
    'utf8',
  )
  writeFileSync(
    join(errNameDrift, 'docs', 'spec', '03-data-model.md'),
    '# 03\n\n## 5. 错误码\n\n| 码 | HTTP |\n| - | - |\n| `E_A` | 400 |\n| `E_WRONG` | 500 |\n\n## 6. 其它\n',
    'utf8',
  )
  gate(
    bins.specErrorsGate,
    ['--root', errNameDrift],
    '规格错误码检查拦下「行数相同但码名集合与 ERROR_CODES 不一致」',
    (result) => result.status !== 0 && /E_B/.test(result.output) && /E_WRONG/.test(result.output),
  )

  gate(bins.specErrorsGate, [], '规格错误码检查放行真实仓库', (result) => result.status === 0)

  // 规格表格断裂：删行时留下空行，表会被劈成「表头 + 分隔行」与「续行表头 + 数据行」两张。
  // #79 实测这类断表 12 道门禁全绿、人工评审才看出来，故单独造夹具。
  const writeSpecTable = (name, lines) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'docs', 'spec'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'spec', 'x.md'), `${lines.join('\n')}\n`, 'utf8')
    return run(bins.specTablesGate, ['--root', dir])
  }
  const tableOkRun = writeSpecTable('normal-ok', [
    '## 一',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '## 二',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    '| b | 2 |',
  ])
  check('规格表格检查放行「小节标题分隔的同形表」', accepts(tableOkRun))

  const tableSplit = writeSpecTable('split-same-header', [
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    '| b | 2 |',
  ])
  check('规格表格检查拦下「被空行截断且表头同形」', rejects(/check-spec-tables/, tableSplit))

  const tableTail = writeSpecTable('dataless-tail-header', [
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
  ])
  check('规格表格检查拦下「空行后只剩表头与分隔行」', rejects(/只隔空行就接了/, tableTail))
  const tableShape = writeSpecTable('button-shape', [
    '| `DONE` | body | 切换 | 「优化」（次按钮）；「继续优化」为主按钮 | 可用 |',
    '| 底部运行栏 | 底部按钮区右主按钮「优化」，高 56 px |',
  ])
  check('规格表格检查拦下「同按钮主次矛盾」', rejects(/同一按钮标为次按钮矛盾/, tableShape))

  // 空行之后只隔一个表意味着「换了语境」，不报；中间夹正文也一样。
  const tableProse = writeSpecTable('prose-between', [
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '上表是甲，下表是乙。',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    '| b | 2 |',
  ])
  check('规格表格检查放行「两表之间夹正文」', accepts(tableProse))

  const tableCols = writeSpecTable('mismatched-columns', [
    '| 阶段 | 触发 | 动作 | 结果 |',
    '| --- | --- | --- | --- |',
    '| STOPPING | 收到迟到的 done | 忽略该帧 |',
  ])
  check('规格表格检查拦下「数据行列数与表头不一致」', rejects(/列不一致/, tableCols))

  // 02 §8 的状态迁移表与 card.ts 的 CardPhase：加了相位只改代码不改规格，或规格写了不存在的相位。
  const writeCardState = (name, phases, rows) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'docs', 'spec'), { recursive: true })
    mkdirSync(join(dir, 'src', 'shared'), { recursive: true })
    writeFileSync(
      join(dir, 'src', 'shared', 'card.ts'),
      `export type CardPhase =\n  | ${phases.map((phase) => `'${phase}'`).join('\n  | ')}\n`,
      'utf8',
    )
    writeFileSync(
      join(dir, 'docs', 'spec', '02-flows.md'),
      `## 8. 状态迁移表\n\n| # | 起始 | 事件 | 终止 | 副作用 |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n`,
      'utf8',
    )
    return run(bins.specCardTransitionsGate, ['--root', dir])
  }
  const cardRows = [
    '| TM-01 | — | 打开 | `READY` | — |',
    '| TM-02 | `READY` | 点开始 | `RUNNING` | — |',
    '| TM-03 | `RUNNING` | 关闭 | `CLOSED` | — |',
    '',
  ]
  const cardOkRun = writeCardState('card-state-ok', ['ready', 'running', 'closed'], cardRows)
  check('状态迁移表检查放行「相位齐全」', accepts(cardOkRun))

  const cardMissingRun = writeCardState(
    'card-state-missing',
    ['ready', 'running', 'closed', 'paused'],
    cardRows,
  )
  check('状态迁移表检查拦下「代码有相位、规格表没写」', rejects(/paused/, cardMissingRun))

  const cardGhostRun = writeCardState(
    'card-state-ghost',
    ['ready', 'running', 'closed'],
    [
      ...cardRows.slice(0, 2),
      '| TM-03 | `RUNNING` | 关闭 | `CLOSED` | — |',
      '| TM-04 | `CLOSED` | 恢复 | `DORMANT` | — |',
      '',
    ],
  )
  check('状态迁移表检查拦下「规格表写了代码没有的相位」', rejects(/dormant/, cardGhostRun))

  // jsdom 预加载：命令缺 --import、jsdom 缺失或排在 react 之后，都必须拦下。
  // 断言的证据是「点名了哪个文件」，不咬中文措辞——措辞会改，文件不会。
  const jsdomRoot = join(workDir, 'jsdom-root')
  mkdirSync(join(jsdomRoot, 'test'), { recursive: true })
  const jsdomScripts = (preload) => ({
    scripts: {
      test: 'pnpm run test:dot',
      'test:one': `node --import tsx ${preload}--test --test-timeout=30000`,
      'test:list': `node --import tsx ${preload}--test --test-timeout=30000 test/*.test.ts`,
      'test:dot': `node --import tsx ${preload}--test --test-reporter=dot --test-timeout=30000 test/*.test.ts`,
    },
  })
  const withPreload = '--import ./test/jsdom.ts '
  const writeJsdomCase = (content, preload = withPreload) => {
    writeFileSync(join(jsdomRoot, 'package.json'), JSON.stringify(jsdomScripts(preload)), 'utf8')
    writeFileSync(join(jsdomRoot, 'test', 'x.test.ts'), content, 'utf8')
    return run(bins.jsdomPreloadGate, ['--root', jsdomRoot])
  }
  const caseBody = (jsdom, react) => [...jsdom, ...react, '', "test('x', () => {})", ''].join('\n')
  const JSDOM = "import { dom } from './jsdom.ts'"
  const REACT = "import { createRoot } from 'react-dom/client'"

  const jsdomOkRun = writeJsdomCase(caseBody([JSDOM], [REACT]))
  check('jsdom 顺序检查放行「预加载齐全且 jsdom 在前」', accepts(jsdomOkRun))

  const jsdomNoPreloadRun = writeJsdomCase(caseBody([JSDOM], [REACT]), '')
  check('jsdom 顺序检查拦下「测试命令缺 --import」', includes('test:one', jsdomNoPreloadRun))

  const jsdomOrderRun = writeJsdomCase(caseBody([REACT], [JSDOM]))
  check('jsdom 顺序检查拦下「jsdom 排在 react-dom 之后」', includes('x.test.ts', jsdomOrderRun))

  // 多行 import：prettier 的 printWidth 100 会把长 import 折行，折了也必须认得出
  const jsdomMultilineRun = writeJsdomCase(
    [
      'import {',
      '  createRoot,',
      "} from 'react-dom/client'",
      JSDOM,
      '',
      "test('x', () => {})",
      '',
    ].join('\n'),
  )
  check(
    'jsdom 顺序检查拦下「多行 import 里的 react-dom」',
    includes('x.test.ts', jsdomMultilineRun),
  )

  // 再导出同样会触发被导出模块求值
  const jsdomReexportRun = writeJsdomCase(
    caseBody(["export { createRoot } from 'react-dom/client'"], [JSDOM]),
  )
  check('jsdom 顺序检查拦下「export … from react-dom」', includes('x.test.ts', jsdomReexportRun))

  // 完全没 import jsdom：这是「顺序倒置」之外的另一条分支
  const jsdomMissingRun = writeJsdomCase(caseBody([], [REACT]))
  check(
    'jsdom 顺序检查拦下「import 了 react 却没 import jsdom」',
    includes('x.test.ts', jsdomMissingRun),
  )

  // 类型导入在运行时被擦除，不该算 React 侧
  const jsdomTypeOnlyRun = writeJsdomCase(
    caseBody(["import type { ReactNode } from 'react'", JSDOM], [REACT]),
  )
  check('jsdom 顺序检查不误报「import type 在 jsdom 之前」', accepts(jsdomTypeOnlyRun))

  // 块注释里的代码碎屑：tsc/oxlint/prettier 都不进注释，这层是它唯一的机器守卫。
  // 断言咬「点名了哪个文件」，不咬中文措辞。
  const commentedRoot = join(workDir, 'commented-root')
  for (const scope of ['src', 'test', 'scripts']) {
    mkdirSync(join(commentedRoot, scope), { recursive: true })
  }
  const commentedCase = (name) => {
    writeFileSync(join(commentedRoot, 'src', 'x.ts'), name, 'utf8')
    return run(bins.commentedCodeGate, ['--root', commentedRoot])
  }

  const commentedBadRun = commentedCase(
    "/**\n * 旧实现：\n * assert.deepEqual(labels, ['优化组 2'])\n */\nexport const x = 1\n",
  )
  check('块注释检查拦下注释里的断言残片', rejects(/src\/x\.ts/, commentedBadRun))

  const commentedProseRun = commentedCase(
    '/**\n * 事件→状态：草稿进来先落 pending，再等回包。\n * 断言入口在 test/jsdom.ts 里预加载。\n */\nexport const x = 1\n',
  )
  check('块注释检查放行正常散文', accepts(commentedProseRun))

  const commentedAllowRun = commentedCase(
    '/**\n * assert.equal(a, b) 举例说明（举例说明）check-commented-code: allow\n */\nexport const x = 1\n',
  )
  check('块注释检查认 allow 标记', accepts(commentedAllowRun))

  // 提交类别：只判两条无歧义越界。夹具显式给暂存清单，不读环境里的 git 状态。
  const scopeFiles = fixture('scope-paths.txt', 'docs/spec/02-flows.md\ntest/card-render.test.ts\n')
  const scopeRun = (message) =>
    run(bins.commitScopeGate, ['--message', message, '--staged-file', scopeFiles])

  const scopeDocsRun = scopeRun('docs(spec): 回写折叠时机')
  check(
    '提交类别拦下「docs 类提交含 test 路径」',
    rejects(/test\/card-render\.test\.ts/, scopeDocsRun),
  )

  const scopeTestRun = scopeRun('test(card): 补强断言')
  check(
    '提交类别拦下「test 类提交含 docs 路径」',
    rejects(/docs\/spec\/02-flows\.md/, scopeTestRun),
  )

  const scopeFeatRun = scopeRun('feat(card): 新交互')
  check('提交类别放行「feat 类提交同时回写规格与测试」', accepts(scopeFeatRun))

  const scopeMergeRun = scopeRun("Merge branch 'origin/main'")
  check('提交类别放行 Merge 提交', accepts(scopeMergeRun))

  // 生产路径是「消息文件 + 位置参数」，不是 --message；这条走真实分支。
  const scopeMsgFile = fixture(
    'scope-msg.txt',
    'docs(spec): 回写折叠时机\n\n# 请为你的更改输入提交说明。\n',
  )
  gate(
    bins.commitScopeGate,
    [scopeMsgFile, '--staged-file', scopeFiles],
    '提交类别从消息文件取首行（跳过注释行）并照判',
    (result) => result.status !== 0 && /test\/card-render\.test\.ts/.test(result.output),
  )

  const scopeDocsOnly = fixture(
    'scope-docs.txt',
    'docs/spec/02-flows.md\ndocs/spec/03-data-model.md\n',
  )
  gate(
    bins.commitScopeGate,
    ['--message', 'docs(spec): 回写折叠时机', '--staged-file', scopeDocsOnly],
    '提交类别放行「docs 类提交只含 docs 路径」',
    (result) => result.status === 0,
  )

  // 扫描根消失时必须报错，否则「扫过」这两个字变成空话。
  const missingRoot = join(workDir, 'commented-missing')
  mkdirSync(join(missingRoot, 'src'), { recursive: true })
  gate(
    bins.commentedCodeGate,
    ['--root', missingRoot],
    '块注释检查在扫描根缺失时报错',
    (result) => result.status !== 0 && /扫描根 test\//.test(result.output),
  )

  // 探针路由 pattern：裸路径不会命中任何请求，注入的响应从没出现，探针却全绿——
  // 这条只能靠静态检查咬住，因为失败形态是「什么都没发生」。
  const probeRouteRoot = (name, content) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(join(dir, 'scripts', 'ui-fixture.mjs'), content, 'utf8')
    return run(bins.probeRouteGate, ['--root', dir])
  }

  const branchPath = probeRouteRoot(
    'probe-route-bare',
    "const OPTIMIZE_PATH = '/dsh-prompt-optimizer/optimize'\nexport const path = OPTIMIZE_PATH\nawait page.route(OPTIMIZE_PATH, () => {})\n",
  )
  check('探针路由检查拦下「变量里的裸路径」', rejects(/ui-fixture\.mjs/, branchPath))

  const globPath = probeRouteRoot(
    'probe-route-glob',
    "const OPTIMIZE_PATH = '**/dsh-prompt-optimizer/optimize'\nexport const path = OPTIMIZE_PATH\nawait page.route(OPTIMIZE_PATH, () => {})\nawait page.route('http://127.0.0.1/x', () => {})\n",
  )
  check('探针路由检查放行 glob 与绝对 URL', accepts(globPath))

  gate(bins.probeRouteGate, [], '探针路由检查放行真实仓库', (result) => result.status === 0)

  // 探针选择器：类名定位会在改 BEM 修饰符时静默失配，探针照样跑完、证据却指向空气。
  // 例外是 `#dsh-po-config-*`——它是 `<label htmlFor>` 的绑定目标，改名是显式改动。
  const probeSelectorRoot = (name, content, testContent) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(join(dir, 'scripts', 'ui-fixture.mjs'), content, 'utf8')
    if (testContent !== undefined) {
      mkdirSync(join(dir, 'test'), { recursive: true })
      writeFileSync(join(dir, 'test', 'fixture.test.ts'), testContent, 'utf8')
    }
    return run(bins.probeSelectorGate, ['--root', dir])
  }

  const classSelector = probeSelectorRoot(
    'probe-selector-class',
    "await page.locator('.dsh-po-actions--result button').click()\ndocument.querySelector('pre.dsh-po-preview--original')\n",
  )
  check('探针选择器检查拦下类名定位', rejects(/ui-fixture\.mjs:1/, classSelector))

  const anchorSelector = probeSelectorRoot(
    'probe-selector-anchor',
    "await page.locator('[data-dsh-po-actions] button').click()\ndocument.querySelector('#dsh-po-config-maxInputChars')\n",
  )
  check('探针选择器检查放行锚点与 id', accepts(anchorSelector))

  const actionTextSelector = probeSelectorRoot(
    'probe-selector-action-text',
    "await page.locator('[data-dsh-po-action]').click()\n",
    "await clickLabel('action.optimize')\nassert.ok(findButton(tZh('action.stop')))\nassert.ok(findButtonIn(root, tZh('history.restore')))\n",
  )
  const actionTextRejected =
    rejects(/fixture\.test\.ts:1/, actionTextSelector) &&
    rejects(/fixture\.test\.ts:2/, actionTextSelector) &&
    rejects(/fixture\.test\.ts:3/, actionTextSelector)
  check('探针选择器检查拦下测试按动作文案定位按钮', actionTextRejected)

  const actionAnchoreSelector = probeSelectorRoot(
    'probe-selector-action-anchor',
    "await page.locator('[data-dsh-po-action]').click()\n",
    "await clickAction('optimize')\nassert.equal(actionLabel('copy'), tZh('action.copied'))\n",
  )
  check('探针选择器检查放行测试走 data-* 锚点', accepts(actionAnchoreSelector))

  gate(bins.probeSelectorGate, [], '探针选择器检查放行真实仓库', (result) => result.status === 0)

  // 证据覆盖：探针写进 evidence.json 的键若判定侧从不读，检查看着对、实际不生效——
  // 上一轮 `evidence.running.heads` 就是这么漏的，只能靠人看 PNG 才发现两区头不同帧。
  const evidenceRoot = (name, probeSource, assertSource) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(join(dir, 'scripts', 'ui-fixture-probe.mjs'), probeSource, 'utf8')
    if (assertSource !== null) {
      writeFileSync(join(dir, 'scripts', 'ui-fixture-assert.ts'), assertSource, 'utf8')
    }
    return run(bins.evidenceCoverageGate, ['--root', dir])
  }

  const orphanEvidence = evidenceRoot(
    'evidence-orphan',
    'evidence.judgedThing = 1\nevidence.orphanMetric = 2\n',
    'export const judgedThing = true\n',
  )
  check('证据覆盖检查拦下「写了不判」的键', rejects(/orphanMetric/, orphanEvidence))

  const missingAssert = evidenceRoot('evidence-no-assert', 'evidence.judgedThing = 1\n', null)
  check('证据覆盖检查拦下没有判定模块的探针', rejects(/没有配套判定模块/, missingAssert))

  gate(bins.evidenceCoverageGate, [], '证据覆盖检查放行真实仓库', (result) => result.status === 0)

  // 2026-12-25 复盘 #3：拦下引用块包裹表格行（> | ... |），防止表格中间插注记破坏表格。
  const quotedTableRoot = mkdtempSync(join(workDir, 'quoted-table-'))
  mkdirSync(join(quotedTableRoot, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(quotedTableRoot, 'docs', 'spec', 'demo.md'),
    ['| A | B |', '| --- | --- |', '> 注：不应插在表中间', '> | 1 | 2 |', ''].join('\n'),
  )
  gate(
    bins.specTablesGate,
    ['--root', quotedTableRoot],
    '规格表格检查拦下「引用块包裹表格行」',
    rejects(/引用块包裹表格行/),
  )

  // 2026-12-25 复盘 #4：scripts/*.mjs 不得再出现 Windows 失效的裸 file://${process.argv[1]} 或 spawnSync('sh', ...)。
  const scriptDir = join(repoRoot, 'scripts')
  const unsafeWin = []
  for (const name of readdirSync(scriptDir)) {
    if (!name.endsWith('.mjs') || name === 'quality-probe.mjs') continue
    const text = readFileSync(join(scriptDir, name), 'utf8')
    if (text.includes('`file://${process.argv[1]}`') || /spawnSync\(\s*['"]sh['"]/.test(text)) {
      unsafeWin.push(name)
    }
  }
  check(
    '脚本跨平台检查拦截裸 file:// 入口与硬编码 sh',
    unsafeWin.length === 0,
    unsafeWin.length === 0 ? '' : `发现不安全写法：${unsafeWin.join(', ')}`,
  )
}

let crashed = null
try {
  main()
} catch (error) {
  crashed = error
} finally {
  rmSync(workDir, { recursive: true, force: true })
  try {
    rmdirSync(dirname(workDir))
  } catch {
    // 还有别的探针在跑，父目录非空，留着
  }
}

const failed = results.filter((item) => !item.ok)
if (crashed) abort(`[quality-probe] 未预期的失败：${crashed.stack ?? crashed.message}`)
if (failed.length > 0)
  abort(
    `[quality-probe] ${failed.length}/${results.length} 项没拦住：${failed.map((item) => item.name).join('；')}`,
  )
console.log(`[quality-probe] ${results.length} 项全部按预期：每层拦得住，正常配置不被误判`)
