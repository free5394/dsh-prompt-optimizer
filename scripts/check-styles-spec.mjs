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
 *   回显的属性名；`animation` / `animation-name` 只允许关键帧名 `fade` 与
 *   `dsh-po-status-fade`。（`transform`
 *   旋转位移不算淡入淡出，2026-12 评审已就此判过一次规格外。）时长取最大那一段，
 *   > 150 ms 报。`transition-duration` 这类只查值的长写跳过属性名检查。
 * - 含 `${...}` 的行由拼接决定，静态判不了，逐行跳过并计数，不让一行插值废掉整份检查。
 * - 找不到 `const STYLES = \`` 锚点时直接报错——那是检查已经断开，不能当成放行。
 *
 * 已知特性（2026-12-23 记）：浏览器会把 `0.5px` 发丝描边按设备像素取整——Chromium 下
 * `getComputedStyle(...).borderTopWidth` 对声明 0.5px 的元素常返回 `1px`，真实宿主探针
 * 曾因此把新加的设置卡断言假红（修复 `fb1bb58` / `e233409`：探针回读样式表声明值
 * `declaredBorder`，断言接受「计算 1px 但声明 0.5px」）。
 * 本门禁只查 STYLES 里的声明文本，不受取整影响；但任何「边框宽度 == 0.5px」的探针断言
 * 必须同时读声明值与计算值，不能只读 `getComputedStyle`。之后若有人看到 1px 就改回
 * 1px 声明来凑断言，会把发丝描边改粗——这里记一笔防止踩。
 *
 * 第四条约束（2026-12-13 补）：§8 给 `height` 过渡开了例外，同一句里也要求
 * `prefers-reduced-motion: reduce` 下不加过渡。例外条款写在规格里、守卫却没跟上，
 * 就是「规格登记了例外、门禁当没看见」——删掉整个 reduce 块，`verify:full` 曾经全绿。
 * 判定：出现 `transition: height …` 的选择器，必须在
 * `@media (prefers-reduced-motion: reduce)` 块内对**同一选择器**把过渡时长归零
 * （`transition-duration: 0s`、`transition: height 0s`、`transition: none` 均可）。
 * 只比「reduce 块里有没有任何归零声明」会放过「归零了 opacity 却留着 height」。
 *
 * 不覆盖：其它文件里的内联样式、宿主主题 token 之外的颜色写法（`rgb()` 等，规格只说
 * 十六进制，但真写了再补）。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { readStyleLines } from './styles-source.mjs'
import { abort, failProblems, fileFromArgv, repoRootFromHere, runMain } from './check-lib.mjs'

const repoRoot = repoRootFromHere()
const filePath = fileFromArgv(join(repoRoot, 'src/client/styles.ts'))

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
const ANIMATION_NAMES = ['fade', 'dsh-po-status-fade']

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
 * 把一段 CSS 正文切成声明，保留每条声明的起始行号与外层选择器/at-rule 栈。
 *
 * 以 `;`、`{`、`}`、换行为边界切段，段落在块内（栈非空）且形如 `属性: 值` 才算声明：
 * 选择器行看着也像 `属性: 值`，只看冒号会把 `.dsh-po-details > summary` 当成声明。
 * 选择器跨多行时，声明要等 `{` 之后才成立；行号取该段第一行非空文字所在行。
 *
 * `preludes` 是外层块的前导文本栈（由外到内），选择器与 `@media` 条件都在里面——
 * reduce-motion 例外判定需要知道「这条 `transition-duration: 0s` 在哪个媒体查询下、
 * 作用于哪个选择器」，只留行号判不出来。
 */
function declarations(css) {
  const result = []
  const stack = []
  let chunk = ''
  let chunkLine = 0
  for (const { line, text } of css) {
    if (text.includes('${')) continue
    const cleaned = stripNoise(text)
    for (let i = 0; i <= cleaned.length; i += 1) {
      const char = i === cleaned.length ? '\n' : cleaned[i]
      if (char === '{') {
        stack.push(chunk.trim())
        chunk = ''
        chunkLine = 0
        continue
      }
      if (char === '}') {
        stack.pop()
        chunk = ''
        chunkLine = 0
        continue
      }
      if (char === ';' || char === '\n') {
        const body = chunk.trim()
        if (stack.length > 0 && body !== '' && body.includes(':')) {
          result.push({ line: chunkLine, text: body, preludes: [...stack] })
        }
        chunk = ''
        chunkLine = 0
        continue
      }
      if (chunkLine === 0 && char.trim() !== '') chunkLine = line
      chunk += char
    }
  }
  return result
}

/** 声明所属的选择器：preludes 里最内层那条非 at-rule 前导文本。 */
function selectorOf(preludes) {
  for (let i = preludes.length - 1; i >= 0; i -= 1) {
    if (!preludes[i].startsWith('@')) return preludes[i]
  }
  return ''
}

/**
 * 选择器列表的各分项：`.a, .b` 是两条规则，不是一条叫 `.a, .b` 的规则。
 *
 * 不拆会把「`.a, .b { transition: height … }` 配 reduce 内分写 `.a{}` / `.b{}`」
 * 判成没有兜底——逗号选择器在真实样式里很常见，误红比漏判更伤门禁可信度。
 */
function selectorsOf(preludes) {
  return selectorOf(preludes)
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

/** 声明是否落在 `@media (prefers-reduced-motion: reduce)` 块内。 */
function underReducedMotion(preludes) {
  return preludes.some(
    (one) => one.startsWith('@media') && /prefers-reduced-motion\s*:\s*reduce/.test(one),
  )
}

/** 值的所有时长都是 0，或整段就是 `none`——两种写法都等于「没有动画」。 */
function isZeroDuration(value) {
  const trimmed = value.trim()
  if (trimmed === 'none') return true
  const durations = [...trimmed.matchAll(/(\d*\.?\d+)(ms|s)\b/g)]
  return durations.length > 0 && durations.every((match) => Number(match[1]) === 0)
}

/** 单个 token 是不是时长：`120ms`、`0s`、`.15s`。时长不是被动画的属性名。 */
function isDurationToken(token) {
  return /^\d*\.?\d+(?:ms|s)$/.test(token)
}

/**
 * 简写项里第一个「像属性名」的 token。
 *
 * 跳过缓动/方向/填充这类关键字，也跳过时长——`transition: 0s` 是合法写法（只给时长、
 * 属性取默认 `all`），把 `0s` 当属性名会同时误报白名单与漏记 reduce 兜底。
 */
function firstPropertyToken(item) {
  const tokens = item
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter((token) => token !== '' && !KEYWORDS.has(token) && !isDurationToken(token))
  return tokens[0] ?? ''
}

/** 值按逗号分项（函数内的逗号不算）。 */
function splitItems(value) {
  return stripFunctionCommas(value)
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

/**
 * 一组 transition 声明是否在动 `height`。
 *
 * 长短写必须合看：`transition-property: height` 配 `transition-duration: 120ms`
 * 与 `transition: height 120ms` 是同一件事，只认简写等于给长写开后门。
 * 时长为 0（含未写、默认 0s）不算在动，也就不需要 reduce 兜底。
 *
 * 时长必须和「被动画的属性」绑在同一项上：`transition: opacity 200ms, height 0ms` 里
 * 200ms 属于 opacity，height 仍是 0——不能因为整条规则里存在一个非零时长，就把 height
 * 也算成在动，那样会把合法的写法误判成缺 reduce 兜底。
 */
function animatesHeight(decls) {
  const shorthand = []
  const propList = []
  const durationList = []
  let hasPropertyDecl = false
  let hasDurationDecl = false
  for (const { property, value } of decls) {
    const items = splitItems(value)
    if (property === 'transition-duration') {
      hasDurationDecl = true
      for (const item of items) durationList.push(maxDurationMs(item))
      continue
    }
    if (property === 'transition-property') {
      hasPropertyDecl = true
      for (const item of items) propList.push(item)
      continue
    }
    if (property !== 'transition') continue
    for (const item of items) {
      if (item === 'none') continue
      shorthand.push({ name: firstPropertyToken(item), ms: maxDurationMs(item) })
    }
  }
  const pairs = [...shorthand]
  if (hasPropertyDecl || hasDurationDecl) {
    // 长写：属性表与时长表按 CSS 规则循环配对；只写时长时属性取初始值 all。
    const props = hasPropertyDecl ? propList : ['all']
    const durations = hasDurationDecl ? durationList : [0]
    props.forEach((name, index) => {
      pairs.push({ name, ms: durations[index % durations.length] ?? 0 })
    })
  }
  const isHeight = (name) => name === 'height' || name === 'all'
  return pairs.some((pair) => isHeight(pair.name) && pair.ms > 0)
}

/**
 * 一组 reduce 块内的 transition 声明是否把 `height` 的过渡归零。
 *
 * 三种合法写法都要认：`transition-duration: 0s`（全部属性）、`transition: height 0s`
 * （该属性）、`transition-property: height` + `transition-duration: 0s`（分开写）。
 * 只比「reduce 块里有没有任何归零」会放过 `transition: opacity 0s` 这种
 * 「归零了别的属性却留着 height」——那正是这条例外最容易写坏的样子。
 */
function coversHeight(decls) {
  if (decls === undefined) return false
  let zeroAll = false
  let durationZero = false
  let hasPropertyDecl = false
  const zeroProps = new Set()
  const declaredProps = new Set()
  for (const { property, value } of decls) {
    const items = splitItems(value)
    if (property === 'transition-duration') {
      if (items.length > 0 && items.every((one) => isZeroDuration(one))) durationZero = true
      continue
    }
    if (property === 'transition-property') {
      hasPropertyDecl = true
      for (const item of items) {
        if (item === 'none') zeroAll = true
        else declaredProps.add(item)
      }
      continue
    }
    if (property !== 'transition') continue
    if (items.length === 1 && items[0] === 'none') {
      zeroAll = true
      continue
    }
    for (const item of items) {
      if (!isZeroDuration(item)) continue
      const name = firstPropertyToken(item)
      if (name === '') zeroAll = true
      else zeroProps.add(name)
    }
  }
  if (zeroAll) return true
  if (zeroProps.has('height') || zeroProps.has('all')) return true
  // 只写 `transition-duration: 0s` 且没另写 `transition-property` 时，归零的是全部属性
  // （transition-property 的初始值就是 all），height 自然也在内。
  if (durationZero) {
    if (!hasPropertyDecl) return true
    return declaredProps.has('height') || declaredProps.has('all')
  }
  return false
}

function splitDeclaration(text) {
  // 值里常有 `var(--dsw-alias-…)` 这类带冒号的可选回退，属性名只在第一个冒号之前。
  // 选择器已经在 `{` 处被收进 preludes，不会走到这里，所以第一个冒号就是属性分隔符。
  const index = text.indexOf(':')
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
    abort(`[check-styles-spec] 读不出 ${filePath}：${error.message}`)
  }

  const css = readStyleLines(source, 'check-styles-spec')

  const problems = []
  const all = declarations(css)
  let checked = 0
  /** 选择器 → 首次出现 `height` 过渡的行号（不含 reduce 块内的声明）。 */
  const heightTransitions = new Map()
  /** 选择器 → 该选择器在 reduce 块内的 transition 声明。 */
  const reducedSelectors = new Map()

  /** 取某选择器（逗号已拆）在某个桶里的声明数组。 */
  function bucket(store, selector) {
    const existing = store.get(selector)
    if (existing !== undefined) return existing
    const created = []
    store.set(selector, created)
    return created
  }

  for (const { line, text, preludes } of all) {
    const declaration = splitDeclaration(text)
    if (declaration === undefined) continue
    const { property, value } = declaration
    checked += 1

    const reduced = underReducedMotion(preludes)
    if (reduced && /^transition(?:-|$)/.test(property)) {
      for (const selector of selectorsOf(preludes)) {
        bucket(reducedSelectors, selector).push({ property, value })
      }
    }

    if (COLOR_PROPERTIES.test(property) && /#[0-9a-fA-F]{3,8}\b/.test(value)) {
      problems.push(`第 ${line} 行硬编码色值：${property}: ${value}（改用 --dsw-alias-* token）`)
      continue
    }

    if (!/^(?:transition|animation)(?:-|$)/.test(property)) continue

    // 简写里既有属性名也有属性值，按逗号分项逐个判；长写属于只查值的那几项。
    const valueOnly = /^transition-(?:duration|delay|timing-function)$/.test(property)
    const items = splitItems(value)
    for (const part of items) {
      // `none` 是「关掉过渡/动画」，不是「动了一个叫 none 的属性」。
      if (part === 'none') continue
      if (!valueOnly) {
        // 关键字（ease/linear/infinite/…）与时长都不是被动画的属性名。
        const name = firstPropertyToken(part)
        const allowed = byKeyframesOnly.test(property)
          ? longestPrefixHit(name, ANIMATION_NAMES)
          : longestPrefixHit(name, ANIMATED_PROPERTIES)
        if (allowed === undefined) {
          problems.push(
            `第 ${line} 行 ${property}: ${value} 含白名单外的 ${name || '（空）'}` +
              '（§8 动画仅用于淡入淡出与按钮回显）',
          )
        }
        // 非零时长的 height 过渡要在 reduce 下归零，先按选择器攒起来。
        if (!reduced && longestPrefixHit(name, ['height']) !== undefined) {
          for (const selector of selectorsOf(preludes)) {
            if (selector !== '' && !heightTransitions.has(selector)) {
              heightTransitions.set(selector, line)
            }
          }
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

  // §8 的 height 例外自带 reduce 前提：开了高度过渡却没在 reduce 下归零，例外不成立。
  // 长短写要合看（`transition-property: height` + `transition-duration: 120ms` 同样算），
  // 归零也要落在 height 上（`transition: opacity 0s` 不算兜底）。
  const bySelector = new Map()
  for (const { line, text, preludes } of all) {
    const declaration = splitDeclaration(text)
    if (declaration === undefined) continue
    if (!/^transition(?:-|$)/.test(declaration.property)) continue
    if (underReducedMotion(preludes)) continue
    for (const selector of selectorsOf(preludes)) {
      if (selector === '') continue
      const entry = bySelector.get(selector) ?? { line, decls: [] }
      entry.decls.push(declaration)
      bySelector.set(selector, entry)
    }
  }
  for (const [selector, entry] of bySelector) {
    if (!animatesHeight(entry.decls)) continue
    if (coversHeight(reducedSelectors.get(selector))) continue
    const line = heightTransitions.get(selector) ?? entry.line
    problems.push(
      `第 ${line} 行 ${selector} 用了 height 过渡，但 ` +
        '`@media (prefers-reduced-motion: reduce)` 下没有把同一选择器的 height 过渡时长归零' +
        '（§8 例外要求 reduce 下不加过渡）',
    )
  }

  failProblems(problems, '[check-styles-spec] 见 docs/spec/06-ui.md §8「样式约束」。')

  console.log(
    `[check-styles-spec] ${checked} 条 CSS 声明符合 06 §8` +
      `（无硬编码色值、动画类型与时长合规、height 过渡有 reduce 兜底）`,
  )
}

runMain(main, 'check-styles-spec')
