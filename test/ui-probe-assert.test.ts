/**
 * `ui-probe-assert` 的判定口径单测：一条全部成立的证据判 PASS，任一关键项缺失都要
 * 给出对应失败原因。这里不碰浏览器，只固化「什么算验过」。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  evaluateOptimizeEvidence,
  type OptimizeEvidence,
  type RegionHeads,
} from '../scripts/ui-probe-assert.ts'

function passEvidence(): OptimizeEvidence {
  return {
    countdownVisible: true,
    startVisibleInCountdown: false,
    countdownTemplateDisabled: true,
    countdownFooterButtons: ['停止'],
    doneText: '改写后的提示词全文',
    actions: ['复制', '替换', '继续优化'],
    footerButtons: ['优化'],
    originalCollapsed: true,
    originalReadonly: true,
    doneEditable: true,
    doneDefaultView: true,
    doneEditableText: '改写后的提示词全文',
    actionsInOptRegion: true,
    actionsBeforeHistory: true,
    innerScrollers: 0,
    templateLabelStyle: {
      singleLine: true,
      whiteSpace: 'nowrap',
      flexGrow: '0',
      letterSpacing: 0.5,
    },
    countdownCentered: { dx: 0, dy: 0 },
    editApplied: true,
    originalBeforeResult: true,
    templateBarContainsTemplate: true,
    templateNotInRunbar: true,
    templateBarBeforeOriginal: true,
    hasTemplateHint: true,
    currentLabelPresent: false,
    focusRingWidth: 2,
    centeredLayout: true,
    clipboardMatchesResult: true,
    clipboardMatchesEdited: true,
    iterateTemplateOptionCount: 1,
    iterateTemplateDisabled: true,
    iterateFooterButtons: ['提交'],
    iterateClosedStaysDone: true,
    resultStillEdited: true,
    errorFooterButtons: ['开始优化'],
    errorTemplateDisabled: false,
    composerMatchesResult: true,
    cardAfterClose: 0,
    cardAfterAbort: 0,
    emptyCardCount: 0,
    emptyToastText: '请在输入内容之后重试',
    running: {
      title: '优化工作区',
      original: { open: false, locked: true, arrow: 'none' },
      optimize: { open: true, locked: true, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      history: { open: true, locked: true, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      heads: {
        optimize: { top: 99, bottom: 116 },
        history: { top: 389, bottom: 405 },
        viewportHeight: 1500,
        sameFrame: true,
      },
    },
    regions: {
      originalExpanded: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      originalCollapsed: { open: false, locked: false, arrow: 'none' },
      optimizeExpanded: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      optimizeCollapsed: { open: false, locked: false, arrow: 'none' },
      historyExpanded: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      historyCollapsed: { open: false, locked: false, arrow: 'none' },
    },
    responses: [{ url: 'http://127.0.0.1:3099/dsh-prompt-optimizer/optimize', status: 200 }],
  }
}

/** 只改运行期快照里的一项，其余沿用合法基线，用于逐项制造失败。 */
function withRunning(patch: Partial<NonNullable<OptimizeEvidence['running']>>): OptimizeEvidence {
  const base = passEvidence()
  const running = base.running as NonNullable<OptimizeEvidence['running']>
  return { ...base, running: { ...running, ...patch } }
}

/** 只改 DONE 三区快照里的一项，其余沿用合法基线。 */
function withRegions(patch: Partial<NonNullable<OptimizeEvidence['regions']>>): OptimizeEvidence {
  const base = passEvidence()
  const regions = base.regions as NonNullable<OptimizeEvidence['regions']>
  return { ...base, regions: { ...regions, ...patch } }
}

/** 只改运行期区头同帧证据里的一项，其余沿用合法基线。 */
function withHeads(patch: Partial<RegionHeads>): OptimizeEvidence {
  const base = passEvidence()
  const running = base.running as NonNullable<OptimizeEvidence['running']>
  const heads = running.heads as RegionHeads
  return { ...base, running: { ...running, heads: { ...heads, ...patch } } }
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

test('DONE 底部出现「关闭」→ 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    footerButtons: ['开始优化', '关闭'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('底部不应出现')))
})

test('倒计时模板未禁用 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    countdownTemplateDisabled: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('模板选择器应禁用')))
})

test('原始提示词未默认折叠 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    originalCollapsed: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('默认折叠')))
})

test('原始提示词未排在结果之前 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    originalBeforeResult: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原始提示词应排在结果块之前')))
})

test('模板下拉不在顶部模板条 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    templateBarContainsTemplate: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('顶部模板条内')))
})

test('模板下拉仍留在底部运行栏 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    templateNotInRunbar: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('不应再位于底部运行栏')))
})

test('顶部模板条缺作用域副标 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    hasTemplateHint: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('作用域副标')))
})

test('残留「当前选中版本」标签 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    currentLabelPresent: true,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('当前选中版本')))
})

test('焦点环缺失或不足 2px → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    focusRingWidth: 0,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('焦点环')))
})

test('矮视口未切居中弹层 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    centeredLayout: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('居中弹层')))
})

test('结果不可编辑或编辑未生效 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    doneEditable: false,
    editApplied: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('可编辑 textarea')))
  assert.ok(result.failures.some((one) => one.includes('就地编辑未生效')))
})

test('继续优化界面模板项数不为 1 或底部多出动作 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    iterateTemplateOptionCount: 2,
    iterateFooterButtons: ['提交', '取消'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('只有 1 项')))
  assert.ok(result.failures.some((one) => one.includes('底部应只有')))
})

test('关闭继续优化界面后离开 DONE 或丢掉编辑 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    iterateClosedStaysDone: false,
    resultStillEdited: false,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('仍停在 DONE')))
  assert.ok(result.failures.some((one) => one.includes('编辑内容丢失')))
})

test('错误态底部不是唯一「开始优化」或模板被锁 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    errorFooterButtons: ['重试'],
    errorTemplateDisabled: true,
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('错误态底部应只有')))
  assert.ok(result.failures.some((one) => one.includes('错误态模板不应被锁')))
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

test('倒计时底部按钮缺失 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    countdownFooterButtons: [],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('倒计时底部应只有')))
})

test('DONE 底部多出按钮 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    footerButtons: ['开始优化', '关闭'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('DONE 底部应只有')))
})

test('继续优化界面底部多出按钮 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    iterateFooterButtons: ['提交', '取消'],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('继续优化界面底部应只有')))
})

test('缺少运行期三区快照 running → 失败', () => {
  const evidence = passEvidence()
  delete evidence.running
  const result = evaluateOptimizeEvidence(evidence)
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('evidence.running')))
})

test('缺少 DONE 三区快照 regions → 失败', () => {
  const evidence = passEvidence()
  delete evidence.regions
  const result = evaluateOptimizeEvidence(evidence)
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('evidence.regions')))
})

test('运行期优化区标题不是「优化工作区」→ 失败', () => {
  const result = evaluateOptimizeEvidence(withRunning({ title: '结果' }))
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('区域头「优化工作区」')))
})

test('运行期优化区未展开 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRunning({ optimize: { open: false, locked: true, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('应强制展开')))
})

test('运行期优化区未锁定 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRunning({ optimize: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('优化工作区应锁定')))
})

test('运行期原始区未锁定 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRunning({ original: { open: false, locked: false, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原始提示词区应锁定')))
})

test('运行期历史区未展开 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRunning({ history: { open: false, locked: true, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('历史区应保持展开')))
})

test('运行期历史区未锁定 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRunning({ history: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('历史区存在时应锁定')))
})

test('运行期缺少历史区 → 失败', () => {
  const result = evaluateOptimizeEvidence(withRunning({ history: null }))
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('未找到历史区')))
})

test('缺少运行期区头同帧证据 → 失败', () => {
  const result = evaluateOptimizeEvidence(withRunning({ heads: null }))
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('缺少运行期区头同帧证据')))
})

test('运行期两个区头不同帧 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withHeads({ history: { top: 1460, bottom: 1490 }, viewportHeight: 900, sameFrame: false }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('应落在同一帧')))
})

test('运行期区头矩形缺失 → 失败', () => {
  const result = evaluateOptimizeEvidence(withHeads({ history: null, sameFrame: false }))
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('区头矩形缺失')))
})

test('DONE 优化区未解锁 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({
      optimizeExpanded: { open: true, locked: true, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('优化工作区应解锁')))
})

test('DONE 原始区未解锁 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({ originalCollapsed: { open: false, locked: true, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原始区应解锁')))
})

test('DONE 历史区未解锁 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({ historyCollapsed: { open: false, locked: true, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('历史区应解锁')))
})

test('DONE 原始区未默认折叠 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({
      originalCollapsed: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原始区应默认折叠')))
})

test('DONE 历史区未默认折叠 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({
      historyCollapsed: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('历史区应默认折叠')))
})

test('优化区两态箭头相同 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({
      optimizeCollapsed: { open: false, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('优化区折叠箭头应随开合两态不同')))
})

test('原始区两态箭头相同 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({ originalExpanded: { open: true, locked: false, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('原始区折叠箭头应随开合两态不同')))
})

test('历史区两态箭头相同 → 失败', () => {
  const result = evaluateOptimizeEvidence(
    withRegions({ historyExpanded: { open: true, locked: false, arrow: 'none' } }),
  )
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('历史区折叠箭头应随开合两态不同')))
})
