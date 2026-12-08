/**
 * `ui-probe-assert` 的判定口径单测：一条全部成立的证据判 PASS，任一关键项缺失都要
 * 给出对应失败原因。这里不碰浏览器，只固化「什么算验过」。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateOptimizeEvidence, type OptimizeEvidence } from '../scripts/ui-probe-assert.ts'

function passEvidence(): OptimizeEvidence {
  return {
    countdownVisible: true,
    startVisibleInCountdown: false,
    doneText: '改写后的提示词全文',
    actions: ['复制', '替换', '继续优化'],
    clipboardMatchesResult: true,
    composerMatchesResult: true,
    cardAfterClose: 0,
    cardAfterAbort: 0,
    emptyCardCount: 0,
    emptyToastText: '请在输入内容之后重试',
    responses: [{ url: 'http://127.0.0.1:3099/dsh-prompt-optimizer/optimize', status: 200 }],
  }
}

test('全部成立的证据判 PASS', () => {
  const result = evaluateOptimizeEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('首次打开没有倒计时 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), countdownVisible: false })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('倒计时')))
})

test('倒计时里出现「开始优化」→ 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    startVisibleInCountdown: true,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('只有「停止」')))
})

test('DONE 结果为空 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), doneText: '   ' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('结果为空')))
})

test('结果动作行缺「继续优化」→ 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    actions: ['复制', '替换'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('继续优化')))
})

test('复制内容与结果不一致 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    clipboardMatchesResult: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('复制内容')))
})

test('替换写回内容与结果不一致 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    composerMatchesResult: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('替换写回')))
})

test('关闭后卡片仍在 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), cardAfterClose: 1 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('关闭后卡片仍在')))
})

test('中止后卡片仍在 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), cardAfterAbort: 1 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('中止后卡片仍在')))
})

test('空草稿仍打开卡片 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), emptyCardCount: 1 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('空草稿仍打开卡片')))
})

test('空草稿没有弹提示语 → 失败', () => {
  const result = evaluateOptimizeEvidence({ ...passEvidence(), emptyToastText: '别的提示' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('请在输入内容之后重试')))
})

test('没有 optimize 的 200 响应 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    responses: [{ url: 'http://127.0.0.1:3099/dsh-prompt-optimizer/templates', status: 200 }],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('optimize')))
})
