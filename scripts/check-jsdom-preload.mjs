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
 * 1. `package.json` 里 `test` / `test:one` / `test:list` / `test:dot` 四条命令都必须带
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
  rootArgIndex === -1 || !process.argv[rootArgIndex + 1]
    ? repoRoot
    : resolve(process.cwd(), process.argv[rootArgIndex + 1])

const PRELOAD = '--import ./test/jsdom.ts'
const SCRIPTS = ['test', 'test:one', 'test:list', 'test:dot']

function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    console.error(`[check-jsdom-preload] 读不出 ${label}：${error.message}`)
    process.exit(1)
  }
}

/** 取 `from 'xxx'` 里的模块名。 */
function moduleName(line) {
  const match = line.match(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/)
  return match === null ? null : match[1]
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
    const lines = readOrFail(join(testDir, file), `test/${file}`).split(/\r?\n/)
    let jsdomAt = -1
    let reactAt = -1
    for (let i = 0; i < lines.length; i++) {
      const name = moduleName(lines[i])
      if (name === null) continue
      if (name === './jsdom.ts' && jsdomAt === -1) jsdomAt = i
      if ((name === 'react' || name.startsWith('react-dom')) && reactAt === -1) reactAt = i
    }
    if (reactAt === -1) continue
    if (jsdomAt === -1) {
      problems.push(`test/${file} import 了 react/react-dom，但没 import './jsdom.ts'`)
      continue
    }
    if (jsdomAt > reactAt) {
      problems.push(
        `test/${file} 的 './jsdom.ts' 在第 ${jsdomAt + 1} 行，晚于 react/react-dom 的第 ${reactAt + 1} 行`,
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
    `[check-jsdom-preload] 四条测试命令都预加载 test/jsdom.ts；${files.length} 个测试文件里 import react/react-dom 的，jsdom 均在前`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-jsdom-preload] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
