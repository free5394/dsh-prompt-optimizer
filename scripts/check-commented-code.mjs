#!/usr/bin/env node
/**
 * 守住「块注释里不许留代码碎屑」。
 *
 * 注释里的语句残片对每一层门禁都是**惰性**的：tsc 不编译它、oxlint 不分析它、
 * prettier 只按文本折行，`verify:full` 全绿。2026-12-08 实测：一次误删把四行
 * 测试残片（断言调用行、孤立的 `})` 行）留在 `test/card-render.test.ts` 顶上，
 * 六层门禁全部放过，最后是评审人眼发现。
 *
 * 所以这条只在**块注释**里认四种「代码形态」标记：
 *
 * 1. 断言调用：`assert` 后面紧跟点号的成员访问
 * 2. 断言入口：`expect` 后面紧跟左括号
 * 3. 箭头函数：等号与大于号连写
 * 4. 只由 `})` / `});` 构成的收尾行
 *
 * 散文很难自然写出这四种，误报面因此很窄；宁可少认几种，也不要让守卫在正常
 * 注释上连声报错。真要在注释里举例，行尾写 `check-commented-code: allow`。
 *
 * 已知盲区全在「漏认」一侧，不在「误报」一侧：
 * - 字符串里的块注释起点不做字面量判定，可能把起点认偏；
 * - 正则字面量里出现奇数个引号（`const re = [/]` 这类写法）会让引号状态不闭合，
 *   其后同类行被整段跳过。JS 里正则与除号同形，手写扫描器判不出来，这侧靠评审兜底；
 * - `//` 行注释里的同类残片不管——行注释短暂、review 时一眼可见，块注释才是会被整段跳读的地方。
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const rootArgIndex = process.argv.indexOf('--root')
const root =
  rootArgIndex > -1 && process.argv[rootArgIndex + 1]
    ? resolve(process.cwd(), process.argv[rootArgIndex + 1])
    : repoRoot

const SCOPES = ['src', 'test', 'scripts']
const EXTENSIONS = new Set(['.ts', '.tsx', '.mjs', '.cjs'])
const ALLOW = /check-commented-code:\s*allow\s*$/

const SIGNATURES = [
  { label: '断言调用', pattern: /\bassert\s*\./ },
  { label: 'expect(', pattern: /\bexpect\s*\(/ },
  { label: '箭头函数', pattern: /=>/ },
  { label: '孤立收尾括号', pattern: /^\s*\}\);?\s*$/ },
]

/** 递归收集扫描范围里的源码文件；跳过依赖目录与点目录。根目录不可读时往上抛，别静默放行。 */
function collect(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(path, out)
      continue
    }
    if (EXTENSIONS.has(extname(entry.name))) out.push(path)
  }
  return out
}

/**
 * 手写扫描器：只认 `'`、`"`、`` ` `` 三种字符串字面量与两种注释，够本仓库用法。
 * 返回块注释列表，每项带起始行号与逐行文本。
 *
 * 字符串里出现 `/*` 会被当成注释开头——这是已知且被接受的误判面：真出现时
 * 只看一眼报错行是不是字符串即可，不会静默放过残片。
 */
function blockComments(text) {
  const blocks = []
  let index = 0
  let line = 1
  let quote = null
  let block = null
  while (index < text.length) {
    const char = text[index]
    const next = text[index + 1]
    if (char === '\n') {
      line += 1
      if (block !== null) block.lines.push('')
      index += 1
      continue
    }
    if (block !== null) {
      if (char === '*' && next === '/') {
        blocks.push(block)
        block = null
        index += 2
        continue
      }
      block.lines[block.lines.length - 1] += char
      index += 1
      continue
    }
    if (quote !== null) {
      if (char === '\\') {
        index += 2
        continue
      }
      if (char === quote) quote = null
      index += 1
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      index += 1
      continue
    }
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', index)
      index = end === -1 ? text.length : end
      continue
    }
    if (char === '/' && next === '*') {
      block = { line, lines: [''] }
      index += 2
      continue
    }
    index += 1
  }
  return blocks
}

function main() {
  const problems = []
  let scanned = 0
  let comments = 0

  for (const scope of SCOPES) {
    let files
    try {
      files = collect(join(root, scope))
    } catch (error) {
      // 扫描根消失或改名时不能静默缩面：这条门禁的全部价值就是「扫过」这两个字。
      problems.push(`扫描根 ${scope}/ 读不出来（${error.message}）`)
      continue
    }
    for (const path of files) {
      scanned += 1
      let text
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        problems.push(`读不出 ${relative(root, path)}：${error.message}`)
        continue
      }
      for (const block of blockComments(text)) {
        comments += 1
        block.lines.forEach((content, offset) => {
          if (ALLOW.test(content)) return
          const hit = SIGNATURES.find((signature) => signature.pattern.test(content))
          if (hit === undefined) return
          const where = `${relative(root, path).split('\\').join('/')}:${block.line + offset}`
          problems.push(`${where} 块注释里有${hit.label}：${content.trim()}`)
        })
      }
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-commented-code] ${problem}`)
    console.error(
      '[check-commented-code] 块注释里的代码碎屑对 tsc/oxlint/prettier 都是惰性的，只能靠这条拦。删掉残片，或在行尾写 `check-commented-code: allow` 说明为何保留。',
    )
    process.exit(1)
  }

  console.log(`[check-commented-code] ${scanned} 个源码文件的 ${comments} 处块注释里没有代码碎屑`)
}

try {
  main()
} catch (error) {
  console.error(`[check-commented-code] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
