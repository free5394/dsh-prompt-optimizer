/**
 * `ui-config-assert` 的判定口径单测：一条全部成立的设置页证据判 PASS，控件形态、
 * 分组顺序、越界拒绝、保存回写任一缺失都要给出对应失败原因。这里不碰浏览器。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateConfigEvidence, type ConfigEvidence } from '../scripts/ui-config-assert.ts'

function passEvidence(): ConfigEvidence {
  return {
    detailVisible: 1,
    configSection: 1,
    fieldCount: 7,
    templateTag: 'SELECT',
    templateOptions: ['user-plan', 'user-basic', 'system-basic'],
    templateGroups: ['用户提示词', '系统提示词'],
    rangeCount: 2,
    labels: ['默认模板', '用户模板目录', '输入上限', '流式输出', '指定模型', '倒计时秒数'],
    values: ['~/.dsh/prompt-optimizer/templates', '30000', '30000', 'true', '', '5', '5'],
    title: '配置',
    invalidModelMessage: [
      '指定模型必须是 provider/model 形式，例如 deepseek-official/deepseek-chat。',
    ],
    invalidMessage: ['输入上限 必须是 1000–200000 的整数。'],
    minAcceptedMessage: [],
    minAcceptedValue: '1000',
    savedMessage: ['已保存'],
    maxInputAfterSave: '30000',
    logs: [],
  }
}

test('全部成立的设置页证据判 PASS', () => {
  const result = evaluateConfigEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('默认模板退回文本输入 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), templateTag: 'INPUT' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('SELECT')))
})

test('下拉缺分组 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), templateGroups: [] })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('分组')))
})

test('分组顺序与卡片下拉不一致 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    templateGroups: ['系统提示词', '用户提示词'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('顺序')))
})

test('下拉混入迭代模板 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    templateOptions: ['user-plan', 'iterate-general'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('迭代模板')))
})

test('数字字段只剩裸输入框（无滑块）→ 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), rangeCount: 0 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('range')))
})

test('输入上限越界仍能保存 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), invalidMessage: [] })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('1000–200000')))
})

test('指定模型格式非法仍能保存 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), invalidModelMessage: [] })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('provider/model')))
})

test('保存后没有回写输入上限 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), maxInputAfterSave: '20000' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('未回写')))
})

test('配置区没有渲染 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), configSection: 0 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('配置区')))
})
