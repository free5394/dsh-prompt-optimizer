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
    sectionHtml: '<div class="dsh-po-config"><section class="dsh-po-config">…</section></div>',
    // 探针主动 abort 模型清单会在控制台留一条 `error: … net::ERR_FAILED`：预期噪声，
    // 不是页面级异常，判定必须放行（否则每次运行都红）。
    logs: ['error: Failed to load resource: net::ERR_FAILED', 'warning: [dsh-po] 模型清单加载较慢'],
    sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n流式输出\n指定模型\n推理等级',
    templateTag: 'SELECT',
    templateOptions: ['user-plan', 'user-basic', 'system-basic'],
    templateGroups: ['用户提示词', '系统提示词'],
    rangeCount: 0,
    numberInputCount: 1,
    numberFields: [{ key: 'maxInputChars', present: true, type: 'number' }],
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
    degradeText:
      '配置\n默认模板\n模板清单不可用，直接填写模板 id。\n模型清单不可用，可直接填写 provider/model。',
    modelTag: 'SELECT',
    modelOptions: ['', 'deepseek-official/deepseek-chat', 'deepseek-official/deepseek-reasoner'],
    modelGroups: ['deepseek-official'],
    modelValueInitial: '',
    effortTag: 'SELECT',
    effortDisabledInitial: true,
    effortAfterModel: true,
    modelEffortStates: [
      { model: 'deepseek-official/deepseek-chat', disabled: true, efforts: [] },
      {
        model: 'deepseek-official/deepseek-reasoner',
        disabled: false,
        efforts: ['', 'low', 'high'],
      },
    ],
    savedModelValue: 'deepseek-official/deepseek-reasoner',
    savedEffortValue: 'high',
    optimizeRequestBody: {
      prompt: '帮我写一封给客户的邮件，说明项目延期一周，语气诚恳并给出新的交付时间。',
      mode: 'user',
      templateId: 'user-plan',
      reasoningEffort: 'high',
      sessionModel: { provider: 'deepseek-official', model: 'deepseek-flash' },
    },
    restoredModelValue: '',
    restoredEffortValue: '',
    restoredOptimizeRequestBody: {
      prompt: '帮我写一封给客户的邮件，说明项目延期一周，语气诚恳并给出新的交付时间。',
      mode: 'user',
      templateId: 'user-plan',
    },
    degradeModelTag: 'INPUT',
    degradeEffortTag: null,
    loadingSection: 1,
    loadingModelTag: 'SELECT',
    loadingEffortTag: 'SELECT',
    loadingModelDisabled: true,
    loadingEffortDisabled: true,
    loadingModelOptions: ['正在加载模型清单…'],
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

test('恢复默认后请求体仍带配置的推理等级 → 失败（AC-M4）', () => {
  expectFail(
    {
      ...passEvidence(),
      restoredOptimizeRequestBody: {
        prompt: '帮我写一封给客户的邮件，说明项目延期一周，语气诚恳并给出新的交付时间。',
        mode: 'user',
        templateId: 'user-plan',
        reasoningEffort: 'high',
      },
    },
    '不应再带配置的推理等级',
  )
})

test('恢复默认后没采到请求体 → 失败（AC-M4）', () => {
  expectFail({ ...passEvidence(), restoredOptimizeRequestBody: null }, 'AC-M4')
})

test('加载中没打开配置区 → 失败（06-ui §11）', () => {
  expectFail({ ...passEvidence(), loadingSection: 0 }, '没有打开设置页配置区')
})

test('加载中只渲染一个下拉 → 失败（06-ui §11）', () => {
  expectFail({ ...passEvidence(), loadingEffortTag: null, loadingEffortDisabled: null }, '两个下拉')
})

test('加载中等级下拉未禁用 → 失败', () => {
  expectFail({ ...passEvidence(), loadingEffortDisabled: false }, '两个下拉都应禁用')
})

test('加载中没有「正在加载模型清单…」提示 → 失败', () => {
  expectFail({ ...passEvidence(), loadingModelOptions: [] }, '正在加载模型清单')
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

test('指定模型格式非法仍能保存 → 失败', () => {
  expectFail({ ...passEvidence(), invalidModelMessage: [] }, 'provider/model')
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
      sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n流式输出',
    },
    '指定模型',
  )
})

test('设置页残留倒计时字段 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      sectionText: '配置\n默认模板\n用户模板目录\n输入上限\n倒计时秒数\n流式输出\n指定模型',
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
    sectionText:
      '配置\n默认模板\n用户模板目录\n输入上限\n流式输出\n指定模型\n推理等级\n模板清单不可用，直接填写模板 id。',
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

test('模型字段不是下拉 → 失败', () => {
  expectFail({ ...passEvidence(), modelTag: 'INPUT' }, '模型字段应是原生下拉')
})

test('模型下拉缺少跟随主会话默认首项 → 失败', () => {
  expectFail(
    { ...passEvidence(), modelOptions: ['deepseek-official/deepseek-chat'] },
    '跟随主会话默认',
  )
})

test('模型下拉没有任何具体模型 → 失败', () => {
  expectFail({ ...passEvidence(), modelOptions: [''] }, '没有任何已配置模型')
})

test('模型下拉没有 provider 分组 → 失败', () => {
  expectFail({ ...passEvidence(), modelGroups: [] }, 'provider 分组')
})

test('首次打开模型下拉没有选中跟随主会话默认 → 失败', () => {
  expectFail(
    { ...passEvidence(), modelValueInitial: 'deepseek-official/deepseek-chat' },
    '首次打开',
  )
})

test('推理等级不是下拉 → 失败', () => {
  expectFail({ ...passEvidence(), effortTag: 'INPUT' }, '推理等级应是原生下拉')
})

test('推理等级不在模型之后同排 → 失败', () => {
  expectFail({ ...passEvidence(), effortAfterModel: false }, '紧随模型')
})

test('跟随主会话默认时等级下拉没有置灰 → 失败', () => {
  expectFail({ ...passEvidence(), effortDisabledInitial: false }, '应置灰')
})

test('没有记录各模型的等级状态 → 失败', () => {
  expectFail({ ...passEvidence(), modelEffortStates: [] }, '没有记录各模型')
})

test('无等级模型下等级下拉未置灰 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      modelEffortStates: [
        { model: 'deepseek-official/deepseek-chat', disabled: false, efforts: [] },
      ],
    },
    '没有可选等级',
  )
})

test('有等级模型下等级下拉被置灰 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      modelEffortStates: [
        { model: 'deepseek-official/deepseek-reasoner', disabled: true, efforts: ['', 'high'] },
      ],
    },
    '不应置灰',
  )
})

test('无等级模型只剩「模型默认」选项且置灰 → PASS', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    modelEffortStates: [
      { model: 'deepseek-official/deepseek-chat', disabled: true, efforts: [''] },
      { model: 'deepseek-official/deepseek-reasoner', disabled: false, efforts: ['', 'high'] },
    ],
  })
  assert.deepStrictEqual(result, { ok: true, failures: [] })
})

test('没有捕获到 /optimize 请求体 → 失败', () => {
  expectFail({ ...passEvidence(), optimizeRequestBody: null }, '请求体')
})

test('请求体的 reasoningEffort 与保存的等级不一致 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      optimizeRequestBody: { ...passEvidence().optimizeRequestBody, reasoningEffort: 'low' },
    },
    'reasoningEffort',
  )
})

test('新会话无模型选择、请求体不带 sessionModel → PASS', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    optimizeRequestBody: {
      prompt: 'p',
      mode: 'user',
      templateId: 'user-plan',
      reasoningEffort: 'high',
    },
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('sessionModel 缺 provider/model → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      optimizeRequestBody: {
        ...passEvidence().optimizeRequestBody,
        sessionModel: { provider: '', model: 'x' },
      },
    },
    'provider/model',
  )
})

test('切回跟随主会话默认后没有回写为空 → 失败', () => {
  expectFail(
    { ...passEvidence(), restoredModelValue: 'deepseek-official/deepseek-flash' },
    '回写为空',
  )
})

test('保存后没有回写模型值 → 失败', () => {
  expectFail({ ...passEvidence(), savedModelValue: '' }, '模型值')
})

test('保存后没有回写推理等级 → 失败', () => {
  expectFail({ ...passEvidence(), savedEffortValue: null }, '推理等级')
})

test('模型清单为空时没有降级为文本输入 → 失败', () => {
  expectFail({ ...passEvidence(), degradeModelTag: 'SELECT' }, '模型字段应降级')
})

test('模型清单降级时仍渲染等级下拉 → 失败', () => {
  expectFail({ ...passEvidence(), degradeEffortTag: 'SELECT' }, '不应渲染推理等级下拉')
})

test('模型清单降级时没有降级提示 → 失败', () => {
  expectFail(
    { ...passEvidence(), degradeText: '配置\n默认模板\n模板清单不可用，直接填写模板 id。' },
    '模型清单',
  )
})

test('槽位被宿主替换成 data-slot-error 占位 → 只报槽位崩溃一条', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    // 2026-12-21 真实现场：设置页整块被替换成 `<div data-plugin="" data-slot-error="…">`。
    sectionHtml: '<div data-plugin="" data-slot-error="plugins.bundle.config"></div>',
    sectionText: '',
    logs: ["pageerror: Cannot read properties of undefined (reading 'useProjection')"],
  })
  assert.equal(result.ok, false)
  assert.equal(result.failures.length, 1, '崩溃时只报一条，别让字段级判据复述同一后果')
  assert.ok(result.failures[0]?.includes('设置页槽位崩溃'))
  assert.ok(result.failures[0]?.includes('data-slot-error'))
})

test('配置区文本为空但没打占位标记 → 仍判槽位崩溃', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    sectionHtml: '<div></div>',
    sectionText: '',
  })
  assert.equal(result.ok, false)
  assert.equal(result.failures.length, 1)
  assert.ok(result.failures[0]?.includes('配置区没有可读内容'))
})

test('配置区 innerText 采集抛错 → 判槽位崩溃', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    sectionText: 'innerText failed: node is not attached',
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('设置页槽位崩溃')))
})

test('渲染期未捕获异常 → 失败（logs 里的 pageerror）', () => {
  expectFail(
    {
      ...passEvidence(),
      logs: ["pageerror: Cannot read properties of undefined (reading 'useProjection')"],
    },
    '未捕获异常',
    'useProjection',
  )
})

test('控制台的资源加载失败不算未捕获异常 → 仍 PASS', () => {
  const result = evaluateConfigEvidence({
    ...passEvidence(),
    logs: ['error: Failed to load resource: net::ERR_FAILED'],
  })
  assert.deepEqual(result, { ok: true, failures: [] })
})
