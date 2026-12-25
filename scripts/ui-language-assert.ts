/**
 * `scripts/ui-language-probe.mjs` 写出的 language-evidence.json 的判定口径。
 *
 * 纯函数、无 IO，判定项来自 `docs/spec/08-acceptance.md` AC-27 与 §4 第 8 条：
 * 入口按钮随宿主语言即时切换；已打开的卡片保持挂载时的整卡语言（文案、模板名、继续
 * 优化设置）；关闭后重新打开才全界面英文；切回中文复原。
 */

import type { AssertionResult } from './ui-probe-assert.ts'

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
  /** 切英文后入口按钮的 aria-label。 */
  labelAfter?: unknown
  /** 切英文后页面语言。 */
  langAfter?: unknown
  /** 切英文后、设置仍打开时，已打开卡片是否保持挂载时中文。 */
  cardAfterStillZh?: unknown
  /** 关设置后卡片是否仍在。 */
  cardStillOpen?: unknown
  /** 关卡片重开后入口按钮的 aria-label。 */
  labelReopened?: unknown
  /** 重开的卡片是否全英文。 */
  cardReopenedEn?: unknown
  /** 重开后模板下拉选项的文本。 */
  optionsEn?: unknown
  /** 切回中文后的入口按钮 aria-label。 */
  labelRestored?: unknown
  /** 切回中文后的页面语言。 */
  langRestored?: unknown
}

function textOf(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim()
}

function isEnglishOption(option: unknown): boolean {
  return typeof option === 'string' && option.length > 0 && !/[\u4e00-\u9fff]/.test(option)
}

/** 判定一次 `ui-language-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateLanguageEvidence(evidence: LanguageEvidence): AssertionResult {
  const failures: string[] = []
  const expect = (ok: boolean, message: string) => {
    if (!ok) failures.push(message)
  }

  const startLang = textOf(evidence.startLang)
  expect(startLang.startsWith('zh'), `起点语言应为中文，实际为 "${startLang}"`)

  const labelBefore = textOf(evidence.labelBefore)
  expect(labelBefore !== '', '切英文前入口按钮应带 aria-label')
  expect(!labelBefore.startsWith('Optimize'), `切英文前入口按钮不应已是英文："${labelBefore}"`)

  expect(evidence.cardBeforeZh === true, '切英文前已打开卡片应为中文')

  const langAfter = textOf(evidence.langAfter)
  expect(
    langAfter === 'en' || langAfter.startsWith('en-'),
    `切英文后页面语言应为英文，实际为 "${langAfter}"`,
  )

  const labelAfter = textOf(evidence.labelAfter)
  expect(labelAfter !== '', '切英文后入口按钮应带 aria-label')
  expect(labelAfter !== labelBefore, `切英文后入口按钮应换文案："${labelAfter}"`)
  expect(labelAfter.startsWith('Optimize'), `切英文后入口按钮应为英文："${labelAfter}"`)

  expect(evidence.cardAfterStillZh === true, '切英文后已打开卡片应保持挂载时的中文（整卡不重渲染）')
  expect(
    Number(evidence.cardStillOpen) === 1,
    `关设置后卡片应仍在，实际悬停数 ${String(evidence.cardStillOpen)}`,
  )

  const labelReopened = textOf(evidence.labelReopened)
  expect(labelReopened.startsWith('Optimize'), `重开后入口按钮应为英文："${labelReopened}"`)
  expect(evidence.cardReopenedEn === true, '关卡片重开后卡片应全英文')

  const optionsEn = Array.isArray(evidence.optionsEn) ? evidence.optionsEn : []
  expect(optionsEn.length > 0, '重开后模板下拉应至少有一项')
  expect(optionsEn.every(isEnglishOption), `重开后模板名应为英文：${JSON.stringify(optionsEn)}`)

  const labelRestored = textOf(evidence.labelRestored)
  expect(labelRestored === labelBefore, `切回中文后入口按钮应复原："${labelRestored}"`)
  const langRestored = textOf(evidence.langRestored)
  expect(langRestored.startsWith('zh'), `切回中文后页面语言应为中文，实际为 "${langRestored}"`)

  return { ok: failures.length === 0, failures }
}
