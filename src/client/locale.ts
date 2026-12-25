/**
 * 客户端文案：中文为基线，英文为第二基线。
 *
 * `locale/*.json` 同时被宿主插件清单读取（`meta.title` / `meta.description`）
 * 和客户端运行时注册（其余扁平键）。这里把 `meta` 过滤掉，避免把对象塞进
 * `LocaleDict`。
 */

import en from '../../locale/en.json'
import zh from '../../locale/zh.json'
import type { Translate } from './types.ts'

/** 本插件的 locale 命名空间。 */
export const NS = 'dsh-prompt-optimizer'

function flatten(source: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'string') out[key] = value
  }
  return out
}

/** 中文词典（基线）。 */
export const ZH = flatten(zh)

/** 英文词典（第二基线）。 */
export const EN = flatten(en)

type TranslateParams = Parameters<Translate>[1]

function interpolate(template: string, params: TranslateParams): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  )
}

/** 无宿主 `t` 时的回退翻译；键缺失时返回键本身，便于发现漏配。 */
export const fallbackTranslate: Translate = (key, params) => interpolate(ZH[key] ?? key, params)

/**
 * 把宿主 `t` 在挂载时对全部已知键的译文冻结下来：宿主之后切换语言不再影响已挂载的卡片
 * （08-acceptance §4 第 8 条）。
 */
export function snapshotTranslate(t: Translate): Translate {
  const frozen: Record<string, string> = {}
  for (const key of new Set([...Object.keys(ZH), ...Object.keys(EN)])) {
    frozen[key] = t(key)
  }
  return (key, params) => interpolate(frozen[key] ?? key, params)
}

/** 组合宿主 `t` 与本地回退：宿主缺键时回退到中文词典。 */
export function translator(t: Translate | undefined): Translate {
  if (t === undefined) return fallbackTranslate
  return (key, params) => {
    const value = t(key, params)
    return value === key ? fallbackTranslate(key, params) : value
  }
}
