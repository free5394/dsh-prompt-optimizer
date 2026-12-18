#!/usr/bin/env node
/**
 * 从 `src/client/styles.ts` 的 `STYLES` 模板字符串里取出 CSS 行。
 *
 * 样式以模板字符串的形式内联在 `STYLES` 常量里，Prettier、`.editorconfig`、oxlint
 * 都不进入模板字符串文本——凡是「这条规则该管 CSS」却在模板字符串外做的检查，
 * 在这里都会静默失效。缩进（`check-styles-indent.mjs`）与 06 §8 的样式约束
 * （`check-styles-spec.mjs`）都要先切出这份正文，切法只该有一份实现：两边各写一套
 * 计数与边界，改一边漏一边，就又回到「检查看着在跑、其实断了」的老路上。
 *
 * 锚点找不到时抛错：那是检查已经断开，不能当成「没有问题」放行。
 */

import { abort } from './check-lib.mjs'

const STYLE_START = /const STYLES = `/
const BACKTICK = '`'

/**
 * 取出 `STYLES = \`...\`` 的正文，附带每行在源文件里的行号。
 *
 * 行号是 1 基的真实文件行号，报错时可以直接指回去。
 */
export function extractStyleLines(source) {
  const lines = source.split('\n')
  const start = lines.findIndex((line) => STYLE_START.test(line))
  if (start === -1) return undefined
  const body = []
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === BACKTICK) break
    body.push({ line: i + 1, text: lines[i] })
  }
  return body
}

/**
 * 取出正文，锚点缺失时直接退出。
 *
 * 两个检查共用同一句报错模板：断开比违规更该让人停下。
 */
export function readStyleLines(source, tool) {
  const body = extractStyleLines(source)
  if (body === undefined)
    abort(
      `[${tool}] 文件里没有找到 \`const STYLES = \\\`\` 模板：` +
        '文件结构变了，这条检查已经断开，先修锚点再提交',
    )
  return body
}
