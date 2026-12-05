#!/usr/bin/env node
/**
 * 校验宿主运行时包在四处声明保持一致。
 *
 * 起因（两次都只有评审才抓到，typecheck / lint / test 全放过去）：
 * 1. `src/server/tool-host.ts` 顶层 import 了 `@deepseek-ai/dsh-tools` 与
 *    `@deepseek-ai/dsh-error`，`package.json` 却把两者标成 optional peer——
 *    自相矛盾：缺包时应当加载即失败，而不是悄悄跑起来。
 * 2. `scripts/build.mjs` 的 `SERVER_EXTERNALS` 漏了这两个包，打包会把宿主代码
 *    打进去，拿到第二份定义，`instanceof HarnessError` 直接失效。
 *
 * 判定规则：只认「值导入」（`import type` 只影响编译期，不产生运行时依赖）。
 * 被值导入的 `@deepseek-ai/*` 必须同时满足：
 * - 出现在 `peerDependencies`，且没有在 `peerDependenciesMeta` 里标 `optional: true`；
 * - 出现在 `devDependencies`（本仓库装不上宿主包，类型与单测都要它）；
 * - 出现在 `scripts/build.mjs` 的 `SERVER_EXTERNALS`。
 *
 * 只查这一个方向。反方向不查，因为 `peerDependencies` 里可以有宿主契约声明
 * （如 `@deepseek-ai/dsh` 本身），它们由宿主提供、插件不直接 import，
 * 强制要 devDependency 只会把整个宿主装进开发环境。
 *
 * 不覆盖：
 * - 客户端 bundle 的 `CLIENT_EXTERNALS`——那份清单是宿主壳的 require
 *   白名单，与「是不是 peer」无关，由 04-api §5.4 的模块列表决定。
 * - 内联 `import { type X } from '@deepseek-ai/…'` 混写——只按 `import type` 整句
 *   识别类型导入；写成内联 `type` 修饰符的会被当成值导入（保守：宁可多要一份 peer）。
 * - 注释与字符串里的 `import`——用正则而非 AST，被注释掉的导入也会被算进来。
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const rootArgIndex = process.argv.indexOf('--root')
const repoRoot =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : resolve(scriptDir, '..')

/** 宿主命名空间；只在这个前缀下做一致性检查。 */
const HOST_SCOPE = '@deepseek-ai/'

/**
 * 值导入/值再导出的写法。`import type { X } from 'pkg'` 由 TYPE_IMPORT_PATTERN 单独吃掉；
 * `export type { X } from 'pkg'` 同理不计（编译期擦除，不产生运行时依赖）。
 */
const VALUE_IMPORT_PATTERNS = [
  /(?:^|[\s;{}])import\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"](@deepseek-ai\/[^'"]+)['"]/g,
  /\bimport\s*\(\s*['"](@deepseek-ai\/[^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"](@deepseek-ai\/[^'"]+)['"]\s*\)/g,
  /\bexport\s+(?!type\s)\{[^}]*\}\s*from\s*['"](@deepseek-ai\/[^'"]+)['"]/g,
  /\bexport\s*\*\s*(?:as\s+[\w$]+\s+)?from\s*['"](@deepseek-ai\/[^'"]+)['"]/g,
]

const TYPE_IMPORT_PATTERN =
  /(?:^|[\s;{}])import\s+type\s+(?:[^'"]*?\sfrom\s+)?['"](@deepseek-ai\/[^'"]+)['"]/g

/** 扫 src/ 下所有源码文件（跳过 node_modules）。 */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules') continue
      walk(full, out)
      continue
    }
    if (/\.(?:ts|tsx|mjs|js)$/.test(entry)) out.push(full)
  }
  return out
}

/** 把匹配位置换成「相对路径:行号」，报告里能直接点开。 */
function locate(repoRootPath, file, text, index) {
  const rel = relative(repoRootPath, file).replaceAll('\\', '/')
  const line = text.slice(0, index).split('\n').length
  return `${rel}:${line}`
}

/**
 * 收集 src/ 下的宿主包导入。
 * @returns {{ value: Map<string, string[]>, typeOnly: Map<string, string[]> }}
 */
function collectImports(repoRootPath) {
  const files = walk(join(repoRootPath, 'src'))
  const value = new Map()
  const typeOnly = new Map()

  for (const file of files) {
    const text = readFileSync(file, 'utf8')

    TYPE_IMPORT_PATTERN.lastIndex = 0
    let match
    while ((match = TYPE_IMPORT_PATTERN.exec(text)) !== null) {
      if (match[1].startsWith(HOST_SCOPE)) {
        addHit(typeOnly, match[1], locate(repoRootPath, file, text, match.index))
      }
    }

    for (const pattern of VALUE_IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      while ((match = pattern.exec(text)) !== null) {
        if (!match[1].startsWith(HOST_SCOPE)) continue
        // 子路径导入（@deepseek-ai/dsh-tools/x）按裸包名比对，否则永远查不到依赖声明。
        const pkg = match[1].split('/').slice(0, 2).join('/')
        addHit(value, pkg, locate(repoRootPath, file, text, match.index))
      }
    }
  }

  return { value, typeOnly }
}

function addHit(map, key, where) {
  const list = map.get(key)
  if (list) list.push(where)
  else map.set(key, [where])
}

/** 从 build.mjs 里读回 SERVER_EXTERNALS，避免脚本自己维护第二份清单。 */
function readServerExternals(repoRootPath) {
  const buildPath = join(repoRootPath, 'scripts', 'build.mjs')
  const text = readFileSync(buildPath, 'utf8')
  const block = /const SERVER_EXTERNALS\s*=\s*\[([\s\S]*?)\]/.exec(text)
  if (!block) throw new Error('scripts/build.mjs 里找不到 SERVER_EXTERNALS 数组')
  return new Set([...block[1].matchAll(/['"]([^'"]+)['"]/g)].map((item) => item[1]))
}

function main() {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const peers = pkg.peerDependencies ?? {}
  const peerMeta = pkg.peerDependenciesMeta ?? {}
  const devDeps = pkg.devDependencies ?? {}
  const externals = readServerExternals(repoRoot)
  const { value, typeOnly } = collectImports(repoRoot)

  const problems = []

  for (const [name, hits] of [...value].sort(([a], [b]) => a.localeCompare(b))) {
    const where = hits.join('、')

    if (!(name in peers)) {
      problems.push(`${name}（${where}）：值导入了但没写进 peerDependencies`)
    } else if (peerMeta[name]?.optional === true) {
      problems.push(
        `${name}（${where}）：值导入却标了 peerDependenciesMeta.optional——` +
          '缺包时应当在加载阶段失败，去掉 optional 标记',
      )
    }

    if (!(name in devDeps)) {
      problems.push(`${name}（${where}）：值导入了但不是 devDependency，本仓库装不上它`)
    }

    if (!externals.has(name)) {
      problems.push(
        `${name}（${where}）：不在 scripts/build.mjs 的 SERVER_EXTERNALS 里，` +
          '打包会带进第二份宿主代码',
      )
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-host-deps] ${problem}`)
    console.error(
      '[check-host-deps] 宿主包声明不一致，先修 package.json 或 scripts/build.mjs 再提交。',
    )
    process.exit(1)
  }

  const names = [...value.keys()].sort()
  console.log(
    `[check-host-deps] 值导入 ${names.length} 个宿主包，peer / devDependency / external 三处一致：` +
      `${names.join(', ') || '（无）'}` +
      `（另有 ${typeOnly.size} 个包仅类型导入，不要求 peer）`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-host-deps] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
