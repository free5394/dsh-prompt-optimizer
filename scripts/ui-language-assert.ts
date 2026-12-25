/**
 * `scripts/ui-language-probe.mjs` 写出的 language-evidence.json 的判定口径。
 *
 * 判定项来自 `docs/spec/08-acceptance.md` AC-27 与 §4 第 8 条：入口按钮随宿主语言即时
 * 切换；已打开的卡片保持挂载时的整卡语言（文案、模板名、继续优化设置）；关闭后重新
 * 打开才全界面英文；切回中文复原。期望文案直接读 `locale/zh.json` 与 `locale/en.json`，
 * 不在这里另抄一份整句。
 */

import { readFileSync } from 'node:fs'

import type { AssertionResult } from './ui-probe-assert.ts'

const ZH = JSON.parse(
  readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'),
) as Record<string, string>
const EN = JSON.parse(
  readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'),
) as Record<string, string>

const ZH_ENTRY = ZH['entry.ariaLabel']
const EN_ENTRY = EN['entry.ariaLabel']

/** 探针证据字段；只声明判定真正读到的字段，缺省由判定报出。 */
export interface LanguageEvidence {
  /** 探针开始时页面语言（document.documentElement.lang）。 */
  startLang?: unknown
  /** 切英文前入口按钮的 aria-label。 */
  labelBefore?: unknown
  /** 切英文前页面语言。 */
  langBefore?: unknown
  /** 切英文前已打开卡片是否为中文。 */
  cardBeforeZh?: unknown
  /** 切英文前模板下拉选项的文本。 */
  optionsBeforeZh?: unknown
  /** 切英文后入口按钮的 aria-label。 */
  labelAfter?: unknown
  /** 切英文后页面语言。 */
  langAfter?: unknown
  /** 切英文后、设置仍打开时，已打开卡片是否保持挂载时中文。 */
  cardAfterStillZh?: unknown
  /** 切英文后已打开卡片的模板下拉选项（应保持挂载时中文）。 */
  optionsAfterZh?: unknown
  /** 关设置后卡片是否仍在且可见。 */
  cardStillOpen?: unknown
  /** 切英文后继续优化设置界面是否仍为挂载时中文。 */
  iterateAfterStillZh?: unknown
  /** 关卡片重开后入口按钮的 aria-label。 */
  labelReopened?: unknown
  /** 重开的卡片是否全英文。 */
  cardReopenedEn?: unknown
  /** 重开后模板下拉选项的文本。 */
  optionsEn?: unknown
  /** 重开后继续优化设置界面是否英文。 */
  iterateReopenedEn?: unknown
  /** 切回中文后的入口按钮 aria-label。 */
  labelRestored?: unknown
  /** 切回中文后的页面语言。 */
  langRestored?: unknown
}

function textOf(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function hasChinese(value: string): boolean {
  return /[\u4e00-\u9fff]/.test(value)
}

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((one) => textOf(one)) : []
}

function sameList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((one, index) => one === right[index])
}

/** 判定一次 `ui-language-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateLanguageEvidence(evidence: LanguageEvidence): AssertionResult {
  const failures: string[] = []
  const expect = (ok: boolean, message: string) => {
    if (!ok) failures.push(message)
  }

  const startLang = textOf(evidence.startLang)
  expect(startLang.startsWith('zh'), `起点语言应为中文，实际为 "${startLang}"`)

  const langBefore = textOf(evidence.langBefore)
  expect(langBefore.startsWith('zh'), `切英文前页面语言应为中文，实际为 "${langBefore}"`)

  const labelBefore = textOf(evidence.labelBefore)
  expect(
    labelBefore === ZH_ENTRY,
    `切英文前入口按钮应为中文「${ZH_ENTRY}」，实际为 "${labelBefore}"`,
  )

  expect(evidence.cardBeforeZh === true, '切英文前已打开卡片应为中文')
  const optionsBeforeZh = textList(evidence.optionsBeforeZh)
  expect(optionsBeforeZh.length > 0, '切英文前模板下拉应至少有一项')
  expect(
    optionsBeforeZh.every(hasChinese),
    `切英文前模板名应为中文：${JSON.stringify(optionsBeforeZh)}`,
  )

  const langAfter = textOf(evidence.langAfter)
  expect(
    langAfter === 'en' || langAfter.startsWith('en-'),
    `切英文后页面语言应为英文，实际为 "${langAfter}"`,
  )

  const labelAfter = textOf(evidence.labelAfter)
  expect(labelAfter === EN_ENTRY, `切英文后入口按钮应为英文「${EN_ENTRY}」，实际为 "${labelAfter}"`)

  expect(evidence.cardAfterStillZh === true, '切英文后已打开卡片应保持挂载时的中文（整卡不重渲染）')
  const optionsAfterZh = textList(evidence.optionsAfterZh)
  expect(
    sameList(optionsAfterZh, optionsBeforeZh),
    `切英文后模板名应保持挂载时的中文：${JSON.stringify(optionsAfterZh)}`,
  )
  expect(
    Number(evidence.cardStillOpen) === 1,
    `关设置后卡片应仍在，实际可见标记 ${String(evidence.cardStillOpen)}`,
  )
  expect(evidence.iterateAfterStillZh === true, '切英文后继续优化设置界面应保持挂载时的中文')

  const labelReopened = textOf(evidence.labelReopened)
  expect(
    labelReopened === EN_ENTRY,
    `重开后入口按钮应为英文「${EN_ENTRY}」，实际为 "${labelReopened}"`,
  )
  expect(evidence.cardReopenedEn === true, '关卡片重开后卡片应全英文')
  const optionsEn = textList(evidence.optionsEn)
  expect(optionsEn.length > 0, '重开后模板下拉应至少有一项')
  expect(
    optionsEn.every((option) => option.length > 0 && !hasChinese(option)),
    `重开后模板名应为英文：${JSON.stringify(optionsEn)}`,
  )
  expect(evidence.iterateReopenedEn === true, '重开后继续优化设置界面应为英文')

  const labelRestored = textOf(evidence.labelRestored)
  expect(
    labelRestored === ZH_ENTRY,
    `切回中文后入口按钮应复原为「${ZH_ENTRY}」，实际为 "${labelRestored}"`,
  )
  const langRestored = textOf(evidence.langRestored)
  expect(langRestored.startsWith('zh'), `切回中文后页面语言应为中文，实际为 "${langRestored}"`)

  return { ok: failures.length === 0, failures }
}
