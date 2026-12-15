#!/usr/bin/env node
/**
 * 质量门自检：逐层证明每一层真的能拦住问题。
 *
 * 规格 `docs/specs/20261205-005929-896-spec-代码质量管理.md` 的 Testing Decisions
 * 第 2 条要求「每一层都能独立失败」，原先写在文档里让人手工跑。这里把它变成一条
 * 命令：在 `.scratch/quality-probe/<pid>/` 里造违规夹具，逐层跑，任何一层拦不住就
 * 整体失败。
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
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const workDir = join(repoRoot, '.scratch', 'quality-probe', String(process.pid))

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
  hostDepsGate: join(repoRoot, 'scripts', 'check-host-deps.mjs'),
  specPathsGate: join(repoRoot, 'scripts', 'check-spec-paths.mjs'),
  specConfigGate: join(repoRoot, 'scripts', 'check-spec-config.mjs'),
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
    env: { ...process.env, FORCE_COLOR: '0' },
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

function main() {
  mkdirSync(workDir, { recursive: true })

  // prettier 的忽略清单里含 .scratch/，夹具在这里会被跳过——显式给一个空的 ignore-path
  const ignorePath = join(workDir, 'no-ignore')
  writeFileSync(ignorePath, '', 'utf8')
  const prettierArgs = ['--config', join(repoRoot, '.prettierrc.json'), '--ignore-path', ignorePath]

  // 1. format: 好格式通过
  const good = fixture('good.ts', 'export const value = 1\n')
  const goodRun = run(bins.prettier, ['--check', ...prettierArgs, good])
  check('format 层放行已格式化文件', goodRun.status === 0, `exit=${goodRun.status}`)

  // 2. format: 坏格式被拦
  const ugly = fixture('ugly.ts', 'export function ugly() {\n    return "double quoted"\n}\n')
  const uglyRun = run(bins.prettier, ['--check', ...prettierArgs, ugly])
  check('format 层拦下未格式化文件', uglyRun.status !== 0, `exit=${uglyRun.status}`)

  // 3. lint: 语义问题不会被静默放过
  const looseEqual = fixture(
    'loose-equal.ts',
    'export function same(a: number, b: number): boolean {\n  return a == b\n}\n',
  )
  const lintRun = run(bins.oxlint, ['-c', join(repoRoot, '.oxlintrc.json'), looseEqual])
  check(
    'lint 层拦下 a == b（eqeqeq）',
    lintRun.status !== 0 && /eqeqeq/.test(lintRun.output),
    `exit=${lintRun.status}`,
  )

  // 4. lint: 能自动修的那类确实被改了
  const reassigned = fixture(
    'never-reassigned.ts',
    'export function scale(): number {\n  let base = 10\n  return base * 2\n}\n',
  )
  const fixRun = run(bins.oxlint, ['--fix', '-c', join(repoRoot, '.oxlintrc.json'), reassigned])
  const fixedText = readFileSync(reassigned, 'utf8')
  check(
    'lint 层把 let 改成 const',
    /const base = 10/.test(fixedText) && !/\blet base\b/.test(fixedText),
    `exit=${fixRun.status}`,
  )

  // 5+6. typecheck: 用仓库自己的 tsconfig（继承根配置、只换 include），否则验的是我临时写的编译选项
  fixture('clean-type.ts', 'export const count: number = 42\n')
  fixture('bad-type.ts', 'export const count: number = "not a number"\n')
  const cleanTsconfig = join(workDir, 'tsconfig.clean.json')
  writeFileSync(
    cleanTsconfig,
    JSON.stringify({ extends: '../../../tsconfig.json', include: ['clean-type.ts'] }),
    'utf8',
  )
  const cleanRun = run(bins.tsc, ['-p', cleanTsconfig, '--noEmit'])
  check('typecheck 层放行正确类型', cleanRun.status === 0, `exit=${cleanRun.status}`)

  writeFileSync(
    join(workDir, 'tsconfig.bad.json'),
    JSON.stringify({
      extends: '../../../tsconfig.json',
      include: ['bad-type.ts'],
    }),
    'utf8',
  )
  const tscRun = run(bins.tsc, ['-p', join(workDir, 'tsconfig.bad.json'), '--noEmit'])
  check('typecheck 层拦下类型错误', tscRun.status !== 0, `exit=${tscRun.status}`)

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
  const blindRun = run(bins.rulesGate, ['--config', blindConfig])
  check(
    '规则自检拦下「插件没加载」',
    blindRun.status !== 0 && /typescript/.test(blindRun.output),
    `exit=${blindRun.status}`,
  )

  // 8. 规则自检: 真实配置通过（回归，别把正常配置判红）
  const realRun = run(bins.rulesGate, [])
  check('规则自检放行真实配置', realRun.status === 0, `exit=${realRun.status}`)

  // 9. 样式缩进: 2 空格放行
  const stylesGood = fixture(
    'styles-good.ts',
    'export const STYLES = `\n.a {\n  color: red;\n}\n`\n',
  )
  const stylesGoodRun = run(bins.stylesGate, ['--file', stylesGood])
  check('样式缩进层放行 2 空格缩进', stylesGoodRun.status === 0, `exit=${stylesGoodRun.status}`)

  // 10. 样式缩进: 4 空格被拦（模板字符串逃过 prettier 与 .editorconfig 的那类）
  const stylesBad = fixture(
    'styles-bad.ts',
    'export const STYLES = `\n.a {\n    color: red;\n}\n`\n',
  )
  const stylesBadRun = run(bins.stylesGate, ['--file', stylesBad])
  check(
    '样式缩进层拦下 4 空格缩进',
    stylesBadRun.status !== 0 && /color: red/.test(stylesBadRun.output),
    `exit=${stylesBadRun.status}`,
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
  const localeOkRun = run(bins.localeGate, localeArgs)
  check('文案键层放行已登记键', localeOkRun.status === 0, `exit=${localeOkRun.status}`)

  const localeZhNew = fixture('zh-new.json', '{"a.b":"中文","a.new":"新文案"}')
  const localeNewRun = run(bins.localeGate, [
    '--zh',
    localeZhNew,
    '--en',
    localeEnOk,
    '--doc',
    docOk,
    '--src',
    localeSrc,
  ])
  check(
    '文案键层拦下未登记的新键',
    localeNewRun.status !== 0 && /a\.new/.test(localeNewRun.output),
    `exit=${localeNewRun.status}`,
  )

  // 新：文档独有、又不在 PENDING_ALLOWLIST 的键必须拦下——退役键别借 pending 混过去
  const localeDocGhost = fixture(
    'docs-ghost.md',
    '| `a.b` | 中文 | English |\n| `a.ghost` | 幽灵 | Ghost |\n',
  )
  const localeGhostRun = run(bins.localeGate, [
    '--zh',
    localeZhOk,
    '--en',
    localeEnOk,
    '--doc',
    localeDocGhost,
    '--src',
    localeSrc,
  ])
  check(
    '文案键层拦下「文档独有且不在白名单的新键」',
    localeGhostRun.status !== 0 && /a\.ghost/.test(localeGhostRun.output),
    `exit=${localeGhostRun.status}`,
  )

  // 值级比对：键对上但文案正文写错必须拦下——键集门禁看不见这种漂移
  const docValueMismatch = fixture(
    'docs-value-mismatch.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n| `a.b` | 中文写错 | English |\n\n## 8. 样式约束\n',
  )
  const valueMismatchRun = run(bins.localeGate, [
    '--zh',
    localeZhOk,
    '--en',
    localeEnOk,
    '--doc',
    docValueMismatch,
    '--src',
    localeSrc,
  ])
  check(
    '文案键层拦下「键对但文案正文不一致」',
    valueMismatchRun.status !== 0 && /a\.b/.test(valueMismatchRun.output),
    `exit=${valueMismatchRun.status}`,
  )

  const docValueOk = fixture(
    'docs-value-ok.md',
    '## 7. 文案表\n\n| 键 | 中文 | 英文 |\n| --- | --- | --- |\n| `a.b` | 中文 | English |\n\n## 8. 样式约束\n',
  )
  const valueOkRun = run(bins.localeGate, [
    '--zh',
    localeZhOk,
    '--en',
    localeEnOk,
    '--doc',
    docValueOk,
    '--src',
    localeSrc,
  ])
  check('文案键层放行「键与文案正文都一致」', valueOkRun.status === 0, `exit=${valueOkRun.status}`)

  // 死键：词典里有、源码里没有任何引用——删了调用点却没删文案，必须拦下（#58 的教训）。
  const localeZhDead = fixture('zh-dead.json', '{"a.b":"中文","a.dead":"没人用"}')
  const localeDeadRun = run(bins.localeGate, [
    '--zh',
    localeZhDead,
    '--en',
    localeEnOk,
    '--doc',
    docOk,
    '--src',
    localeSrc,
  ])
  check(
    '文案键层拦下「词典有、源码无引用」的死键',
    localeDeadRun.status !== 0 && /a\.dead/.test(localeDeadRun.output),
    `exit=${localeDeadRun.status}`,
  )

  // 扫描根真的读到源码：换一个空目录当扫描根，a.b 就没人引用，必须转红——证明检查不是空转。
  const emptySrc = join(workDir, 'locale-src-empty')
  mkdirSync(emptySrc, { recursive: true })
  const localeEmptySrcRun = run(bins.localeGate, [
    '--zh',
    localeZhOk,
    '--en',
    localeEnOk,
    '--doc',
    docOk,
    '--src',
    emptySrc,
  ])
  check(
    '文案键层在空扫描根下把 a.b 判成死键（证明真读了源码）',
    localeEmptySrcRun.status !== 0 && /a\.b/.test(localeEmptySrcRun.output),
    `exit=${localeEmptySrcRun.status}`,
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
  const localeOrphanRun = run(bins.localeGate, [
    '--zh',
    localeZhOk,
    '--en',
    localeEnOk,
    '--doc',
    docOk,
    '--src',
    localeSrcOrphan,
  ])
  check(
    '文案键层拦下「源码引用、词典没有」的键',
    localeOrphanRun.status !== 0 &&
      /a\.ghost/.test(localeOrphanRun.output) &&
      !/a\.b（zh 有/.test(localeOrphanRun.output),
    `exit=${localeOrphanRun.status}`,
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

  const countsOkRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check('文档计数层放行一致的计数', countsOkRun.status === 0, `exit=${countsOkRun.status}`)

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(5, 3, 3), 'utf8')
  const countsBadRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「门禁条数与 lint 链不符」',
    countsBadRun.status !== 0 && /gates/.test(countsBadRun.output),
    `exit=${countsBadRun.status}`,
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(2, 9, 3), 'utf8')
  const countsProbeBadRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「探针项数与实际不符」',
    countsProbeBadRun.status !== 0 && /probes/.test(countsProbeBadRun.output),
    `exit=${countsProbeBadRun.status}`,
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), countsContributing(2, 3, 5), 'utf8')
  const countsStepBadRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「verify 步数与 package.json 不符」',
    countsStepBadRun.status !== 0 && /steps/.test(countsStepBadRun.output),
    `exit=${countsStepBadRun.status}`,
  )

  // 缺块与「字段写坏」必须报不同的错，断言咬「找不到」才证明走的是缺块分支
  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), '# 贡献指南\n\n没有计数块。\n', 'utf8')
  const countsMissingRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「缺 gate-counts 块」',
    countsMissingRun.status !== 0 && /找不到 gate-counts/.test(countsMissingRun.output),
    `exit=${countsMissingRun.status}`,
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
  const countsReorderedRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层不因字段顺序写反而误报缺块',
    countsReorderedRun.status === 0,
    `exit=${countsReorderedRun.status}`,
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
  const countsTableGapRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「门禁脚本表漏列脚本」',
    countsTableGapRun.status !== 0 && /check-beta\.mjs/.test(countsTableGapRun.output),
    `exit=${countsTableGapRun.status}`,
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
  const clauseEmptyRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「对应规格条款列留空」',
    clauseEmptyRun.status !== 0 && /留空/.test(clauseEmptyRun.output),
    `exit=${clauseEmptyRun.status}`,
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), clauseRow('99 §1'), 'utf8')
  const clauseNoFileRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「条款指向不存在的规格文件」',
    clauseNoFileRun.status !== 0 && /99-/.test(clauseNoFileRun.output),
    `exit=${clauseNoFileRun.status}`,
  )

  writeFileSync(join(countsRoot, 'CONTRIBUTING.md'), clauseRow('01 §99'), 'utf8')
  const clauseNoSectionRun = run(bins.docsCountsGate, ['--root', countsRoot])
  check(
    '文档计数层拦下「条款指向不存在的章节」',
    clauseNoSectionRun.status !== 0 && /§99/.test(clauseNoSectionRun.output),
    `exit=${clauseNoSectionRun.status}`,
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
  const externalRun = run(bins.hostDepsGate, ['--root', missingExternal])
  check(
    '宿主包一致性拦下「漏进 SERVER_EXTERNALS」',
    externalRun.status !== 0 && /SERVER_EXTERNALS/.test(externalRun.output),
    `exit=${externalRun.status}`,
  )

  const optionalPeer = hostDepsFixture('host-deps-optional-peer', { peerOptional: true })
  const optionalRun = run(bins.hostDepsGate, ['--root', optionalPeer])
  check(
    '宿主包一致性拦下「值导入却标 optional peer」',
    optionalRun.status !== 0 && /optional/.test(optionalRun.output),
    `exit=${optionalRun.status}`,
  )

  const consistent = hostDepsFixture('host-deps-ok')
  const consistentRun = run(bins.hostDepsGate, ['--root', consistent])
  check('宿主包一致性放行一致声明', consistentRun.status === 0, `exit=${consistentRun.status}`)

  const hostDepsReal = run(bins.hostDepsGate, [])
  check('宿主包一致性放行真实仓库', hostDepsReal.status === 0, `exit=${hostDepsReal.status}`)

  // 17–18. 再导出也算值依赖：漏 external 时值再导出被拦，`export type … from` 放行
  const reexport = hostDepsFixture('host-deps-reexport', {
    externals: false,
    entry: "export { defineTool } from '@deepseek-ai/dsh-tools'\n",
  })
  const reexportRun = run(bins.hostDepsGate, ['--root', reexport])
  check(
    '宿主包一致性拦下「值再导出漏进 SERVER_EXTERNALS」',
    reexportRun.status !== 0 && /SERVER_EXTERNALS/.test(reexportRun.output),
    `exit=${reexportRun.status}`,
  )

  const reexportType = hostDepsFixture('host-deps-reexport-type', {
    externals: false,
    entry: "export type { ToolDefinition } from '@deepseek-ai/dsh-tools'\n",
  })
  const reexportTypeRun = run(bins.hostDepsGate, ['--root', reexportType])
  check(
    '宿主包一致性放行「仅类型再导出」',
    reexportTypeRun.status === 0,
    `exit=${reexportTypeRun.status}`,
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
    writeFileSync(join(dir, 'docs', 'spec', '09-plan.md'), `# 计划\n\n${table}`, 'utf8')
    return dir
  }

  const drifted = specPathsFixture('spec-paths-drifted', { broken: true })
  const driftRun = run(bins.specPathsGate, ['--root', drifted])
  check(
    '规格路径检查拦下「点名的文件不存在」',
    driftRun.status !== 0 && /src\/ghost\.ts/.test(driftRun.output),
    `exit=${driftRun.status}`,
  )

  const specPathsReal = run(bins.specPathsGate, [])
  check('规格路径检查放行真实仓库', specPathsReal.status === 0, `exit=${specPathsReal.status}`)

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
  const specConfigDriftRun = run(bins.specConfigGate, ['--root', specConfigDrift])
  check(
    '规格配置项检查拦下「与 CONFIG_KEYS 不一致」',
    specConfigDriftRun.status !== 0 && /ghost/.test(specConfigDriftRun.output),
    `exit=${specConfigDriftRun.status}`,
  )

  const specConfigReal = run(bins.specConfigGate, [])
  check('规格配置项检查放行真实仓库', specConfigReal.status === 0, `exit=${specConfigReal.status}`)

  // 21–22. at-rule 块内跳过，块外继续检查：一行 @media 不能关掉整份文件的缩进检查
  const stylesMedia = fixture(
    'styles-at-rule.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n    .a {\n        color: red;\n    }\n}\n.b {\n  color: blue;\n}\n`\n',
  )
  const stylesMediaRun = run(bins.stylesGate, ['--file', stylesMedia])
  check(
    '样式缩进层跳过 at-rule 块内的 4 空格',
    stylesMediaRun.status === 0,
    `exit=${stylesMediaRun.status}`,
  )

  const stylesMediaTail = fixture(
    'styles-at-rule-tail.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n  .a {\n    color: red;\n  }\n}\n.b {\n    color: blue;\n}\n`\n',
  )
  const stylesMediaTailRun = run(bins.stylesGate, ['--file', stylesMediaTail])
  check(
    '样式缩进层在 at-rule 之后仍拦下块外 4 空格',
    stylesMediaTailRun.status !== 0 && /color: blue/.test(stylesMediaTailRun.output),
    `exit=${stylesMediaTailRun.status}`,
  )

  const stylesMediaString = fixture(
    'styles-at-rule-string.ts',
    'export const STYLES = `\n@media (max-width: 600px) {\n  .a { content: "{"; }\n}\n.b {\n    color: blue;\n}\n`\n',
  )
  const stylesMediaStringRun = run(bins.stylesGate, ['--file', stylesMediaString])
  check(
    '样式缩进层不被字符串里的花括号带偏 at-rule 深度',
    stylesMediaStringRun.status !== 0 && /color: blue/.test(stylesMediaStringRun.output),
    `exit=${stylesMediaStringRun.status}`,
  )

  // 06 §8 样式规格层：模板字符串同样躲过 prettier 与 oxlint，这一层是样式硬约束的唯一机器守卫
  const specStylesGood = fixture(
    'styles-spec-good.ts',
    'export const STYLES = `\n.a {\n  color: var(--dsw-alias-label-primary);\n  transition: color 120ms ease, background-color 150ms ease;\n}\n.b {\n  transition: opacity 120ms cubic-bezier(0.4, 0, 0.2, 1);\n}\n.c {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .c {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  const specStylesGoodRun = run(bins.specStylesGate, ['--file', specStylesGood])
  check(
    '样式规格层放行 token 颜色与白名单动画',
    specStylesGoodRun.status === 0,
    `exit=${specStylesGoodRun.status}`,
  )

  // 实测踩过的坑：折叠箭头的 transform 过渡一路绿到 Spec 轴评审才被判为规格外
  const specStylesTransform = fixture(
    'styles-spec-transform.ts',
    'export const STYLES = `\n.a {\n  transition: transform 120ms ease;\n}\n`\n',
  )
  const specStylesTransformRun = run(bins.specStylesGate, ['--file', specStylesTransform])
  check(
    '样式规格层拦下白名单外的 transform 过渡',
    specStylesTransformRun.status !== 0 && /transform/.test(specStylesTransformRun.output),
    `exit=${specStylesTransformRun.status}`,
  )

  const specStylesHex = fixture(
    'styles-spec-hex.ts',
    'export const STYLES = `\n.a {\n  color: #888;\n}\n`\n',
  )
  const specStylesHexRun = run(bins.specStylesGate, ['--file', specStylesHex])
  check(
    '样式规格层拦下硬编码十六进制色值',
    specStylesHexRun.status !== 0 && /#888/.test(specStylesHexRun.output),
    `exit=${specStylesHexRun.status}`,
  )

  const specStylesSlow = fixture(
    'styles-spec-slow.ts',
    'export const STYLES = `\n.a {\n  animation: fade 200ms ease;\n}\n`\n',
  )
  const specStylesSlowRun = run(bins.specStylesGate, ['--file', specStylesSlow])
  check(
    '样式规格层拦下超过 150ms 的动画',
    specStylesSlowRun.status !== 0 && /200ms/.test(specStylesSlowRun.output),
    `exit=${specStylesSlowRun.status}`,
  )

  const specStylesKeyframes = fixture(
    'styles-spec-keyframes.ts',
    'export const STYLES = `\n.a {\n  animation: spin 100ms linear;\n}\n`\n',
  )
  const specStylesKeyframesRun = run(bins.specStylesGate, ['--file', specStylesKeyframes])
  check(
    '样式规格层拦下 fade 之外的关键帧',
    specStylesKeyframesRun.status !== 0 && /spin/.test(specStylesKeyframesRun.output),
    `exit=${specStylesKeyframesRun.status}`,
  )

  // 实测踩过的坑：height 过渡的 reduce 兜底只写在规格里，门禁不查——整块删掉曾一路全绿
  const specStylesNoReduce = fixture(
    'styles-spec-no-reduce.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n`\n',
  )
  const specStylesNoReduceRun = run(bins.specStylesGate, ['--file', specStylesNoReduce])
  check(
    '样式规格层拦下没有 reduce 兜底的 height 过渡',
    specStylesNoReduceRun.status !== 0 &&
      /prefers-reduced-motion/.test(specStylesNoReduceRun.output),
    `exit=${specStylesNoReduceRun.status}`,
  )

  // 只查「reduce 块里有没有归零」会放过「归零了别的选择器」：必须同选择器
  const specStylesWrongSelector = fixture(
    'styles-spec-wrong-selector.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .b {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  const specStylesWrongSelectorRun = run(bins.specStylesGate, ['--file', specStylesWrongSelector])
  check(
    '样式规格层要求 reduce 归零落在同一选择器上',
    specStylesWrongSelectorRun.status !== 0 && /\.a/.test(specStylesWrongSelectorRun.output),
    `exit=${specStylesWrongSelectorRun.status}`,
  )

  const specStylesReduceOk = fixture(
    'styles-spec-reduce-ok.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n}\n.b {\n  transition: color 120ms ease;\n}\n`\n',
  )
  const specStylesReduceOkRun = run(bins.specStylesGate, ['--file', specStylesReduceOk])
  check(
    '样式规格层放行同选择器归零的 height 过渡',
    specStylesReduceOkRun.status === 0,
    `exit=${specStylesReduceOkRun.status}`,
  )

  // 归零必须落在 height 上：「归零了别的属性却留着 height」是最容易写坏的兜底
  const specStylesWrongProperty = fixture(
    'styles-spec-wrong-property.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition: opacity 0s;\n  }\n}\n`\n',
  )
  const specStylesWrongPropertyRun = run(bins.specStylesGate, ['--file', specStylesWrongProperty])
  check(
    '样式规格层拦下「reduce 里归零了别的属性」',
    specStylesWrongPropertyRun.status !== 0 &&
      /prefers-reduced-motion/.test(specStylesWrongPropertyRun.output),
    `exit=${specStylesWrongPropertyRun.status}`,
  )

  // 长写与简写是同一件事：只认简写等于给 transition-property 开后门
  const specStylesLonghand = fixture(
    'styles-spec-longhand.ts',
    'export const STYLES = `\n.a {\n  transition-property: height;\n  transition-duration: 120ms;\n}\n`\n',
  )
  const specStylesLonghandRun = run(bins.specStylesGate, ['--file', specStylesLonghand])
  check(
    '样式规格层拦下没有 reduce 兜底的长写 height 过渡',
    specStylesLonghandRun.status !== 0 &&
      /prefers-reduced-motion/.test(specStylesLonghandRun.output),
    `exit=${specStylesLonghandRun.status}`,
  )

  const specStylesLonghandOk = fixture(
    'styles-spec-longhand-ok.ts',
    'export const STYLES = `\n.a {\n  transition-property: height;\n  transition-duration: 120ms;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  const specStylesLonghandOkRun = run(bins.specStylesGate, ['--file', specStylesLonghandOk])
  check(
    '样式规格层放行长写 height 过渡的同选择器归零',
    specStylesLonghandOkRun.status === 0,
    `exit=${specStylesLonghandOkRun.status}`,
  )

  // 逗号选择器是两条规则：分写兜底不该被判成没兜底（误红比漏判更伤门禁可信度）
  const specStylesSelectorList = fixture(
    'styles-spec-selector-list.ts',
    'export const STYLES = `\n.a, .b {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition-duration: 0s;\n  }\n  .b {\n    transition-duration: 0s;\n  }\n}\n`\n',
  )
  const specStylesSelectorListRun = run(bins.specStylesGate, ['--file', specStylesSelectorList])
  check(
    '样式规格层按逗号拆分选择器后判兜底',
    specStylesSelectorListRun.status === 0,
    `exit=${specStylesSelectorListRun.status}`,
  )

  // `transition: none` 是关掉过渡，不是「动了一个叫 none 的属性」
  const specStylesNone = fixture(
    'styles-spec-none.ts',
    'export const STYLES = `\n.a {\n  transition: height 120ms ease;\n}\n@media (prefers-reduced-motion: reduce) {\n  .a {\n    transition: none;\n  }\n}\n`\n',
  )
  const specStylesNoneRun = run(bins.specStylesGate, ['--file', specStylesNone])
  check(
    '样式规格层放行 reduce 内的 transition: none',
    specStylesNoneRun.status === 0,
    `exit=${specStylesNoneRun.status}`,
  )

  // 一条规则里的时长属于各自的属性：`opacity 200ms, height 0ms` 里 height 仍是 0，
  // 不能因为整条规则有个非零时长就把 height 算成在动（否则合法写法被误红）。
  const specStylesItemDuration = fixture(
    'styles-spec-item-duration.ts',
    'export const STYLES = `\n.a {\n  transition: opacity 120ms ease, height 0ms;\n}\n`\n',
  )
  const specStylesItemDurationRun = run(bins.specStylesGate, ['--file', specStylesItemDuration])
  check(
    '样式规格层按属性配对时长，height 0ms 不因同规则 opacity 200ms 被算在动',
    specStylesItemDurationRun.status === 0,
    `exit=${specStylesItemDurationRun.status}`,
  )

  // 同一配对也要能咬住：height 自己带 120ms 时仍必须报缺兜底
  const specStylesItemDurationSlow = fixture(
    'styles-spec-item-duration-slow.ts',
    'export const STYLES = `\n.a {\n  transition: opacity 120ms ease, height 120ms ease;\n}\n`\n',
  )
  const specStylesItemDurationSlowRun = run(bins.specStylesGate, [
    '--file',
    specStylesItemDurationSlow,
  ])
  check(
    '样式规格层仍拦下 height 自身带非零时长又缺 reduce 兜底',
    specStylesItemDurationSlowRun.status !== 0,
    `exit=${specStylesItemDurationSlowRun.status}`,
  )

  // 23. 规则自检：有生效规则却漏写 plugins，插件集不可判定，必须报错
  const noPlugins = join(workDir, 'no-plugins.oxlintrc.json')
  writeFileSync(noPlugins, JSON.stringify({ rules: { 'eslint/eqeqeq': 'error' } }), 'utf8')
  const noPluginsRun = run(bins.rulesGate, ['--config', noPlugins])
  check(
    '规则自检拦下「有生效规则却缺 plugins」',
    noPluginsRun.status !== 0 && /plugins/.test(noPluginsRun.output),
    `exit=${noPluginsRun.status}`,
  )

  // 24–25. 宿主包子路径导入：按裸包名比对，声明齐全不误判，缺 peer 仍要报错
  const subpathOk = hostDepsFixture('host-deps-subpath-ok', {
    entry: "import { tool } from '@deepseek-ai/dsh-tools/sub'\nexport const value = tool\n",
  })
  const subpathOkRun = run(bins.hostDepsGate, ['--root', subpathOk])
  check(
    '宿主包一致性放行声明齐全的子路径导入',
    subpathOkRun.status === 0,
    `exit=${subpathOkRun.status}`,
  )

  const subpathMissing = hostDepsFixture('host-deps-subpath-missing', {
    peer: false,
    entry: "import { tool } from '@deepseek-ai/dsh-tools/sub'\nexport const value = tool\n",
  })
  const subpathMissingRun = run(bins.hostDepsGate, ['--root', subpathMissing])
  check(
    '宿主包一致性拦下「子路径导入但缺 peer」',
    subpathMissingRun.status !== 0 &&
      /@deepseek-ai\/dsh-tools.*peerDependencies/.test(subpathMissingRun.output),
    `exit=${subpathMissingRun.status}`,
  )

  // 26–27. 规格路径：#L 行号后缀可剥，免检标记只放过紧邻的那一个 code span
  const lineRefDir = join(workDir, 'spec-paths-line-ref')
  mkdirSync(join(lineRefDir, 'src'), { recursive: true })
  mkdirSync(join(lineRefDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(join(lineRefDir, 'src', 'real.ts'), 'export const real = 1\n', 'utf8')
  writeFileSync(
    join(lineRefDir, 'docs', 'spec', '09-plan.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/real.ts#L42-L58` | 1 |\n',
    'utf8',
  )
  const lineRefRun = run(bins.specPathsGate, ['--root', lineRefDir])
  check('规格路径检查剥掉 #L 行号后缀', lineRefRun.status === 0, `exit=${lineRefRun.status}`)

  const markerDir = join(workDir, 'spec-paths-marker')
  mkdirSync(join(markerDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(markerDir, 'docs', 'spec', '09-plan.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/ghost.ts`（未创建）；`src/ghost2.ts` | 1 |\n',
    'utf8',
  )
  const markerRun = run(bins.specPathsGate, ['--root', markerDir])
  check(
    '规格路径检查只对紧邻（未创建）的路径免检',
    markerRun.status !== 0 && /src\/ghost2\.ts/.test(markerRun.output),
    `exit=${markerRun.status}`,
  )

  // 29. 规格路径：带「（未创建）」标记但文件已存在，属于过期标记，必须拦下
  const staleMarkerDir = join(workDir, 'spec-paths-stale-marker')
  mkdirSync(join(staleMarkerDir, 'src'), { recursive: true })
  mkdirSync(join(staleMarkerDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(join(staleMarkerDir, 'src', 'real.ts'), 'export const real = 1\n', 'utf8')
  writeFileSync(
    join(staleMarkerDir, 'docs', 'spec', '09-plan.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/real.ts`（未创建） | 1 |\n',
    'utf8',
  )
  const staleMarkerRun = run(bins.specPathsGate, ['--root', staleMarkerDir])
  check(
    '规格路径检查拦下「（未创建）标记但文件已存在」',
    staleMarkerRun.status !== 0 && /src\/real\.ts/.test(staleMarkerRun.output),
    `exit=${staleMarkerRun.status}`,
  )

  // 30. 规格路径：带「（未创建）」标记且文件确实不存在，应放行（免检分支的正向夹具）
  const plannedOkDir = join(workDir, 'spec-paths-planned-missing')
  mkdirSync(join(plannedOkDir, 'docs', 'spec'), { recursive: true })
  writeFileSync(
    join(plannedOkDir, 'docs', 'spec', '09-plan.md'),
    '# 计划\n\n| T-01 | 任务 | — | `src/ghost.ts`（未创建） | 1 |\n',
    'utf8',
  )
  const plannedOkRun = run(bins.specPathsGate, ['--root', plannedOkDir])
  check(
    '规格路径检查放行「（未创建）且确实不存在」',
    plannedOkRun.status === 0,
    `exit=${plannedOkRun.status}`,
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
  const cardStateDriftRun = run(bins.specCardStateGate, ['--root', cardStateDrift])
  check(
    '规格状态模型拦下「规格字段与 card.ts 不一致」',
    cardStateDriftRun.status !== 0 && /ghost/.test(cardStateDriftRun.output),
    `exit=${cardStateDriftRun.status}`,
  )

  const cardStateReal = run(bins.specCardStateGate, [])
  check('规格状态模型放行真实仓库', cardStateReal.status === 0, `exit=${cardStateReal.status}`)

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
  const errDriftRun = run(bins.specErrorsGate, ['--root', errDrift])
  check(
    '规格错误码检查拦下「表行数与 ERROR_CODES 不一致」',
    errDriftRun.status !== 0 && /ERROR_CODES/.test(errDriftRun.output),
    `exit=${errDriftRun.status}`,
  )

  const errReal = run(bins.specErrorsGate, [])
  check('规格错误码检查放行真实仓库', errReal.status === 0, `exit=${errReal.status}`)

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
  check(
    '规格表格检查放行「小节标题分隔的同形表」',
    tableOkRun.status === 0,
    `exit=${tableOkRun.status}`,
  )

  const tableSplit = writeSpecTable('split-same-header', [
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
    '| b | 2 |',
  ])
  check(
    '规格表格检查拦下「被空行截断且表头同形」',
    tableSplit.status !== 0 && /check-spec-tables/.test(tableSplit.output),
    `exit=${tableSplit.status}`,
  )

  const tableTail = writeSpecTable('dataless-tail-header', [
    '| 键 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
    '',
    '| 键 | 值 |',
    '| --- | --- |',
  ])
  check(
    '规格表格检查拦下「空行后只剩表头与分隔行」',
    tableTail.status !== 0 && /只隔空行就接了/.test(tableTail.output),
    `exit=${tableTail.status}`,
  )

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
  check('规格表格检查放行「两表之间夹正文」', tableProse.status === 0, `exit=${tableProse.status}`)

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
  check('状态迁移表检查放行「相位齐全」', cardOkRun.status === 0, `exit=${cardOkRun.status}`)

  const cardMissingRun = writeCardState(
    'card-state-missing',
    ['ready', 'running', 'closed', 'paused'],
    cardRows,
  )
  check(
    '状态迁移表检查拦下「代码有相位、规格表没写」',
    cardMissingRun.status !== 0 && /paused/.test(cardMissingRun.output),
    `exit=${cardMissingRun.status}`,
  )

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
  check(
    '状态迁移表检查拦下「规格表写了代码没有的相位」',
    cardGhostRun.status !== 0 && /dormant/.test(cardGhostRun.output),
    `exit=${cardGhostRun.status}`,
  )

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
  check(
    'jsdom 顺序检查放行「预加载齐全且 jsdom 在前」',
    jsdomOkRun.status === 0,
    `exit=${jsdomOkRun.status}`,
  )

  const jsdomNoPreloadRun = writeJsdomCase(caseBody([JSDOM], [REACT]), '')
  check(
    'jsdom 顺序检查拦下「测试命令缺 --import」',
    jsdomNoPreloadRun.status !== 0 && jsdomNoPreloadRun.output.includes('test:one'),
    `exit=${jsdomNoPreloadRun.status}`,
  )

  const jsdomOrderRun = writeJsdomCase(caseBody([REACT], [JSDOM]))
  check(
    'jsdom 顺序检查拦下「jsdom 排在 react-dom 之后」',
    jsdomOrderRun.status !== 0 && jsdomOrderRun.output.includes('x.test.ts'),
    `exit=${jsdomOrderRun.status}`,
  )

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
    jsdomMultilineRun.status !== 0 && jsdomMultilineRun.output.includes('x.test.ts'),
    `exit=${jsdomMultilineRun.status}`,
  )

  // 再导出同样会触发被导出模块求值
  const jsdomReexportRun = writeJsdomCase(
    caseBody(["export { createRoot } from 'react-dom/client'"], [JSDOM]),
  )
  check(
    'jsdom 顺序检查拦下「export … from react-dom」',
    jsdomReexportRun.status !== 0 && jsdomReexportRun.output.includes('x.test.ts'),
    `exit=${jsdomReexportRun.status}`,
  )

  // 完全没 import jsdom：这是「顺序倒置」之外的另一条分支
  const jsdomMissingRun = writeJsdomCase(caseBody([], [REACT]))
  check(
    'jsdom 顺序检查拦下「import 了 react 却没 import jsdom」',
    jsdomMissingRun.status !== 0 && jsdomMissingRun.output.includes('x.test.ts'),
    `exit=${jsdomMissingRun.status}`,
  )

  // 类型导入在运行时被擦除，不该算 React 侧
  const jsdomTypeOnlyRun = writeJsdomCase(
    caseBody(["import type { ReactNode } from 'react'", JSDOM], [REACT]),
  )
  check(
    'jsdom 顺序检查不误报「import type 在 jsdom 之前」',
    jsdomTypeOnlyRun.status === 0,
    `exit=${jsdomTypeOnlyRun.status}`,
  )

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
  check(
    '块注释检查拦下注释里的断言残片',
    commentedBadRun.status !== 0 && /src\/x\.ts/.test(commentedBadRun.output),
    `exit=${commentedBadRun.status}`,
  )

  const commentedProseRun = commentedCase(
    '/**\n * 事件→状态：草稿进来先落 pending，再等回包。\n * 断言入口在 test/jsdom.ts 里预加载。\n */\nexport const x = 1\n',
  )
  check(
    '块注释检查放行正常散文',
    commentedProseRun.status === 0,
    `exit=${commentedProseRun.status}`,
  )

  const commentedAllowRun = commentedCase(
    '/**\n * assert.equal(a, b) 举例说明（举例说明）check-commented-code: allow\n */\nexport const x = 1\n',
  )
  check(
    '块注释检查认 allow 标记',
    commentedAllowRun.status === 0,
    `exit=${commentedAllowRun.status}`,
  )

  // 提交类别：只判两条无歧义越界。夹具显式给暂存清单，不读环境里的 git 状态。
  const scopeFiles = fixture('scope-paths.txt', 'docs/spec/02-flows.md\ntest/card-render.test.ts\n')
  const scopeRun = (message) =>
    run(bins.commitScopeGate, ['--message', message, '--staged-file', scopeFiles])

  const scopeDocsRun = scopeRun('docs(spec): 回写折叠时机')
  check(
    '提交类别拦下「docs 类提交含 test 路径」',
    scopeDocsRun.status !== 0 && /test\/card-render\.test\.ts/.test(scopeDocsRun.output),
    `exit=${scopeDocsRun.status}`,
  )

  const scopeTestRun = scopeRun('test(card): 补强断言')
  check(
    '提交类别拦下「test 类提交含 docs 路径」',
    scopeTestRun.status !== 0 && /docs\/spec\/02-flows\.md/.test(scopeTestRun.output),
    `exit=${scopeTestRun.status}`,
  )

  const scopeFeatRun = scopeRun('feat(card): 新交互')
  check(
    '提交类别放行「feat 类提交同时回写规格与测试」',
    scopeFeatRun.status === 0,
    `exit=${scopeFeatRun.status}`,
  )

  const scopeMergeRun = scopeRun("Merge branch 'origin/main'")
  check('提交类别放行 Merge 提交', scopeMergeRun.status === 0, `exit=${scopeMergeRun.status}`)

  // 生产路径是「消息文件 + 位置参数」，不是 --message；这条走真实分支。
  const scopeMsgFile = fixture(
    'scope-msg.txt',
    'docs(spec): 回写折叠时机\n\n# 请为你的更改输入提交说明。\n',
  )
  const scopeFileRun = run(bins.commitScopeGate, [scopeMsgFile, '--staged-file', scopeFiles])
  check(
    '提交类别从消息文件取首行（跳过注释行）并照判',
    scopeFileRun.status !== 0 && /test\/card-render\.test\.ts/.test(scopeFileRun.output),
    `exit=${scopeFileRun.status}`,
  )

  const scopeDocsOnly = fixture(
    'scope-docs.txt',
    'docs/spec/02-flows.md\ndocs/spec/03-data-model.md\n',
  )
  const scopeDocsOnlyRun = run(bins.commitScopeGate, [
    '--message',
    'docs(spec): 回写折叠时机',
    '--staged-file',
    scopeDocsOnly,
  ])
  check(
    '提交类别放行「docs 类提交只含 docs 路径」',
    scopeDocsOnlyRun.status === 0,
    `exit=${scopeDocsOnlyRun.status}`,
  )

  // 扫描根消失时必须报错，否则「扫过」这两个字变成空话。
  const missingRoot = join(workDir, 'commented-missing')
  mkdirSync(join(missingRoot, 'src'), { recursive: true })
  const missingRun = run(bins.commentedCodeGate, ['--root', missingRoot])
  check(
    '块注释检查在扫描根缺失时报错',
    missingRun.status !== 0 && /扫描根 test\//.test(missingRun.output),
    `exit=${missingRun.status}`,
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
  check(
    '探针路由检查拦下「变量里的裸路径」',
    branchPath.status !== 0 && /ui-fixture\.mjs/.test(branchPath.output),
    `exit=${branchPath.status}`,
  )

  const globPath = probeRouteRoot(
    'probe-route-glob',
    "const OPTIMIZE_PATH = '**/dsh-prompt-optimizer/optimize'\nexport const path = OPTIMIZE_PATH\nawait page.route(OPTIMIZE_PATH, () => {})\nawait page.route('http://127.0.0.1/x', () => {})\n",
  )
  check('探针路由检查放行 glob 与绝对 URL', globPath.status === 0, `exit=${globPath.status}`)

  const probeRouteReal = run(bins.probeRouteGate, [])
  check('探针路由检查放行真实仓库', probeRouteReal.status === 0, `exit=${probeRouteReal.status}`)

  // 探针选择器：类名定位会在改 BEM 修饰符时静默失配，探针照样跑完、证据却指向空气。
  // 例外是 `#dsh-po-config-*`——它是 `<label htmlFor>` 的绑定目标，改名是显式改动。
  const probeSelectorRoot = (name, content) => {
    const dir = join(workDir, name)
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    writeFileSync(join(dir, 'scripts', 'ui-fixture.mjs'), content, 'utf8')
    return run(bins.probeSelectorGate, ['--root', dir])
  }

  const classSelector = probeSelectorRoot(
    'probe-selector-class',
    "await page.locator('.dsh-po-actions--result button').click()\ndocument.querySelector('pre.dsh-po-preview--original')\n",
  )
  check(
    '探针选择器检查拦下类名定位',
    classSelector.status !== 0 && /ui-fixture\.mjs:1/.test(classSelector.output),
    `exit=${classSelector.status}`,
  )

  const anchorSelector = probeSelectorRoot(
    'probe-selector-anchor',
    "await page.locator('[data-dsh-po-actions] button').click()\ndocument.querySelector('#dsh-po-config-modelOverride')\n",
  )
  check('探针选择器检查放行锚点与 id', anchorSelector.status === 0, `exit=${anchorSelector.status}`)

  const probeSelectorReal = run(bins.probeSelectorGate, [])
  check(
    '探针选择器检查放行真实仓库',
    probeSelectorReal.status === 0,
    `exit=${probeSelectorReal.status}`,
  )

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
  check(
    '证据覆盖检查拦下「写了不判」的键',
    orphanEvidence.status !== 0 && /orphanMetric/.test(orphanEvidence.output),
    `exit=${orphanEvidence.status}`,
  )

  const missingAssert = evidenceRoot('evidence-no-assert', 'evidence.judgedThing = 1\n', null)
  check(
    '证据覆盖检查拦下没有判定模块的探针',
    missingAssert.status !== 0 && /没有配套判定模块/.test(missingAssert.output),
    `exit=${missingAssert.status}`,
  )

  const evidenceReal = run(bins.evidenceCoverageGate, [])
  check('证据覆盖检查放行真实仓库', evidenceReal.status === 0, `exit=${evidenceReal.status}`)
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
if (crashed) {
  console.error(`[quality-probe] 未预期的失败：${crashed.stack ?? crashed.message}`)
  process.exit(1)
}
if (failed.length > 0) {
  console.error(
    `[quality-probe] ${failed.length}/${results.length} 项没拦住：${failed.map((item) => item.name).join('；')}`,
  )
  process.exit(1)
}
console.log(`[quality-probe] ${results.length} 项全部按预期：每层拦得住，正常配置不被误判`)
