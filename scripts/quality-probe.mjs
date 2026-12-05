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
  localeGate: join(repoRoot, 'scripts', 'check-locale-keys.mjs'),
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

  // 6. 规则自检: 插件没加载时报错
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

  // 7. 规则自检: 真实配置通过（回归，别把正常配置判红）
  const realRun = run(bins.rulesGate, [])
  check('规则自检放行真实配置', realRun.status === 0, `exit=${realRun.status}`)

  // 8. 样式缩进: 2 空格放行
  const stylesGood = fixture(
    'styles-good.ts',
    'export const STYLES = `\n.a {\n  color: red;\n}\n`\n',
  )
  const stylesGoodRun = run(bins.stylesGate, ['--file', stylesGood])
  check('样式缩进层放行 2 空格缩进', stylesGoodRun.status === 0, `exit=${stylesGoodRun.status}`)

  // 9. 样式缩进: 4 空格被拦（模板字符串逃过 prettier 与 .editorconfig 的那类）
  const stylesBad = fixture(
    'styles-bad.ts',
    'export const STYLES = `\n.a {\n    color: red;\n}\n`\n',
  )
  const stylesBadRun = run(bins.stylesGate, ['--file', stylesBad])
  check(
    '样式缩进层拦下 4 空格缩进',
    stylesBadRun.status !== 0 && /第 3 行/.test(stylesBadRun.output),
    `exit=${stylesBadRun.status}`,
  )

  // 10+11. 文案键: 与文档对得上就放行，有未登记的新键就拦下
  const docOk = fixture('docs-ok.md', '| `a.b` | 中文 | English |\n')
  const localeZhOk = fixture('zh-ok.json', '{"a.b":"中文"}')
  const localeEnOk = fixture('en-ok.json', '{"a.b":"English"}')
  const localeArgs = ['--zh', localeZhOk, '--en', localeEnOk, '--doc', docOk]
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
  ])
  check(
    '文案键层拦下未登记的新键',
    localeNewRun.status !== 0 && /a\.new/.test(localeNewRun.output),
    `exit=${localeNewRun.status}`,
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
