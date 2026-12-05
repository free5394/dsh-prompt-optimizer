#!/usr/bin/env node
/**
 * 校验 `src/client/styles.ts` 里的 CSS 模板字符串缩进。
 *
 * 样式以模板字符串的形式内联在 `STYLES` 常量里，Prettier 不进入模板字符串文本，
 * `.editorconfig` 的 `indent_size = 2` 对它同样不生效——缩进规则在这里是**静默
 * 失效**的，只能靠人工评审发现。实测过：新增的 `.dsh-po-btn--text` 块写成 4/6
 * 空格，`pnpm run verify` 全绿，standards 评审才抓出来。
 *
 * 判定：CSS 行只允许 0 或 2 空格的前导缩进。理由是本文件的样式表是平铺的
 * （没有 `@media` / `@supports` / `@container` 嵌套块），二层深度的缩进在当前
 * 结构里没有合法用途。一旦出现嵌套块，`indent_size = 2` 的正常语义会让声明落在
 * 4 空格上，本检查会误报——所以只跳过 at-rule 块内的行，块外继续检查，绝不能让
 * 一行 `@media` 把整份文件的缩进检查全部关掉。
 *
 * 不覆盖：含 `${...}` 的行（缩进由拼接决定，逐行跳过并计数，不让一行插值废掉整份
 * 检查）、其它文件里的内联样式。找不到 `const STYLES = \`` 锚点时直接报错——那是
 * 检查已经断开，不能当成「没有问题」放行。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fileArgIndex = process.argv.indexOf('--file')
const filePath =
  fileArgIndex > -1 && process.argv[fileArgIndex + 1]
    ? resolve(process.cwd(), process.argv[fileArgIndex + 1])
    : join(repoRoot, 'src/client/styles.ts')

const INDENT = '  '
const NESTED_AT_RULE = /@(media|supports|container|layer)\b/

/** 取出 `STYLES = \`...\`` 的正文，附带每行在源文件里的行号。 */
function extractCss(source) {
  const lines = source.split('\n')
  const start = lines.findIndex((line) => /const STYLES = `/.test(line))
  if (start === -1) return undefined
  const body = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '`') break
    body.push({ line: i + 1, text: lines[i] })
  }
  return body
}

function leadingSpaces(text) {
  return text.length - text.trimStart().length
}

/**
 * 统计一行里真正参与嵌套的花括号，忽略字符串与注释。
 *
 * `content: "{"` 这类字面量会把朴素计数带偏，深度一旦回不到 0，后续顶层行
 * 会被当成 at-rule 块内静默跳过——正是本次要消除的失效模式。
 */
function braceDelta(text) {
  let cleaned = ''
  let quote = ''
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quote !== '') {
      if (char === '\\') i += 1
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end < 0) break
      i = end + 1
      continue
    }
    cleaned += char
  }
  return (cleaned.match(/\{/g) ?? []).length - (cleaned.match(/\}/g) ?? []).length
}

function main() {
  let source
  try {
    source = readFileSync(filePath, 'utf8')
  } catch (error) {
    console.error(`[check-styles-indent] 读不出 ${filePath}：${error.message}`)
    process.exit(1)
  }

  const css = extractCss(source)
  if (css === undefined) {
    console.error(
      `[check-styles-indent] ${filePath} 里没有找到 \`const STYLES = \\\`\` 模板：` +
        '文件结构变了，这条检查已经断开，先修锚点再提交',
    )
    process.exit(1)
  }
  const problems = []
  let interpolated = 0
  let atRuleDepth = 0
  let skippedAtRule = 0
  for (const { line, text } of css) {
    // at-rule 嵌套块按 indent_size=2 的正常语义会落在 4 空格上，只跳过块内行，
    // 不能让一行 @media 把整份文件的缩进检查全部关掉。
    if (atRuleDepth > 0) {
      atRuleDepth = Math.max(0, atRuleDepth + braceDelta(text))
      skippedAtRule += 1
      continue
    }
    if (NESTED_AT_RULE.test(text)) {
      atRuleDepth = Math.max(0, braceDelta(text))
      skippedAtRule += 1
      continue
    }
    // 插值行的缩进由拼接决定，静态判不了；只跳过这一行，别让一行插值废掉整份检查。
    if (text.includes('${')) {
      interpolated += 1
      continue
    }
    if (text.trim() === '') continue
    const indent = leadingSpaces(text)
    if (indent === 0 || indent === INDENT.length) continue
    problems.push(`第 ${line} 行缩进 ${indent} 空格：${text.trim().slice(0, 48)}`)
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-styles-indent] ${problem}`)
    console.error(
      `[check-styles-indent] STYLES 只用 0 或 ${INDENT.length} 空格缩进` +
        '（模板字符串不受 Prettier 与 .editorconfig 约束，这条检查补那个缺口）。',
    )
    process.exit(1)
  }

  console.log(
    `[check-styles-indent] ${css.length} 行 CSS 缩进符合 0/${INDENT.length} 空格` +
      (interpolated > 0 ? `（跳过 ${interpolated} 行含插值的内容）` : '') +
      (skippedAtRule > 0 ? `（跳过 ${skippedAtRule} 行 at-rule 嵌套块）` : ''),
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-styles-indent] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
