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
    sectionText: '配置\n默认模板\n用户模板目录\n输入上限',
    configFieldCount: 3,
    configFieldLabels: ['默认模板', '用户模板目录', '输入上限'],
    modelFieldCount: 0,
    streamFieldCount: 0,
    toggleFieldCount: 0,
    templateTag: 'SELECT',
    templateOptions: ['user-plan', 'user-basic', 'system-basic'],
    templateGroups: ['用户提示词', '系统提示词'],
    rangeCount: 0,
    numberInputCount: 1,
    numberFields: [{ key: 'maxInputChars', present: true, type: 'number' }],
    invalidMessage: ['输入上限 必须是 1000–200000 的整数。'],
    minAcceptedMessage: [],
    minAcceptedValue: '1000',
    savedMessage: ['已保存'],
    maxInputAfterSave: '30000',
    degradeSection: 1,
    degradeTag: 'INPUT',
    degradeText: '配置\n默认模板\n模板清单不可用，直接填写模板 id。',
    configCard: 1,
    configFieldRects: [
      { left: 24, width: 560 },
      { left: 24, width: 560 },
      { left: 24, width: 560 },
    ],
    configFieldHeights: [34, 34, 34],
    configControlStyle: { borderTopWidth: '0.5px', borderRadius: '12px' },
    configFocusRing: { width: '2px', style: 'solid' },
  }
}

function expectFail(evidence: ConfigEvidence, ...needles: string[]): void {
  const result = evaluateConfigEvidence(evidence)
  assert.equal(result.ok, false)
  for (const needle of needles) assert.ok(result.failures.some((one) => one.includes(needle)))
}

test('全部成立的设置页证据判 PASS', () => {
  const result = evaluateConfigEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('下拉缺分组 → 失败', () => {
  expectFail({ ...passEvidence(), templateGroups: [] }, '分组')
})

test('分组顺序与卡片下拉不一致 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      templateGroups: ['系统提示词', '用户提示词'],
    },
    '顺序',
  )
})

test('下拉混入迭代模板 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      templateOptions: ['user-plan', 'iterate-general'],
    },
    '迭代模板',
  )
})

test('数字字段出现多余滑块 → 失败', () => {
  expectFail({ ...passEvidence(), rangeCount: 2 }, '滑块', 'range')
})

test('数字字段只剩滑块（无数字输入框）→ 失败', () => {
  expectFail({ ...passEvidence(), numberInputCount: 0 }, '数字输入框')
})

test('缺少某数字字段形态记录 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      numberFields: [],
    },
    'maxInputChars',
  )
})

test('某字段不是数字输入框 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      numberFields: [{ key: 'maxInputChars', present: true, type: 'text' }],
    },
    '数字输入框',
  )
})

test('某数字字段缺失 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      numberFields: [{ key: 'maxInputChars', present: false }],
    },
    '找不到数字输入框',
  )
})

test('模板清单为空时仍渲染下拉（没降级）→ 失败', () => {
  expectFail({ ...passEvidence(), degradeTag: 'SELECT' }, '降级')
})

test('降级后说明里没有降级提示 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      degradeText: '配置\n默认模板\n从列表里选择模板。',
    },
    '降级',
  )
})

test('输入上限越界仍能保存 → 失败', () => {
  expectFail({ ...passEvidence(), invalidMessage: [] }, '1000–200000')
})

test('保存后没有回写输入上限 → 失败', () => {
  expectFail({ ...passEvidence(), maxInputAfterSave: '20000' }, '未回写')
})

test('配置区没有渲染 → 失败', () => {
  expectFail({ ...passEvidence(), configSection: 0 }, '配置区')
})

test('设置页缺少字段标签 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      sectionText: '配置\n默认模板\n用户模板目录',
    },
    '输入上限',
  )
})

test('设置页仍显示指定模型 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n指定模型',
    },
    '指定模型',
  )
})

test('设置页仍显示流式输出 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n流式输出',
    },
    '流式输出',
  )
})

test('设置页字段数不是 3 → 失败', () => {
  expectFail({ ...passEvidence(), configFieldCount: 4 }, '配置字段数')
})

test('设置页配置字段顺序不对 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      configFieldLabels: ['用户模板目录', '默认模板', '输入上限'],
    },
    '顺序',
  )
})

test('设置页仍存在 #dsh-po-config-modelOverride → 失败', () => {
  expectFail({ ...passEvidence(), modelFieldCount: 1 }, '#dsh-po-config-modelOverride')
})

test('设置页仍存在 #dsh-po-config-stream → 失败', () => {
  expectFail({ ...passEvidence(), streamFieldCount: 1 }, '#dsh-po-config-stream')
})

test('设置页仍存在开关形态字段 → 失败', () => {
  expectFail({ ...passEvidence(), toggleFieldCount: 1 }, '开关形态字段（复选框）')
})

test('设置页残留倒计时字段 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n倒计时秒数',
    },
    '倒计时秒数',
  )
})

test('控件既不是下拉也不是文本输入 → 失败', () => {
  expectFail({ ...passEvidence(), templateTag: 'DIV' }, '原生下拉')
})

// §11 允许「取不到清单时降级文本输入」：这是规格内的合法分支，不能判死。
test('清单不可用时降级文本输入且降级说明可见 → PASS', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    templateTag: 'INPUT',
    templateOptions: [],
    templateGroups: [],
    sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n模板清单不可用，直接填写模板 id。',
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('降级文本输入但字段说明里没有降级提示 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      templateTag: 'INPUT',
      templateOptions: [],
      templateGroups: [],
      sectionText: '配置\n默认模板\n从列表里选择模板。',
    },
    '降级',
  )
})

test('下限 1000 被误判为越界 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      minAcceptedMessage: ['输入上限 必须是 1000–200000 的整数。'],
    },
    '端点',
  )
})

test('下限保存后没有回写 1000 → 失败', () => {
  expectFail({ ...passEvidence(), minAcceptedValue: '20000' }, '下限')
})

test('设置卡缺容器 → 失败', () => {
  expectFail({ ...passEvidence(), configCard: 0 }, '设置卡容器')
})

test('设置页排成两列（字段几何不同）→ 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      configFieldRects: [
        { left: 24, width: 260 },
        { left: 320, width: 260 },
        { left: 24, width: 560 },
      ],
    },
    '单列排布',
  )
})

test('字段几何宽度不一致 → 失败（只判 left 会被同左缘不等宽放过）', () => {
  expectFail(
    {
      ...passEvidence(),
      configFieldRects: [
        { left: 24, width: 260 },
        { left: 24, width: 560 },
        { left: 24, width: 560 },
      ],
    },
    '单列排布',
  )
})

test('缺少字段几何证据 → 失败', () => {
  expectFail({ ...passEvidence(), configFieldRects: undefined }, '单列排布')
})

test('控件高度不是 34px → 失败', () => {
  expectFail({ ...passEvidence(), configFieldHeights: [30, 34, 34] }, '控件高度')
})

test('控件边框计算值报 1px 且声明值也为 1px → 失败（真 1px 代码拦得住）', () => {
  expectFail(
    {
      ...passEvidence(),
      configControlStyle: {
        borderTopWidth: '1px',
        declaredBorder: '1px',
        borderRadius: '12px',
      },
    },
    '控件边框',
  )
})

test('Chromium 把 0.5px 报成 1px 但样式表声明 0.5px → 通过', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    configControlStyle: {
      borderTopWidth: '1px',
      declaredBorder: '0.5px',
      borderRadius: '12px',
    },
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('计算值 1px 却缺声明值 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      configControlStyle: { borderTopWidth: '1px', borderRadius: '12px' },
    },
    '控件边框',
  )
})

test('控件圆角不是 12px → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      configControlStyle: { borderTopWidth: '0.5px', borderRadius: '6px' },
    },
    '控件圆角',
  )
})

test('焦点环不足 2px → 失败', () => {
  expectFail({ ...passEvidence(), configFocusRing: { width: '1px', style: 'solid' } }, '焦点环')
})
