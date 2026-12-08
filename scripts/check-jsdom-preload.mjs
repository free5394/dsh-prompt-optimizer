#!/usr/bin/env node
/**
 * 守住 jsdom 的初始化顺序。
 *
 * `react-dom` 在**模块求值那一刻**判定 `canUseDOM`；判定失败会退回 IE9 的
 * `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用 jsdom 不提供的
 * `attachEvent`/`detachEvent`，每次输入都往 stderr 刷 `TypeError`。
 *
 * 这个退化的麻烦之处是**静默**：顺序错了测试照样全绿，只是噪音回来；而 `verify`
 * 只跑 dot reporter，会把噪音吞掉。所以需要一条门禁，把「顺序」这件事本身钉住。
 *
 * 两条都要成立：
 *
 * 1. `package.json` 里 `test` / `test:one` / `test:one:spec` / `test:list` / `test:dot` 五条命令都必须带
 *    `--import ./test/jsdom.ts`——预加载在任何测试文件之前执行，顺序问题不存在。
 * 2. 每个 import 了 `react` / `react-dom` 的测试文件，必须同时 import `./jsdom.ts`，
 *    且位置在它们之前——这条兜住直接 `node --test test/x.test.ts` 的路径。
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const rootArgIndex = process.argv.indexOf('--root')
const root =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : repoRoot

const PRELOAD = '--import ./test/jsdom.ts'
const SCRIPTS = ['test', 'test:one', 'test:one:spec', 'test:list', 'test:dot']

function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    console.error(`[check-jsdom-preload] 读不出 ${label}：${error.message}`)
    process.exit(1)
  }
}

/**
 * 把源码切成「模块说明符 + 起始行号」的列表，覆盖这几种形态：
 *
 * - 单行 `import x from 'm'` / `import 'm'`
 * - 多行 `import {` … `} from 'm'`（prettier 会把长 import 折行，必须支持）
 * - `export … from 'm'`（再导出同样会触发被导出模块的求值）
 *
 * `import type` / `export type` 不计：类型导入在运行时被擦除，不会触发模块求值。
 */
function moduleRefs(text) {
  const refs = []
  const pattern = /^\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm
  // 多行 import：把 `import {` 到 `} from 'm'` 之间的换行压成空格后再匹配
  const flattened = text.replace(
    /(^\s*import\s*\{[^}]*)\n([^}]*\}\s*from\s*['"][^'"]+['"])/gm,
    '$1 $2',
  )

  for (const match of flattened.matchAll(pattern)) {
    if (match[1] !== undefined) continue
    const line = flattened.slice(0, match.index).split('\n').length
    refs.push({ specifier: match[2], line })
  }
  return refs
}

/** `react`、`react-dom/client`、`react/jsx-runtime` 都算 React 侧；子路径按前缀认。 */
function isReact(specifier) {
  return (
    specifier === 'react' || specifier.startsWith('react/') || specifier.startsWith('react-dom')
  )
}

function main() {
  const problems = []

  const pkg = JSON.parse(readOrFail(join(root, 'package.json'), 'package.json'))
  const scripts = pkg.scripts ?? {}

  /** `test` 可以是 `pnpm run test:dot` 这样的别名，沿别名链看最终命令有没有预加载。 */
  function resolveCommand(name, seen = new Set()) {
    const command = scripts[name]
    if (command === undefined || seen.has(name)) return null
    const alias = command.match(/^pnpm (?:run )?([\w:-]+)$/)
    if (alias === null) return command
    seen.add(name)
    return resolveCommand(alias[1], seen)
  }

  for (const name of SCRIPTS) {
    if (scripts[name] === undefined) {
      problems.push(`package.json 缺 ${name} 脚本`)
      continue
    }
    const command = resolveCommand(name)
    if (command === null || !command.includes(PRELOAD)) {
      problems.push(`package.json 的 ${name} 没带 ${PRELOAD}`)
    }
  }

  const testDir = join(root, 'test')
  let files = []
  try {
    files = readdirSync(testDir).filter((name) => name.endsWith('.test.ts'))
  } catch (error) {
    console.error(`[check-jsdom-preload] 读不出 test/ 目录：${error.message}`)
    process.exit(1)
  }
  if (files.length === 0) {
    problems.push('test/ 下没有任何 *.test.ts')
  }

  for (const file of files) {
    const refs = moduleRefs(readOrFail(join(testDir, file), `test/${file}`))
    let jsdomAt = -1
    let reactAt = -1
    for (const ref of refs) {
      if (ref.specifier === './jsdom.ts' && jsdomAt === -1) jsdomAt = ref.line
      if (isReact(ref.specifier) && reactAt === -1) reactAt = ref.line
    }
    if (reactAt === -1) continue
    if (jsdomAt === -1) {
      problems.push(`test/${file} import 了 react/react-dom，但没 import './jsdom.ts'`)
      continue
    }
    if (jsdomAt > reactAt) {
      problems.push(
        `test/${file} 的 './jsdom.ts' 在第 ${jsdomAt} 行，晚于 react/react-dom 的第 ${reactAt} 行`,
      )
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-jsdom-preload] ${problem}`)
    console.error(
      '[check-jsdom-preload] jsdom 全局必须早于 react-dom 求值，否则 React 退回 IE9 polyfill、测试仍绿只是刷噪音。',
    )
    process.exit(1)
  }

  console.log(
    `[check-jsdom-preload] 五条测试命令都预加载 test/jsdom.ts；${files.length} 个测试文件里 import react/react-dom 的，jsdom 均在前`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-jsdom-preload] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
