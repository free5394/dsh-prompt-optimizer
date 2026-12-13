#!/usr/bin/env node
/**
 * 校验 `src/client/styles.ts` 是否符合 `docs/spec/06-ui.md` §8 的样式硬约束。
 *
 * §8 三条硬约束里，「不 require 宿主 Client 包」由 oxlint 的 `no-restricted-imports`
 * 管，「深色/浅色两套样式」没有可判定的形态，剩下两条是纯机械判定，却一直没有检查：
 *
 * - 禁止硬编码十六进制色值（`#fff`、`#1a2b3c` 这类）。
 * - 动画时长 ≤ 150 ms，仅用于淡入淡出与按钮回显。
 *
 * 为什么会漏：样式以模板字符串内联在 `STYLES` 常量里，Prettier、`.editorconfig`、
 * oxlint 都不进模板字符串文本——与 `check-styles-indent.mjs` 补的那个缺口同源。
 * 实测：给折叠箭头加 `transition: transform 120ms ease`，`verify:full` 全绿，
 * Spec 轴评审翻到 06 §8 才判为规格外动画。
 *
 * 判定口径：
 * - 声明按 `;` / `{` / `}` 切开（字符串与注释里的分隔符不算），每条取 `属性: 值`。
 * - 颜色：属性属于 `COLOR_PROPERTIES` 时，值里出现十六进制色值即报；其它属性
 *   （`content`、`src` 等）不查，避免把 `url(#mask)` 这类误判成颜色。
 * - 动画：`transition` / `transition-*` / `animation` / `animation-*` 属性，值按逗号分项，
 *   每项里第一个非关键字词（`opacity`、`background`、`color`）必须是淡入淡出或按钮
 *   回显的属性名；`animation` / `animation-name` 只允许关键帧名 `fade`。（`transform`
 *   旋转位移不算淡入淡出，2026-12 评审已就此判过一次规格外。）时长取最大那一段，
 *   > 150 ms 报。`transition-duration` 这类只查值的长写跳过属性名检查。
 * - 含 `${...}` 的行由拼接决定，静态判不了，逐行跳过并计数，不让一行插值废掉整份检查。
 * - 找不到 `const STYLES = \`` 锚点时直接报错——那是检查已经断开，不能当成放行。
 *
 * 不覆盖：其它文件里的内联样式、宿主主题 token 之外的颜色写法（`rgb()` 等，规格只说
 * 十六进制，但真写了再补）。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readStyleLines } from './styles-source.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const fileArgIndex = process.argv.indexOf('--file')
const filePath =
  fileArgIndex > -1 && process.argv[fileArgIndex + 1]
    ? resolve(process.cwd(), process.argv[fileArgIndex + 1])
    : join(repoRoot, 'src/client/styles.ts')

const MAX_ANIMATION_MS = 150
const COLOR_PROPERTIES =
  /^(?:color|background|background-color|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?|box-shadow|text-shadow|fill|stroke|caret-color|text-decoration-color|accent-color)$/

/**
 * 允许被动画的属性名；按最长前缀匹配（`background` 覆盖 `background-color`）。
 *
 * §8 的许可范围：淡入淡出（opacity）、按钮回显（background / border-color / color）、
 * 卡片高度过渡（height，06-ui §12「输入框高度变化」与 §8 的显式豁免）。
 */
const ANIMATED_PROPERTIES = ['opacity', 'background', 'border-color', 'color', 'height']

/** `animation` 只允许淡入淡出。 */
const ANIMATION_NAMES = ['fade']

/**
 * 简写里除属性名外的关键字：缓动、迭代方向、填充模式与播放状态。
 *
 * 只按「是不是关键字」筛，比按「像不像数字」筛稳：`120ms`、`0.2s`、`.15s` 都不是
 * 关键字，而 `ease`、`infinite`、`both` 这些即使写成缓动值也不该被当成属性名。
 * `cubic-bezier(...)` / `steps(...)` 自带逗号，会先被函数剥离再分项，不会漏到这里。
 */
const KEYWORDS = new Set([
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'linear',
  'step-start',
  'step-end',
  'infinite',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'none',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
])

/**
 * 抹掉字符串字面量与注释，只留下参与结构判定的字符。
 *
 * 分隔符（`;` `{` `}`）在字符串里不算分隔符，`content: ";"` 不能把一条声明劈成两条。
 * 抹掉的字符替换成等长空格，长度与列号保持不变，报错时能指回原位置。
 * 连续空白压成一个空格，免得 `var(--x, )` 这类回退留出空 token。
 */
function stripNoise(text) {
  let cleaned = ''
  let quote = ''
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quote !== '') {
      if (char === '\\') {
        cleaned += '  '
        i += 1
        continue
      }
      if (char === quote) quote = ''
      cleaned += ' '
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      cleaned += ' '
      continue
    }
    if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end < 0 ? text.length : end + 2
      cleaned += ' '.repeat(stop - i)
      i = stop - 1
      continue
    }
    cleaned += char
  }
  return cleaned.replace(/\s+/g, ' ')
}

/**
 * 把一段 CSS 正文切成声明，保留每条声明的起始行号。
 *
 * 以 `;`、`{`、`}` 为边界切段，段落在块内（深度 ≥ 1）且形如 `属性: 值` 才算声明：
 * 选择器行看着也像 `属性: 值`，只看冒号会把 `.dsh-po-details > summary` 当成声明。
 * 选择器跨多行时，声明要等 `{` 之后才成立；行号取该段第一行非空文字所在行。
 */
function declarations(css) {
  const result = []
  let depth = 0
  let chunk = ''
  let chunkLine = 0
  for (const { line, text } of css) {
    if (text.includes('${')) continue
    const cleaned = stripNoise(text)
    for (let i = 0; i <= cleaned.length; i += 1) {
      const char = i === cleaned.length ? '\n' : cleaned[i]
      if (char === '{' || char === '}' || char === ';' || char === '\n') {
        if (depth > 0 && chunk.trim() !== '' && chunk.includes(':')) {
          result.push({ line: chunkLine, text: chunk })
        }
        chunk = ''
        chunkLine = 0
        if (char === '{') depth += 1
        else if (char === '}') depth = Math.max(0, depth - 1)
        continue
      }
      if (chunkLine === 0 && char.trim() !== '') chunkLine = line
      chunk += char
    }
  }
  return result
}

function splitDeclaration(text) {
  // 值里常有 `var(--dsw-alias-…)` 这类带冒号的可选回退，属性名只在第一个冒号之前。
  const index = text.search(/:\s/)
  if (index < 0) return undefined
  return { property: text.slice(0, index).trim(), value: text.slice(index + 1).trim() }
}

function longestPrefixHit(value, allowed) {
  let hit = ''
  for (const item of allowed) {
    if (value.startsWith(item) && item.length > hit.length) hit = item
  }
  return hit === '' ? undefined : hit
}

/** 把逗号函数里的逗号抹成空格：`cubic-bezier(0.4,0,0.2,1)` 是一个值，不是一个分项。 */
function stripFunctionCommas(text) {
  let out = ''
  let depth = 0
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth = Math.max(0, depth - 1)
    out += depth > 0 && char === ',' ? ' ' : char
  }
  return out
}

/** 取一段值里最大的时长，毫秒。`0.2s`、`120ms`、`.15s` 都认得。 */
function maxDurationMs(value) {
  let max = 0
  for (const match of value.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
    const ms = Number(match[1]) * (match[2] === 's' ? 1000 : 1)
    if (ms > max) max = ms
  }
  return max
}

/** `animation` / `animation-name` 只看关键帧名，其余动画属性看属性名。 */
const byKeyframesOnly = /^animation(?:-name)?$/

function main() {
  let source
  try {
    source = readFileSync(filePath, 'utf8')
  } catch (error) {
    console.error(`[check-styles-spec] 读不出 ${filePath}：${error.message}`)
    process.exit(1)
  }

  const css = readStyleLines(source, 'check-styles-spec')

  const problems = []
  let checked = 0
  for (const { line, text } of declarations(css)) {
    const declaration = splitDeclaration(text)
    if (declaration === undefined) continue
    const { property, value } = declaration
    checked += 1

    if (COLOR_PROPERTIES.test(property) && /#[0-9a-fA-F]{3,8}\b/.test(value)) {
      problems.push(`第 ${line} 行硬编码色值：${property}: ${value}（改用 --dsw-alias-* token）`)
      continue
    }

    if (!/^(?:transition|animation)(?:-|$)/.test(property)) continue

    // 简写里既有属性名也有属性值，按逗号分项逐个判；长写属于只查值的那几项。
    const valueOnly = /^transition-(?:duration|delay|timing-function)$/.test(property)
    for (const item of stripFunctionCommas(value).split(',')) {
      const part = item.trim()
      if (part === '') continue
      if (!valueOnly) {
        // 关键字（ease/linear/infinite/…）不是被动画的属性名，挑第一个像属性名的词。
        const name =
          part
            .split(/[\s,]+/)
            .map((token) => token.trim())
            .find((token) => token !== '' && !KEYWORDS.has(token)) ?? ''
        const allowed = byKeyframesOnly.test(property)
          ? longestPrefixHit(name, ANIMATION_NAMES)
          : longestPrefixHit(name, ANIMATED_PROPERTIES)
        if (allowed === undefined) {
          problems.push(
            `第 ${line} 行 ${property}: ${value} 含白名单外的 ${name || '（空）'}` +
              '（§8 动画仅用于淡入淡出与按钮回显）',
          )
        }
      }
      const duration = maxDurationMs(part)
      if (duration > MAX_ANIMATION_MS) {
        problems.push(
          `第 ${line} 行动画时长 ${duration}ms 超过 ${MAX_ANIMATION_MS}ms：${property}: ${value}`,
        )
      }
    }
  }

  if (problems.length > 0) {
    for (const problem of problems) console.error(`[check-styles-spec] ${problem}`)
    console.error('[check-styles-spec] 见 docs/spec/06-ui.md §8「样式约束」。')
    process.exit(1)
  }

  console.log(
    `[check-styles-spec] ${checked} 条 CSS 声明符合 06 §8（无硬编码色值、动画类型与时长合规）`,
  )
}

try {
  main()
} catch (error) {
  console.error(`[check-styles-spec] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
