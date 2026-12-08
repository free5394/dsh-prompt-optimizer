#!/usr/bin/env node
/**
 * 守住探针注入路由的匹配面。
 *
 * Playwright 的 `page.route(pattern, handler)` 只在 pattern 是 URL、glob 或谓词时命中。
 * 传一个裸路径（`/dsh-prompt-optimizer/optimize`）不会报错，也不会拦截任何请求——探针
 * 照样跑完、证据照样写盘，只是「注入的失败」从没出现，看起来全绿。这种假绿只能靠
 * 比对真实响应与预期响应发现，成本极高。
 *
 * 所以这里把「路由 pattern 必须是 URL 或以 `**` 开头的 glob」钉成门禁：
 *
 * 1. 直接写在 `page.route(...)` 里的字符串字面量必须合规；
 * 2. 传变量时，解析同文件里 `const NAME = '字面量'` 的定义再判——`OPTIMIZE_PATH`
 *    这种写法正是踩过的坑。
 *
 * 谓词、正则、函数调用不在静态判定范围，直接跳过（它们本来就不会退化成裸路径匹配）。
 * 只扫 `scripts/ui-*.mjs`，其余脚本不碰浏览器路由。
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

const scriptDir = join(root, 'scripts')

/** 合规：绝对 URL、以 `**` 开头，或含任意 `*` 的通配符。 */
function isMatchable(pattern) {
  return pattern.startsWith('**') || /^https?:\/\//.test(pattern) || pattern.includes('*')
}

const CONSTANT = /^\s*(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`]*)\2/
const ROUTE = /page\.(?:route|unroute)\(\s*(?:(['"`])([^'"`]*)\1|([A-Za-z_$][\w$]*))/

function main() {
  let files = []
  try {
    files = readdirSync(scriptDir).filter((name) => /^ui-.*\.mjs$/.test(name))
  } catch (error) {
    console.error(`[check-probe-route] 读不出 scripts/：${error.message}`)
    process.exit(1)
  }

  const problems = []
  let routes = 0

  for (const file of files) {
    const lines = readFileSync(join(scriptDir, file), 'utf8').split('\n')
    const constants = new Map()
    for (const line of lines) {
      const match = line.match(CONSTANT)
      if (match !== null) constants.set(match[1], match[3])
    }

    lines.forEach((line, index) => {
      const match = line.match(ROUTE)
      if (match === null) return
      routes += 1

      const literal = match[2]
      const name = match[3]
      const pattern = literal !== undefined ? literal : constants.get(name)
      if (pattern === undefined) return
      if (isMatchable(pattern)) return

      problems.push(`${file}:${index + 1} 路由 pattern 是裸路径，不会拦截任何请求：${pattern}`)
    })
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-probe-route] ${problem}`)
    console.error(
      '[check-probe-route] page.route 只认 URL、glob 或谓词；裸路径会静默不命中，探针假绿。改成 `**/…` 或以 http(s):// 开头的地址。',
    )
    process.exit(1)
  }

  console.log(
    `[check-probe-route] ${files.length} 个探针脚本里 ${routes} 处 page.route 均用通配符或 URL`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-probe-route] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
