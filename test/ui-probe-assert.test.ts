/**
 * `ui-probe-assert` 的判定口径单测：一条全部成立的证据判 PASS，任一关键项缺失都要
 * 给出对应失败原因。这里不碰浏览器，只固化「什么算验过」。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  evaluateOptimizeEvidence,
  type CrossPhaseFrame,
  type CrossPhaseResultStyle,
  type OptimizeEvidence,
  type RegionBodyStyle,
  type RegionHeadStyle,
  type RegionHeads,
} from '../scripts/ui-probe-assert.ts'

/** 跨相位结果框计算样式合法基线：两态必须逐项相等。 */
const CROSS_PHASE_RESULT_STYLE: CrossPhaseResultStyle = {
  padding: '11px 12px',
  margin: '6px 0px 0px',
  borderTopWidth: '0.5px',
  borderRadius: '8px',
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: '12.5px',
  lineHeight: '21.25px',
}

/** 三区区域头基线：三区除 region / title / metaColor 外逐字段相同（06 §5）。 */
function regionHead(region: string, title: string): RegionHeadStyle {
  return {
    region,
    hasHead: true,
    title,
    fontSize: '13px',
    fontWeight: '600',
    lineHeight: '20px',
    color: 'rgb(31, 35, 41)',
    headGap: '8px',
    headMarginBottom: '4px',
    arrowFontSize: region === 'optimize' ? '' : '16px',
    arrowColor: region === 'optimize' ? '' : 'rgb(132, 138, 148)',
    arrowGap: region === 'optimize' ? '' : '8px',
    metaFontSize: '12px',
    metaColor: 'rgb(132, 138, 148)',
  }
}

/** 三区正文基线：共同字段相同、都不设最小高；可编辑 textarea 的边框色与换行策略与只读正文有别。 */
function regionBody(region: string): RegionBodyStyle {
  const editable = region === 'optimize'
  return {
    region,
    present: true,
    fontFamily: 'Inter, system-ui, sans-serif',
    fontSize: '12.5px',
    lineHeight: '21.25px',
    color: 'rgb(31, 35, 41)',
    backgroundColor: 'rgb(255, 255, 255)',
    borderTopWidth: '0.5px',
    borderTopColor: editable ? 'rgba(0, 0, 0, 0.1)' : 'rgb(228, 231, 236)',
    borderRadius: '8px',
    paddingTop: '11px',
    paddingRight: '12px',
    paddingBottom: '11px',
    paddingLeft: '12px',
    marginTop: '6px',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
    minHeight: editable ? 'auto' : '0px',
  }
}

/** 单帧跨相位合法基线；可按需覆盖任一字段。 */
function crossPhaseFrame(overrides: Partial<CrossPhaseFrame> = {}): CrossPhaseFrame {
  return {
    compare: { top: 100, left: 20, width: 480, height: 320 },
    original: { top: 110, left: 32, width: 456, height: 28 },
    optRegion: { top: 150, left: 32, width: 456, height: 240 },
    regionHead: { top: 162, left: 32, width: 456, height: 20 },
    optHead: { top: 188, left: 32, width: 456, height: 26 },
    result: { top: 258, left: 32, width: 456, height: 160 },
    resultStyle: CROSS_PHASE_RESULT_STYLE,
    foot: { top: 426, left: 32, width: 456, height: 20, minHeight: 20 },
    ...overrides,
  }
}

function passEvidence(): OptimizeEvidence {
  return {
    autoStarted: true,
    beforeFirstDelta: { resultTextareaCount: 0, statusText: '等待模型响应…' },
    firstRunHits: 1,
    historyEmpty: {
      present: true,
      title: '历史优化',
      count: '（0）',
      emptyText: '暂无历史优化',
      open: false,
    },
    regionLayout: {
      order: ['original', 'optimize', 'history'],
      headers: [
        regionHead('original', '原始提示词'),
        regionHead('optimize', '优化工作区'),
        // 标题与计数已拆成两个节点：这里只取标题节点，可见文字仍是「历史优化（0）」。
        regionHead('history', '历史优化'),
      ],
      bodies: [regionBody('original'), regionBody('optimize'), regionBody('history')],
      tokens: {
        labelPrimary: 'rgb(31, 35, 41)',
        labelTertiary: 'rgb(132, 138, 148)',
        borderL1: 'rgb(228, 231, 236)',
        borderL2: 'rgba(0, 0, 0, 0.1)',
      },
      scrollbarGutter: 'stable',
    },
    doneText: '改写后的提示词全文',
    actions: ['复制', '替换', '继续优化'],
    footerButtons: ['优化'],
    primaryButtons: ['继续优化'],
    donePrimaryButtons: ['继续优化'],
    readyPrimaryButtons: ['优化'],
    errorPrimaryButtons: ['优化'],
    originalCollapsed: true,
    originalReadonly: true,
    doneEditable: true,
    resultViewSwitchCount: 0,
    doneResultTextareaCount: 1,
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
    errorFooterButtons: ['优化'],
    errorTemplateDisabled: false,
    errorBlockInOptRegion: true,
    errorBannerInOptRegion: true,
    errorBannerOutsideOptRegion: false,
    composerMatchesResult: true,
    cardAfterClose: 0,
    cardAfterAbort: 0,
    emptyCardCount: 0,
    emptyToastText: '请在输入内容之后重试',
    running: {
      title: '优化工作区',
      primaryButtons: [],
      original: { open: false, locked: true, arrow: 'none' },
      optimize: {
        open: true,
        locked: false,
        arrow: '',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
      history: { open: false, locked: true, arrow: 'none' },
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
      optimizeExpanded: {
        open: true,
        locked: false,
        arrow: '',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
      optimizeAfterClick: {
        open: true,
        locked: false,
        arrow: '',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
      historyExpanded: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
      historyCollapsed: { open: false, locked: false, arrow: 'none' },
      historyCollapsedBeforeRun: { open: false, locked: false, arrow: 'none' },
    },
    crossPhase: {
      running: crossPhaseFrame(),
      done: crossPhaseFrame({ result: { top: 258, left: 32, width: 456, height: 170 } }),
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

/** 只改跨相位双帧里的一帧（可覆盖任一节点/样式），其余沿用合法基线。 */
function withCrossPhase(patch: {
  readonly running?: Partial<CrossPhaseFrame>
  readonly done?: Partial<CrossPhaseFrame>
}): OptimizeEvidence {
  const base = passEvidence()
  const crossPhase = base.crossPhase as NonNullable<OptimizeEvidence['crossPhase']>
  return {
    ...base,
    crossPhase: {
      running: { ...(crossPhase.running as CrossPhaseFrame), ...(patch.running ?? {}) },
      done: { ...(crossPhase.done as CrossPhaseFrame), ...(patch.done ?? {}) },
    },
  }
}

/** 以通过基线为底，覆盖三区布局的某几项，生成失败用例证据。 */
function withRegionLayout(
  overrides: Partial<NonNullable<OptimizeEvidence['regionLayout']>> = {},
): OptimizeEvidence {
  const base = passEvidence().regionLayout
  return {
    ...passEvidence(),
    regionLayout: {
      order: overrides.order ?? base?.order ?? [],
      headers: overrides.headers ?? base?.headers ?? [],
      bodies: overrides.bodies ?? base?.bodies ?? [],
      tokens: 'tokens' in overrides ? overrides.tokens : (base?.tokens ?? null),
      scrollbarGutter:
        'scrollbarGutter' in overrides ? overrides.scrollbarGutter : base?.scrollbarGutter,
    },
  }
}

/** 按需改写基线里的区域头；每个用例拿到独立副本。 */
function mapHeaders(change: (header: RegionHeadStyle) => RegionHeadStyle): RegionHeadStyle[] {
  return (passEvidence().regionLayout?.headers ?? []).map((header) => change({ ...header }))
}

/** 按需改写基线里的正文样式；每个用例拿到独立副本。 */
function mapBodies(change: (body: RegionBodyStyle) => RegionBodyStyle): RegionBodyStyle[] {
  return (passEvidence().regionLayout?.bodies ?? []).map((body) => change({ ...body }))
}

function expectFail(evidence: OptimizeEvidence, ...needles: string[]): void {
  const result = evaluateOptimizeEvidence(evidence)
  assert.equal(result.ok, false)
  for (const needle of needles) assert.ok(result.failures.some((one) => one.includes(needle)))
}

test('全部成立的证据判 PASS', () => {
  const result = evaluateOptimizeEvidence(passEvidence())
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('首次打开没有自动开始 → 失败', () => {
  expectFail({ ...passEvidence(), autoStarted: false }, '自动优化')
})

test('首次打开自动开始超过一次 → 失败', () => {
  expectFail({ ...passEvidence(), firstRunHits: 2 }, '只自动发起一次')
})

test('缺少首段前等待期证据 → 失败', () => {
  expectFail({ ...passEvidence(), beforeFirstDelta: null }, '缺少首段前等待期证据')
})

test('首段到达前渲染了结果 textarea → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      beforeFirstDelta: { resultTextareaCount: 1, statusText: '等待模型响应…' },
    },
    '首段到达前不应渲染结果 textarea',
  )
})

test('DONE 底部出现「关闭」→ 失败', () => {
  expectFail({ ...passEvidence(), footerButtons: ['优化', '关闭'] }, '底部不应出现')
})

test('首次 DONE 缺少历史区证据 → 失败', () => {
  expectFail({ ...passEvidence(), historyEmpty: null }, '缺少首次 DONE 历史区证据')
})

test('无历史组时隐藏历史区 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      historyEmpty: {
        present: false,
        title: '历史优化',
        count: '（0）',
        emptyText: '暂无历史优化',
        open: false,
      },
    },
    '始终渲染历史优化区',
  )
})

test('无历史时标题计数不是 0 或缺少空态文案 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      historyEmpty: {
        present: true,
        title: '历史优化',
        count: '（1）',
        emptyText: '没有内容',
        open: false,
      },
    },
    '区域头计数应为「（0）」',
    '暂无历史优化',
  )
})

test('三区顺序错误 → 失败', () => {
  expectFail(withRegionLayout({ order: ['optimize', 'original', 'history'] }), '三区顺序')
})

test('主卡片滚动容器没有预留稳定滚动条槽 → 失败', () => {
  expectFail(withRegionLayout({ scrollbarGutter: 'auto' }), 'scrollbar-gutter 应为 stable')
})

test('缺少主卡片滚动条槽证据 → 失败', () => {
  expectFail(withRegionLayout({ scrollbarGutter: undefined }), 'scrollbar-gutter 应为 stable')
})

test('探针读不到滚动容器时记 null → 失败', () => {
  expectFail(withRegionLayout({ scrollbarGutter: null }), 'scrollbar-gutter 应为 stable')
})

test('区域标题字号或字重不统一 → 失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({
        ...header,
        fontSize: header.region === 'history' ? '12px' : header.fontSize,
        fontWeight: header.region === 'optimize' ? '500' : header.fontWeight,
      })),
    }),
    '13px/600',
  )
})

test('区域箭头尺寸不是 16px → 失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({
        ...header,
        arrowFontSize: header.region === 'original' ? '20px' : header.arrowFontSize,
      })),
    }),
    '折叠区箭头字号应为 16px',
  )
})

test('三区箭头间距一起被改歪 → 绝对值断言失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({ ...header, arrowGap: '4px' })),
    }),
    '区域箭头与标题间距应为 8px',
  )
})

test('三区箭头间距不等 → 互等断言失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({
        ...header,
        arrowGap: header.region === 'optimize' ? '4px' : header.arrowGap,
      })),
    }),
    '三区区域头 arrowGap 应相等',
  )
})

test('三区 meta 颜色一起被改成 primary → token 绝对值断言失败（互等挡不住）', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({ ...header, metaColor: 'rgb(31, 35, 41)' })),
    }),
    'meta 颜色应等于 tertiary token',
  )
})

test('单区 meta 颜色漂移 → 互等断言失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({
        ...header,
        metaColor: header.region === 'history' ? 'rgb(31, 35, 41)' : header.metaColor,
      })),
    }),
    '三区区域头 metaColor 应相等',
  )
})

test('meta 与标题同色（color 规则被改挂成 inherit）→ 反向不等式失败', () => {
  expectFail(
    withRegionLayout({
      headers: mapHeaders((header) => ({ ...header, metaColor: 'rgb(31, 35, 41)' })),
    }),
    'meta 颜色不应与标题同色',
  )
})

test('区域头证据为空时 token 断言不空转 → 失败', () => {
  expectFail(withRegionLayout({ headers: [] }), '三区区域头样式证据为空')
})

test('缺少宿主 token 证据 → 失败（不许跳过）', () => {
  expectFail(withRegionLayout({ tokens: null }), '缺少宿主 token 解析色证据')
})

test('三区正文容器的字体或内边距不等 → 失败（互等断言不是只看标题）', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) => ({
        ...body,
        fontSize: body.region === 'history' ? '13px' : body.fontSize,
        paddingLeft: body.region === 'original' ? '8px' : body.paddingLeft,
      })),
    }),
    '三区正文容器 fontSize 应相等',
    '三区正文容器 paddingLeft 应相等',
  )
})

test('原始区与历史区只读正文的边框色或换行策略不等 → 失败', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'history'
          ? { ...body, borderTopColor: 'rgb(1, 2, 3)', overflowWrap: 'normal' }
          : body,
      ),
    }),
    '只读正文容器 borderTopColor 应相等',
    '只读正文容器 overflowWrap 应相等',
  )
})

test('原始区正文被塞进结果框的最小高 → 失败', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'original' ? { ...body, minHeight: '160px' } : body,
      ),
    }),
    '不应设最小高',
  )
})

test('优化区正文被塞进 160px 最小高 → 失败', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'optimize' ? { ...body, minHeight: '160px' } : body,
      ),
    }),
    '不应设最小高',
  )
})

test('优化区正文被塞进 1px 正数最小高 → 失败（拦任何正像素值）', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'optimize' ? { ...body, minHeight: '1px' } : body,
      ),
    }),
    '不应设最小高',
  )
})

test('结果编辑框边框色与只读正文撞值 → 失败（反向断言不许恒假）', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'optimize' ? { ...body, borderTopColor: 'rgb(228, 231, 236)' } : body,
      ),
    }),
    '结果编辑框 borderTopColor 不应与只读正文同',
  )
})

test('三区正文换行策略均为 anywhere → 通过（06 §8：只读与编辑正文统一 overflow-wrap）', () => {
  const result = evaluateOptimizeEvidence(
    withRegionLayout({
      bodies: mapBodies((body) => ({ ...body, overflowWrap: 'anywhere' })),
    }),
  )
  assert.deepEqual(result, { ok: true, failures: [] })
})

test('READY 相位主按钮不是「优化」→ 失败', () => {
  expectFail(
    { ...passEvidence(), readyPrimaryButtons: ['开始优化'] },
    'READY 卡片内应只有一个主按钮',
  )
})

test('READY 相位出现两个主按钮 → 失败', () => {
  expectFail(
    { ...passEvidence(), readyPrimaryButtons: ['优化', '优化'] },
    'READY 卡片内应只有一个主按钮',
  )
})

test('ERROR 相位主按钮不是「优化」→ 失败', () => {
  expectFail({ ...passEvidence(), errorPrimaryButtons: ['重试'] }, 'ERROR 卡片内应只有一个主按钮')
})

test('编辑框 overflow-wrap 单独退成 break-word → 失败（绝对值断言）', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) =>
        body.region === 'optimize' ? { ...body, overflowWrap: 'break-word' } : body,
      ),
    }),
    'optimize 正文 overflow-wrap 应为 anywhere',
  )
})

test('三区一起退成 break-word → 失败（互等挡不住，绝对值挡住）', () => {
  expectFail(
    withRegionLayout({
      bodies: mapBodies((body) => ({ ...body, overflowWrap: 'break-word' })),
    }),
    '正文 overflow-wrap 应为 anywhere',
  )
})

test('原始提示词未默认折叠 → 失败', () => {
  expectFail({ ...passEvidence(), originalCollapsed: false }, '默认折叠')
})

test('原始提示词未排在结果之前 → 失败', () => {
  expectFail({ ...passEvidence(), originalBeforeResult: false }, '原始提示词应排在结果块之前')
})

test('模板下拉不在顶部模板条 → 失败', () => {
  expectFail({ ...passEvidence(), templateBarContainsTemplate: false }, '顶部模板条内')
})

test('模板下拉仍留在底部运行栏 → 失败', () => {
  expectFail({ ...passEvidence(), templateNotInRunbar: false }, '不应再位于底部运行栏')
})

test('顶部模板条缺作用域副标 → 失败', () => {
  expectFail({ ...passEvidence(), hasTemplateHint: false }, '作用域副标')
})

test('残留「当前选中版本」标签 → 失败', () => {
  expectFail({ ...passEvidence(), currentLabelPresent: true }, '当前选中版本')
})

test('焦点环缺失或不足 2px → 失败', () => {
  expectFail({ ...passEvidence(), focusRingWidth: 0 }, '焦点环')
})

test('矮视口未切居中弹层 → 失败', () => {
  expectFail({ ...passEvidence(), centeredLayout: false }, '居中弹层')
})

test('结果不可编辑或编辑未生效 → 失败', () => {
  expectFail(
    { ...passEvidence(), doneEditable: false, editApplied: false },
    '可编辑 textarea',
    '就地编辑未生效',
  )
})

test('DONE 结果区仍有视图切换控件 → 失败', () => {
  expectFail({ ...passEvidence(), resultViewSwitchCount: 2 }, '不应再有结果视图切换控件')
})

test('DONE 结果 textarea 数量不为 1 → 失败', () => {
  expectFail({ ...passEvidence(), doneResultTextareaCount: 2 }, '应恰有 1 个结果 textarea')
})

test('继续优化界面模板项数不为 1 或底部多出动作 → 失败', () => {
  expectFail(
    { ...passEvidence(), iterateTemplateOptionCount: 2, iterateFooterButtons: ['提交', '取消'] },
    '只有 1 项',
    '底部应只有',
  )
})

test('关闭继续优化界面后离开 DONE 或丢掉编辑 → 失败', () => {
  expectFail(
    { ...passEvidence(), iterateClosedStaysDone: false, resultStillEdited: false },
    '仍停在 DONE',
    '编辑内容丢失',
  )
})

test('错误态底部不是唯一「优化」或模板被锁 → 失败', () => {
  expectFail(
    { ...passEvidence(), errorFooterButtons: ['重试'], errorTemplateDisabled: true },
    '错误态底部应只有',
    '错误态模板不应被锁',
  )
})

test('错误块不在优化区、错误横幅跑到 compare 顶部 → 失败', () => {
  expectFail(
    {
      ...passEvidence(),
      errorBlockInOptRegion: false,
      errorBannerInOptRegion: false,
      errorBannerOutsideOptRegion: true,
    },
    '错误块应位于优化工作区内容位',
    '错误横幅应位于优化区错误块内',
    '错误横幅不应渲染在 compare 顶部',
  )
})

test('DONE 结果为空 → 失败', () => {
  expectFail({ ...passEvidence(), doneText: '   ' }, '结果为空')
})

test('结果动作行缺「继续优化」→ 失败', () => {
  expectFail({ ...passEvidence(), actions: ['复制', '替换'] }, '继续优化')
})

test('复制内容与结果不一致 → 失败', () => {
  expectFail({ ...passEvidence(), clipboardMatchesResult: false }, '复制内容')
})

test('替换写回内容与结果不一致 → 失败', () => {
  expectFail({ ...passEvidence(), composerMatchesResult: false }, '替换写回')
})

test('关闭后卡片仍在 → 失败', () => {
  expectFail({ ...passEvidence(), cardAfterClose: 1 }, '关闭后卡片仍在')
})

test('中止后卡片仍在 → 失败', () => {
  expectFail({ ...passEvidence(), cardAfterAbort: 1 }, '中止后卡片仍在')
})

test('空草稿仍打开卡片 → 失败', () => {
  expectFail({ ...passEvidence(), emptyCardCount: 1 }, '空草稿仍打开卡片')
})

test('空草稿没有弹提示语 → 失败', () => {
  expectFail({ ...passEvidence(), emptyToastText: '别的提示' }, '请在输入内容之后重试')
})

test('没有 optimize 的 200 响应 → 失败', () => {
  const result = evaluateOptimizeEvidence({
    ...passEvidence(),
    responses: [{ url: 'http://127.0.0.1:3099/dsh-prompt-optimizer/templates', status: 200 }],
  })
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('optimize')))
})

test('DONE 底部多出按钮 → 失败', () => {
  expectFail({ ...passEvidence(), footerButtons: ['优化', '关闭'] }, 'DONE 底部应只有')
})

test('继续优化界面底部多出按钮 → 失败', () => {
  expectFail(
    { ...passEvidence(), iterateFooterButtons: ['提交', '取消'] },
    '继续优化界面底部应只有',
  )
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
  expectFail(withRunning({ title: '结果' }), '区域头「优化工作区」')
})

test('运行期优化区仍是 details → 失败', () => {
  expectFail(
    withRunning({
      optimize: {
        open: true,
        locked: false,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: true,
        arrowHidden: true,
        headerInteractive: false,
      },
    }),
    '不应是 details',
  )
})

test('运行期优化区带 aria-disabled → 失败', () => {
  expectFail(
    withRunning({
      optimize: {
        open: true,
        locked: true,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
    }),
    '不应带 aria-disabled',
  )
})

test('运行期优化区区域头可交互 → 失败', () => {
  expectFail(
    withRunning({
      optimize: {
        open: true,
        locked: false,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: true,
      },
    }),
    '区域头不应可交互',
  )
})

test('运行期优化区出现折叠箭头 → 失败', () => {
  expectFail(
    withRunning({
      optimize: {
        open: true,
        locked: false,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: false,
        arrowHidden: false,
        headerInteractive: false,
      },
    }),
    '运行期优化区不应渲染折叠箭头',
  )
})

test('运行期原始区未锁定 → 失败', () => {
  expectFail(
    withRunning({ original: { open: false, locked: false, arrow: 'none' } }),
    '原始提示词区应锁定',
  )
})

test('运行期历史区被强制展开 → 失败', () => {
  expectFail(
    withRunning({ history: { open: true, locked: true, arrow: 'matrix(0, 1, -1, 0, 0, 0)' } }),
    '保持当前折叠态',
  )
})

test('运行期历史区未锁定 → 失败', () => {
  expectFail(
    withRunning({ history: { open: false, locked: false, arrow: 'none' } }),
    '历史区应锁定',
  )
})

test('运行期缺少历史区 → 失败', () => {
  expectFail(withRunning({ history: null }), '未找到历史区')
})

test('缺少运行期区头同帧证据 → 失败', () => {
  expectFail(withRunning({ heads: null }), '缺少运行期区头同帧证据')
})

test('运行期两个区头不同帧 → 失败', () => {
  expectFail(
    withHeads({ history: { top: 1460, bottom: 1490 }, viewportHeight: 900, sameFrame: false }),
    '应落在同一帧',
  )
})

test('运行期区头矩形缺失 → 失败', () => {
  expectFail(withHeads({ history: null, sameFrame: false }), '区头矩形缺失')
})

test('DONE 优化区带 aria-disabled → 失败', () => {
  expectFail(
    withRegions({
      optimizeExpanded: {
        open: true,
        locked: true,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
    }),
    '不应带 aria-disabled',
  )
})

test('DONE 原始区未解锁 → 失败', () => {
  expectFail(
    withRegions({ originalCollapsed: { open: false, locked: true, arrow: 'none' } }),
    '原始区应解锁',
  )
})

test('DONE 历史区未解锁 → 失败', () => {
  expectFail(
    withRegions({ historyCollapsed: { open: false, locked: true, arrow: 'none' } }),
    '历史区应解锁',
  )
})

test('DONE 原始区未默认折叠 → 失败', () => {
  expectFail(
    withRegions({
      originalCollapsed: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
    '原始区应默认折叠',
  )
})

test('DONE 历史区未默认折叠 → 失败', () => {
  expectFail(
    withRegions({
      historyCollapsed: { open: true, locked: false, arrow: 'matrix(0, 1, -1, 0, 0, 0)' },
    }),
    '历史区应默认折叠',
  )
})

test('DONE 优化区出现折叠箭头 → 失败', () => {
  expectFail(
    withRegions({
      optimizeAfterClick: {
        open: true,
        locked: false,
        arrow: 'none',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
    }),
    '不应改变箭头样式',
  )
})

test('DONE 点击优化区区域头后收起 → 失败', () => {
  expectFail(
    withRegions({
      optimizeAfterClick: {
        open: false,
        locked: false,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
        isDetails: false,
        arrowHidden: true,
        headerInteractive: false,
      },
    }),
    '仍应保持静态展开',
  )
})

test('原始区两态箭头相同 → 失败', () => {
  expectFail(
    withRegions({ originalExpanded: { open: true, locked: false, arrow: 'none' } }),
    '原始区折叠箭头应随开合两态不同',
  )
})

test('历史区两态箭头相同 → 失败', () => {
  expectFail(
    withRegions({ historyExpanded: { open: true, locked: false, arrow: 'none' } }),
    '历史区折叠箭头应随开合两态不同',
  )
})

test('DONE 历史区运行前未折叠 → 失败', () => {
  expectFail(
    withRegions({
      historyCollapsedBeforeRun: {
        open: true,
        locked: false,
        arrow: 'matrix(0, 1, -1, 0, 0, 0)',
      },
    }),
    '运行前应已折叠回默认态',
  )
})

test('缺少跨相位双帧证据 → 失败', () => {
  const evidence = passEvidence()
  delete evidence.crossPhase
  const result = evaluateOptimizeEvidence(evidence)
  assert.equal(result.ok, false)
  assert.ok(result.failures.some((one) => one.includes('缺少跨相位双帧证据')))
})

test('跨相位优化区 top 差 2px → 失败', () => {
  expectFail(
    withCrossPhase({ done: { optRegion: { top: 152, left: 32, width: 456, height: 240 } } }),
    '两态优化区 top',
  )
})

test('跨相位结果框字体族不同 → 失败', () => {
  expectFail(
    withCrossPhase({
      done: { resultStyle: { ...CROSS_PHASE_RESULT_STYLE, fontFamily: 'monospace' } },
    }),
    'fontFamily',
  )
})

test('跨相位底部信息行 min-height < 20 → 失败', () => {
  expectFail(
    withCrossPhase({
      done: { foot: { top: 436, left: 32, width: 456, height: 34, minHeight: 12 } },
    }),
    'min-height',
  )
})

test('跨相位底部信息行 min-height 非数值（字符串 / NaN）→ 失败', () => {
  expectFail(
    withCrossPhase({
      done: {
        foot: {
          top: 436,
          left: 32,
          width: 456,
          height: 34,
          minHeight: '30px' as unknown as number,
        },
      },
    }),
    '有限数值',
  )
  expectFail(
    withCrossPhase({
      done: {
        foot: { top: 436, left: 32, width: 456, height: 34, minHeight: Number.NaN },
      },
    }),
    '有限数值',
  )
})

test('跨相位 DONE 结果框高度差 41px → 失败', () => {
  expectFail(
    withCrossPhase({ done: { result: { top: 258, left: 32, width: 456, height: 201 } } }),
    '高度差',
  )
})

test('跨相位优化区 left 差 0.5px → 失败', () => {
  expectFail(
    withCrossPhase({ done: { optRegion: { top: 150, left: 32.5, width: 456, height: 240 } } }),
    'left 应完全相等',
  )
})
