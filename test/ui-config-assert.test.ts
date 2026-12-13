/**
 * `ui-config-assert` 的判定口径单测：一条全部成立的设置页证据判 PASS，控件形态、
 * 分组顺序、越界拒绝、保存回写任一缺失都要给出对应失败原因。这里不碰浏览器。
 *
 * 夹具只留判定真正读取的字段——采集了却不判的字段等于没验，留着只会让夹具漂移。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluateConfigEvidence, type ConfigEvidence } from '../scripts/ui-config-assert.ts'

function passEvidence(): ConfigEvidence {
  return {
    detailVisible: 1,
    configSection: 1,
    sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n流式输出\n指定模型\n倒计时秒数',
    templateTag: 'SELECT',
    templateOptions: ['user-plan', 'user-basic', 'system-basic'],
    templateGroups: ['用户提示词', '系统提示词'],
    rangeCount: 2,
    numberInputCount: 2,
    sync: [
      { key: 'maxInputChars', present: true, sliderToNumber: true, numberToSlider: true },
      { key: 'countdownSeconds', present: true, sliderToNumber: true, numberToSlider: true },
    ],
    invalidModelMessage: [
      '指定模型必须是 provider/model 形式，例如 deepseek-official/deepseek-chat。',
    ],
    invalidMessage: ['输入上限 必须是 1000–200000 的整数。'],
    minAcceptedMessage: [],
    minAcceptedValue: '1000',
    savedMessage: ['已保存'],
    maxInputAfterSave: '30000',
    degradeSection: 1,
    degradeTag: 'INPUT',
    degradeText: '配置\n默认模板\n模板清单不可用，直接填写模板 id。',
  }
}

test('全部成立的设置页证据判 PASS', () => {
  const result = evaluateConfigEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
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

test('数字字段只剩滑块（无数字输入框）→ 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), numberInputCount: 1 })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('数字输入框')))
})

test('双控件没有同步记录 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    sync: [{ key: 'maxInputChars', present: true, sliderToNumber: true, numberToSlider: true }],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('countdownSeconds')))
})

test('改滑块后数字框没跟上 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    sync: [
      {
        key: 'maxInputChars',
        present: true,
        sliderToNumber: false,
        numberToSlider: true,
        afterSlider: '1007',
      },
      { key: 'countdownSeconds', present: true, sliderToNumber: true, numberToSlider: true },
    ],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('改滑块后')))
})

test('改数字框后滑块没跟上 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    sync: [
      { key: 'maxInputChars', present: true, sliderToNumber: true, numberToSlider: true },
      {
        key: 'countdownSeconds',
        present: true,
        sliderToNumber: true,
        numberToSlider: false,
        afterNumber: '3',
      },
    ],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('改数字框后')))
})

test('模板清单为空时仍渲染下拉（没降级）→ 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), degradeTag: 'SELECT' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('降级')))
})

test('降级后说明里没有降级提示 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    degradeText: '配置\n默认模板\n从列表里选择模板。',
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('降级')))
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

test('控件既不是下拉也不是文本输入 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), templateTag: 'DIV' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原生下拉')))
})

// §11 允许「取不到清单时降级文本输入」：这是规格内的合法分支，不能判死。
test('清单不可用时降级文本输入且降级说明可见 → PASS', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    templateTag: 'INPUT',
    templateOptions: [],
    templateGroups: [],
    sectionText: '配置\n默认模板\n模板清单不可用，直接填写模板 id。',
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('降级文本输入但字段说明里没有降级提示 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    templateTag: 'INPUT',
    templateOptions: [],
    templateGroups: [],
    sectionText: '配置\n默认模板\n从列表里选择模板。',
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('降级')))
})

test('下限 1000 被误判为越界 → 失败', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    minAcceptedMessage: ['输入上限 必须是 1000–200000 的整数。'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('端点')))
})

test('下限保存后没有回写 1000 → 失败', () => {
  const result = evaluateConfigEvidence({ ...passEvidence(), minAcceptedValue: '20000' })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('下限')))
})
