/**
 * `ui-language-probe` 的判定口径单测：一条全部成立的语言切换证据判 PASS，入口按钮或
 * 已打开卡片任一项没按 08-acceptance §4 第 8 条表现就给出对应失败原因。这里不碰浏览器。
 *
 * 夹具只留判定真正读取的字段——采集了却不判的字段等于没验，留着只会让夹具漂移。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateLanguageEvidence, type LanguageEvidence } from '../scripts/ui-language-assert.ts'

function passEvidence(): LanguageEvidence {
  return {
    startLang: 'zh-CN',
    labelBefore: '优化提示词',
    langBefore: 'zh-CN',
    cardBeforeZh: true,
    labelAfter: 'Optimize prompt',
    langAfter: 'en',
    cardAfterStillZh: true,
    cardStillOpen: 1,
    labelReopened: 'Optimize prompt',
    cardReopenedEn: true,
    optionsEn: ['Basic optimization', 'Step-by-step planning'],
    labelRestored: '优化提示词',
    langRestored: 'zh-CN',
  }
}

function expectFail(evidence: LanguageEvidence, ...needles: string[]): void {
  const result = evaluateLanguageEvidence(evidence)
  assert.equal(result.ok, false)
  for (const needle of needles) assert.ok(result.failures.some((one) => one.includes(needle)))
}

test('全部成立的语言切换证据判 PASS', () => {
  const result = evaluateLanguageEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('起点不在中文 → 失败', () => {
  expectFail({ ...passEvidence(), startLang: 'en' }, '起点语言')
})

test('切英文前入口按钮已是英文 → 失败', () => {
  expectFail({ ...passEvidence(), labelBefore: 'Optimize prompt' }, '切英文前入口按钮')
})

test('切英文后入口按钮没换文案 → 失败', () => {
  expectFail({ ...passEvidence(), labelAfter: '优化提示词' }, '切英文后入口按钮')
})

test('切英文后已打开卡片没保持中文 → 失败', () => {
  expectFail({ ...passEvidence(), cardAfterStillZh: false }, '挂载时的中文')
})

test('关设置后卡片被顺带关掉 → 失败', () => {
  expectFail({ ...passEvidence(), cardStillOpen: 0 }, '关设置后卡片')
})

test('关卡片重开后卡片不是全英文 → 失败', () => {
  expectFail({ ...passEvidence(), cardReopenedEn: false }, '关卡片重开后卡片应全英文')
})

test('重开后模板名没有英文 → 失败', () => {
  expectFail({ ...passEvidence(), optionsEn: ['基础优化'] }, '模板名')
})

test('模板下拉为空 → 失败', () => {
  expectFail({ ...passEvidence(), optionsEn: [] }, '模板下拉')
})

test('切回中文后入口按钮没复原 → 失败', () => {
  expectFail({ ...passEvidence(), labelRestored: 'Optimize prompt' }, '复原')
})

test('切回中文后页面语言不是中文 → 失败', () => {
  expectFail({ ...passEvidence(), langRestored: 'en' }, '切回中文后页面语言')
})
