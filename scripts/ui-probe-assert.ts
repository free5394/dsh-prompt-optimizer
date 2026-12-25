/**
 * `scripts/ui-optimize-probe.mjs` 写出的 evidence.json 的判定口径。
 *
 * 探针只负责「记录真实宿主里看到了什么」，判定放在这里：它决定 `verify:ui` 是否
 * 以非零退出，从而让「界面行为没被验证」变成可见失败，而不是一份躺在 `.scratch/`
 * 里的 JSON。纯函数、无 IO，便于逐条单测。
 *
 * 判定项来自 `docs/spec/06-ui.md` §3/§4/§7：首次打开自动开始、三区固定布局、
 * 优化工作区始终展开不可折叠、DONE 才在结果右下角出现「复制」「替换」「继续优化」、
 * 空草稿不打开卡片只弹 toast。
 */

export interface ProbeResponse {
  url: string
  status: number
}

/** 单个受控折叠区在某一相位的 DOM 快照（06-ui.md §4 区域头 / §8 折叠）。 */
export interface RegionSnapshot {
  /** details 是否展开。 */
  readonly open: boolean
  /** summary 是否锁定（aria-disabled === 'true'）。 */
  readonly locked: boolean
  /** summary `::before` 折叠箭头的计算样式 transform：展开为旋转矩阵、折叠为 none。 */
  readonly arrow: string
  /** 区域标题文本（优化区与原始/历史共用同一锚点）。 */
  readonly title?: string | null
  /** 该区域是否由 details 包裹（优化区应为 false）。 */
  readonly isDetails?: boolean
  /** 静态箭头是否对辅助技术隐藏（优化区应为 true）。 */
  readonly arrowHidden?: boolean | null
  /** 区域头是否可交互（summary/button/tabindex/role=button/aria-disabled）。 */
  readonly headerInteractive?: boolean
}

/** 区头相对视口的矩形（px）。 */
export interface RegionHeadRect {
  readonly top: number
  readonly bottom: number
}

/**
 * 运行期区头同帧取证：截图那一刻「优化工作区」与「历史优化」的区头位置。
 *
 * 探针只记录矩形与视口高，`sameFrame` 按 `optimize.top >= 0 && history.bottom <=
 * viewportHeight` 算出。判定侧不采信它：先判矩形齐全，再判 `sameFrame` 为真。
 */
export interface RegionHeads {
  readonly optimize: RegionHeadRect | null
  readonly history: RegionHeadRect | null
  readonly viewportHeight: number
  readonly sameFrame: boolean
}

/** 跨相位双帧里一个节点的矩形（px，getBoundingClientRect 原值）。 */
export interface CrossPhaseRect {
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
}

/** 底部信息行矩形 + 计算样式 min-height（px）。 */
export interface CrossPhaseFoot extends CrossPhaseRect {
  readonly minHeight: number
}

/** 结果框关键计算样式：运行期与 DONE 逐项必须相等（仅描边色与可编辑性允许不同）。 */
export interface CrossPhaseResultStyle {
  readonly padding: string
  readonly margin: string
  readonly borderTopWidth: string
  readonly borderRadius: string
  readonly fontFamily: string
  readonly fontSize: string
  readonly lineHeight: string
}

/** 单帧：优化区各层节点矩形 + 结果框样式 + 底部信息行（06 §4 跨相位同构）。 */
export interface CrossPhaseFrame {
  readonly compare: CrossPhaseRect | null
  readonly original: CrossPhaseRect | null
  readonly optRegion: CrossPhaseRect | null
  readonly regionHead: CrossPhaseRect | null
  readonly optHead: CrossPhaseRect | null
  readonly result: CrossPhaseRect | null
  readonly resultStyle: CrossPhaseResultStyle | null
  readonly foot: CrossPhaseFoot | null
}

/** 运行期（首 delta 后）与 DONE 两帧；缺任一即判失败。 */
export interface CrossPhaseEvidence {
  readonly running: CrossPhaseFrame | null
  readonly done: CrossPhaseFrame | null
}

export interface OptimizeEvidence {
  /** 首次打开是否自动进入 RUNNING。 */
  autoStarted?: boolean
  /** 首段到达前（等待期）的结果框快照：此时不得渲染结果 textarea（06-ui.md §3 RUNNING）。 */
  beforeFirstDelta?: {
    readonly resultTextareaCount: number
    readonly statusText: string | null
  } | null
  /** 首次打开到 DONE 之间的 optimize 请求次数（应恰好 1 次）。 */
  firstRunHits?: number | null
  /** 首次 DONE 时历史区的常显/空态证据。 */
  historyEmpty?: {
    readonly present: boolean
    readonly title: string | null
    /** 区域头 meta 槽位的计数文本（「（0）」）。 */
    readonly count?: string | null
    readonly emptyText: string | null
    readonly open: boolean
  } | null
  /** 三区固定布局：DOM 顺序、区域头与正文的逐项计算样式（06 §5）。 */
  regionLayout?: {
    readonly order: string[]
    readonly headers: readonly RegionHeadStyle[]
    readonly bodies: readonly RegionBodyStyle[]
    /** 宿主 token 的解析色；三区颜色要等于对应 token，才能挡住「三区一起漂」。 */
    readonly tokens?: RegionTokens | null
    /** 主卡片滚动容器的 scrollbar-gutter 计算值，应为 stable（06 §4/§12）；读不到记 null。 */
    readonly scrollbarGutter?: string | null
  } | null
  doneText?: string
  actions?: string[]
  footerButtons?: string[]
  /** DONE 卡片内看起来是主按钮的按钮文案（06 §6：同一相位至多一个主按钮）。 */
  primaryButtons?: string[]
  /** DONE 稳定态重采的主按钮文案（与 primaryButtons 互证）。 */
  donePrimaryButtons?: string[]
  /** READY 相位（打开卡片、自动开始前）看似主按钮的按钮文案：只允许「优化」。 */
  readyPrimaryButtons?: string[]
  /** ERROR 相位看似主按钮的按钮文案：只允许「优化」。 */
  errorPrimaryButtons?: string[]
  originalCollapsed?: boolean
  originalReadonly?: boolean
  doneEditable?: boolean
  /** 结果区切换控件（分段胶囊、旧 tab 与 tablist）的数量；应为 0，06 §4。 */
  resultViewSwitchCount?: number
  /** DONE 结果 textarea 数量；应为 1，06 §4。 */
  doneResultTextareaCount?: number
  /** 单一结果 textarea 的文本，应与结果同一 version.text（06 §4）。 */
  doneEditableText?: string
  /** 结果动作行是否位于优化区内（06 §4）。 */
  actionsInOptRegion?: boolean
  /** 结果动作行是否在历史区之上（06 §4）。 */
  actionsBeforeHistory?: boolean
  /** 主卡片内层独立滚动容器数量（应为 0，06 §12 单层滚动）。 */
  innerScrollers?: number
  /** 模板条「模板」标签样式：nowrap / 不收缩 / 字间距（06 §2）。 */
  templateLabelStyle?: {
    readonly singleLine: boolean
    readonly whiteSpace: string
    readonly flexGrow: string
    readonly letterSpacing: number
  } | null
  editApplied?: boolean
  /** 原始块是否排在结果块之前（v3 定稿：原始区位于优化区之上）。 */
  originalBeforeResult?: boolean
  /** 模板下拉是否位于顶部模板条（R1）。 */
  templateBarContainsTemplate?: boolean
  /** 模板下拉是否已不在底部运行栏（R1，应为 true）。 */
  templateNotInRunbar?: boolean
  /** 顶部模板条是否位于原始提示词之前（R1）。 */
  templateBarBeforeOriginal?: boolean
  /** 顶部模板条是否常显作用域副标（R1）。 */
  hasTemplateHint?: boolean
  /** 是否仍残留「当前选中版本」标签（#87 D2，应为 false）。 */
  currentLabelPresent?: boolean
  /** 主按钮/关闭/版本 chip 的焦点环外描边宽度（px，应 ≥2）。 */
  focusRingWidth?: number | null
  /** 矮视口下卡片是否切到居中弹层（#87 D5）。 */
  centeredLayout?: boolean
  clipboardMatchesResult?: boolean
  clipboardMatchesEdited?: boolean
  iterateTemplateOptionCount?: number
  iterateTemplateDisabled?: boolean
  iterateFooterButtons?: string[]
  iterateClosedStaysDone?: boolean
  resultStillEdited?: boolean
  errorFooterButtons?: string[]
  errorTemplateDisabled?: boolean
  /** ERROR 错误块是否位于优化工作区内容位（06-ui §3 ERROR）。 */
  errorBlockInOptRegion?: boolean
  /** 错误横幅是否位于优化区错误块内。 */
  errorBannerInOptRegion?: boolean
  /** 错误横幅是否错误地渲染在 compare 顶部（原始区之前）。 */
  errorBannerOutsideOptRegion?: boolean
  composerMatchesResult?: boolean
  cardAfterClose?: number
  cardAfterAbort?: number
  emptyCardCount?: number
  emptyToastText?: string
  /** 运行期（RUNNING/STOPPING）三区快照：区域头标题与原始/优化/历史（历史区常显）。 */
  running?: {
    readonly title: string | null
    readonly original: RegionSnapshot | null
    readonly optimize: RegionSnapshot | null
    readonly history: RegionSnapshot | null
    /** 运行期卡片内看似主按钮的按钮文案（只允许「停止」）。 */
    readonly primaryButtons?: string[]
    /** 两个区头的矩形与是否同帧；探针在截图那一刻写入，缺了就算这项没验。 */
    readonly heads?: RegionHeads | null
  }
  /** DONE 三区快照：原始/优化/历史各采展开与折叠两态，用于验证箭头随开合。 */
  regions?: {
    readonly originalExpanded: RegionSnapshot | null
    readonly originalCollapsed: RegionSnapshot | null
    readonly optimizeExpanded: RegionSnapshot | null
    readonly optimizeAfterClick: RegionSnapshot | null
    readonly historyExpanded: RegionSnapshot | null
    readonly historyCollapsed: RegionSnapshot | null
    readonly historyCollapsedBeforeRun: RegionSnapshot | null
  }
  /** 跨相位双帧（运行期 / DONE）：逐区域矩形与结果框样式（计划 §4.6）。 */
  crossPhase?: CrossPhaseEvidence | null
  responses?: ProbeResponse[]
}

export interface AssertionResult {
  ok: boolean
  failures: string[]
}

/** DONE 结果右下角的三个动作（06-ui.md §4 DONE 行）。 */
const RESULT_ACTIONS = ['复制', '替换', '继续优化'] as const

/** 空草稿提示语（06-ui.md §4 的 EMPTY 说明）。 */
const EMPTY_TOAST = '请在输入内容之后重试'

/** 底部关闭按钮文案；底部任何状态都不应出现（AC-51）。 */
const FOOTER_CLOSE = '关闭'

/** 跨相位几何容差（px）：top 允许的位移；left/width 要求完全相等。 */
const CROSS_PHASE_TOP_TOLERANCE = 0.5
/** DONE 相对运行期的结果框高度差上限（px）。 */
const CROSS_PHASE_HEIGHT_DELTA_MAX = 40
/** 底部信息行最小高度（px，06 §4 跨相位同构）。 */
const CROSS_PHASE_FOOT_MIN_HEIGHT = 20
/**
 * 宿主 token 的解析色，用于 token 级绝对值断言。
 *
 * 三区互等 + 非空只能证明「三区一样且采到了」；三区一起把 tertiary 改成 primary
 * 时仍然成立，所以还要拿 token 本身当参照（06 §5 / ADR-013 写的正是 tertiary）。
 */
/**
 * 宿主 token 的解析色。
 *
 * 已知盲区：两个 token 同时未定义时，`var()` 会回落成继承色，这三个参照值会与三区真实
 * 颜色一起退化、逐项相等。补定义判定需要一条与两个 token 值必然不同的基线，当前做不到
 * （卡片自身的 `color` 就是 primary），故只登记，见总审核报告「后继项」。
 */
export interface RegionTokens {
  readonly labelPrimary: string
  readonly labelTertiary: string
  readonly borderL1: string
  readonly borderL2: string
}

/** 一个区域头的关键计算样式；`region` 与 `title` 用于定位，其余参与三区互等。 */
export interface RegionHeadStyle {
  readonly region: string
  readonly hasHead: boolean
  readonly title: string | null
  readonly fontSize?: string
  readonly fontWeight?: string
  readonly lineHeight?: string
  readonly color?: string
  readonly headGap?: string
  readonly headMarginBottom?: string
  readonly arrowFontSize?: string
  readonly arrowColor?: string
  readonly arrowGap?: string
  readonly metaFontSize?: string
  readonly metaColor?: string
}

/** 一个区域正文容器的关键计算样式；三区 `minHeight` 都不得设（06 §4/§12）。 */
export interface RegionBodyStyle {
  readonly region: string
  readonly present: boolean
  readonly fontFamily?: string
  readonly fontSize?: string
  readonly lineHeight?: string
  readonly color?: string
  readonly backgroundColor?: string
  readonly borderTopWidth?: string
  readonly borderTopColor?: string
  readonly borderRadius?: string
  readonly paddingTop?: string
  readonly paddingRight?: string
  readonly paddingBottom?: string
  readonly paddingLeft?: string
  readonly marginTop?: string
  readonly whiteSpace?: string
  readonly overflowWrap?: string
  readonly minHeight?: string
}

/** 区域头参与三区互等的字段（只有 `region` / `title` 用于定位，不参与比较）。 */
const REGION_HEAD_SHARED_FIELDS = [
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'headGap',
  'headMarginBottom',
  'arrowFontSize',
  'arrowColor',
  'arrowGap',
  'metaFontSize',
  'metaColor',
] as const

/** 三区正文共同互等的字段；`minHeight` 单独判（三区都不得设最小高）。 */
const REGION_BODY_SHARED_FIELDS = [
  'fontFamily',
  'fontSize',
  'lineHeight',
  'color',
  'backgroundColor',
  'borderTopWidth',
  'borderRadius',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'marginTop',
  'whiteSpace',
] as const

/**
 * 两块只读正文（原始区 / 历史区）之间须互等的字段。两块都是只读正文，
 * `border-top-color` 取同一边框 token、`overflow-wrap` 同为 `anywhere`（06 §8）。
 */
const READONLY_BODY_SHARED_FIELDS = ['borderTopColor', 'overflowWrap'] as const

/** 结果框必须两态逐项相等的计算样式字段。 */
const CROSS_PHASE_STYLE_FIELDS = [
  'padding',
  'margin',
  'borderTopWidth',
  'borderRadius',
  'fontFamily',
  'fontSize',
  'lineHeight',
] as const

/** 可优化与错误态复用的主按钮文案（06-ui.md §7）。 */
const START_BUTTON = '优化'
/** DONE 态底部主按钮文案（R-04：对齐原型 primary lg，由「优化」改为「优化」）。 */
const DONE_MAIN_BUTTON = '优化'
const CONTINUE_OPTIMIZE = '继续优化'

/** 继续优化界面底部唯一动作（06-ui.md §14）。 */
const ITERATE_SUBMIT = '提交'

/**
 * 三区区域头逐字段互等：以第一区为基准，其余两区逐项比。
 *
 * 只在三区都采到区域头时判——缺区域头已由上面的 `hasHead` 断言报过，这里不重复报。
 * 返回是否三区齐全（调用方据此决定要不要再做绝对值断言）。
 */
function assertRegionsEqual<T extends { readonly region: string }>(
  list: readonly T[],
  fields: readonly (keyof T & string)[],
  failures: string[],
  label: string,
): boolean {
  if (list.length !== 3) return false
  for (const field of fields) {
    // 折叠区才有箭头的字段（arrowFontSize/arrowColor/arrowGap）：优化区是普通容器、区域头
    // 不带箭头，字段为空串；互等只在带箭头的区之间做（06 §5）。
    const present = list.filter(
      (item) => !field.startsWith('arrow') || String(item[field] ?? '') !== '',
    )
    if (present.length === 0) continue
    const [base, ...rest] = present
    if (base === undefined) continue
    for (const other of rest) {
      if (base[field] !== other[field]) {
        failures.push(
          `三区${label} ${field} 应相等：${base.region} 为 ${String(base[field] ?? '未测')}、` +
            `${other.region} 为 ${String(other[field] ?? '未测')}`,
        )
      }
    }
  }
  return true
}
/**
 * 三区颜色与宿主 token 绑定判等：标题用 primary、箭头与 meta 用 tertiary（06 §5）。
 *
 * 缺 token 证据时显式判失败而不是跳过——跳过就等于这条断言不存在，正是 M1 的成因。
 */
function assertRegionTokens(
  headers: readonly RegionHeadStyle[],
  tokens: RegionTokens | null | undefined,
  failures: string[],
): void {
  if (tokens === undefined || tokens === null) {
    failures.push('缺少宿主 token 解析色证据 regionLayout.tokens：三区颜色无法与 token 绑定')
    return
  }

  // 空列表会让整个函数空转：颜色一条都不判，却仍算「通过」。
  if (headers.length === 0) {
    failures.push('三区区域头样式证据为空：token 级颜色断言无对象可比')
    return
  }
  for (const header of headers) {
    if (!header.hasHead) continue
    if (header.color !== tokens.labelPrimary) {
      failures.push(
        `${header.region} 标题颜色应等于 primary token（${tokens.labelPrimary}）：实际 ${header.color ?? '未测'}`,
      )
    }
    // 优化区是普通容器、区域头不带箭头（06 §4/§5）：无箭头时跳过这一项，由布局断言
    // 的「三区标题与 meta 互等 + 折叠区箭头存在」兜底。
    if (header.arrowColor !== undefined && header.arrowColor !== '') {
      if (header.arrowColor !== tokens.labelTertiary) {
        failures.push(
          `${header.region} 箭头颜色应等于 tertiary token（${tokens.labelTertiary}）：实际 ${header.arrowColor ?? '未测'}`,
        )
      }
    }
    if (header.metaColor !== tokens.labelTertiary) {
      failures.push(
        `${header.region} meta 颜色应等于 tertiary token（${tokens.labelTertiary}）：实际 ${header.metaColor ?? '未测'}`,
      )
    }
    // 反向不等式：只判「等于 tertiary」挡不住把 color 规则改挂到别的选择器再 `inherit`——
    // 那时 meta 与标题同色、仍等于 tertiary。meta 与标题必须不同色（06 §5：primary vs tertiary）。
    if (header.metaColor === header.color) {
      failures.push(
        `${header.region} meta 颜色不应与标题同色（标题 primary、meta tertiary）：两者都是 ${header.metaColor ?? '未测'}`,
      )
    }
  }
}

/**
 * 正文是否「没设最小高」：`none`/`auto`/缺测视为未设，像素值只有 `0px` 才算未设。
 * 用数值判而不是白名单，`1px`、`160px` 这类任何正像素值都拦得住。
 */
function isUnsetMinHeight(value: string | undefined): boolean {
  if (value === undefined || value === 'none' || value === 'auto') return true
  const pixels = /^(-?\d+(?:\.\d+)?)px$/.exec(value.trim())
  return pixels !== null && Number(pixels[1]) === 0
}

/**
 * 三区正文容器共同字段互等；两块只读正文之间另须互等 `borderTopColor` 与 `overflowWrap`，
 * 结果编辑框的静止态边框色须不等于只读正文边框 token（06 §4 唯一授权的合法差异）。
 * 并单独判 `min-height`：三区都不得大于内容高度（未设时 pre 计算值是 `0px`、textarea 是 `auto`、
 * jsdom 是 `none`，三者都算没设；任何正像素值都会把内容撑成最小高，`160px` 必须被拦）。
 */
function assertBodiesEqual(
  bodies: readonly RegionBodyStyle[],
  tokens: RegionTokens | null | undefined,
  failures: string[],
): void {
  if (bodies.length !== 3) {
    failures.push(`三区正文证据应有三段：实际 ${String(bodies.length)} 段`)
    return
  }
  const missing = bodies.filter((body) => !body.present).map((body) => body.region)
  if (missing.length > 0) {
    failures.push(
      `三区正文容器缺失：${missing.join('、')}（原始区 [data-dsh-po-original-text]、优化区 ` +
        '[data-dsh-po-result]、历史区首组 [data-dsh-po-result] 三者都应存在）',
    )
    return
  }
  assertRegionsEqual(bodies, REGION_BODY_SHARED_FIELDS, failures, '正文容器')
  const editable = bodies.find((body) => body.region === 'optimize')
  const [readonlyBase, readonlyOther] = bodies.filter((body) => body.region !== 'optimize')
  if (readonlyBase !== undefined && readonlyOther !== undefined) {
    for (const field of READONLY_BODY_SHARED_FIELDS) {
      if (readonlyBase[field] !== readonlyOther[field]) {
        failures.push(
          `只读正文容器 ${field} 应相等：${readonlyBase.region} 为 ${String(readonlyBase[field] ?? '未测')}、` +
            `${readonlyOther.region} 为 ${String(readonlyOther[field] ?? '未测')}`,
        )
      }
    }
  }
  // 绝对值断言（06 §8）：三区只读正文与结果编辑框的 overflow-wrap 都必须是 anywhere。
  // 只判互等挡不住「三区一起退成 break-word / normal」；edit 框曾单独回退时也看不出来。
  for (const body of bodies) {
    if (body.overflowWrap !== 'anywhere') {
      failures.push(
        `${body.region} 正文 overflow-wrap 应为 anywhere（06 §8）：实际 ${String(body.overflowWrap ?? '未测')}`,
      )
    }
  }
  if (editable !== undefined && readonlyBase !== undefined) {
    if (tokens !== undefined && tokens !== null) {
      if (editable.borderTopColor === tokens.borderL1) {
        failures.push(
          `结果编辑框 borderTopColor 不应与只读正文同为 ${tokens.borderL1}（border-l1 token）：` +
            `实际 ${String(editable.borderTopColor ?? '未测')}，参照值或断言已失效`,
        )
      }
      if (readonlyBase.borderTopColor !== tokens.borderL1) {
        failures.push(
          `只读正文容器 borderTopColor 应等于 border-l1 token（${tokens.borderL1}）：` +
            `实际 ${String(readonlyBase.borderTopColor ?? '未测')}`,
        )
      }
    }
  }
  for (const body of bodies) {
    if (!isUnsetMinHeight(body.minHeight)) {
      failures.push(`${body.region} 正文不应设最小高：实际 ${String(body.minHeight ?? '未测')}`)
    }
  }
}

/** 判定一次 `ui-optimize-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateOptimizeEvidence(evidence: OptimizeEvidence): AssertionResult {
  const failures: string[] = []

  if (evidence.autoStarted !== true) {
    failures.push('首次打开应自动优化：未观察到 RUNNING')
  }
  if (evidence.beforeFirstDelta === undefined || evidence.beforeFirstDelta === null) {
    failures.push('缺少首段前等待期证据 evidence.beforeFirstDelta：首段前不渲染结果框未被验证')
  } else {
    if (evidence.beforeFirstDelta.resultTextareaCount !== 0) {
      failures.push(
        `首段到达前不应渲染结果 textarea：实际 ${String(evidence.beforeFirstDelta.resultTextareaCount)} 个`,
      )
    }
    if (!(evidence.beforeFirstDelta.statusText ?? '').includes('等待模型响应')) {
      failures.push(
        `首段到达前状态文案应为「等待模型响应…」：实际 ${evidence.beforeFirstDelta.statusText ?? '未测'}`,
      )
    }
  }
  if (
    evidence.firstRunHits !== undefined &&
    evidence.firstRunHits !== null &&
    evidence.firstRunHits !== 1
  ) {
    failures.push(`首次打开应只自动发起一次优化：实际请求 ${String(evidence.firstRunHits)} 次`)
  }
  if (typeof evidence.doneText !== 'string' || evidence.doneText.trim().length === 0) {
    failures.push('DONE 结果为空：结果区没有可读文本（textarea 需按 value 读取）')
  }
  const actions = evidence.actions ?? []
  const missing = RESULT_ACTIONS.filter((one) => !actions.includes(one))
  if (missing.length > 0) {
    failures.push(`DONE 结果动作行缺少 ${missing.join('、')}：实际 ${actions.join('、') || '空'}`)
  }
  if (evidence.clipboardMatchesResult !== true) {
    failures.push('复制内容与结果不一致：剪贴板未拿到当前版本全文')
  }
  if (evidence.composerMatchesResult !== true) {
    failures.push('替换写回内容与结果不一致：输入框未整段写回当前版本')
  }
  if (evidence.cardAfterClose !== 0) {
    failures.push(`关闭后卡片仍在：期望 0 个，实际 ${String(evidence.cardAfterClose)}`)
  }
  if (evidence.cardAfterAbort !== 0) {
    failures.push(`中止后卡片仍在：期望 0 个，实际 ${String(evidence.cardAfterAbort)}`)
  }
  if (evidence.emptyCardCount !== 0) {
    failures.push(`空草稿仍打开卡片：期望 0 个，实际 ${String(evidence.emptyCardCount)}`)
  }
  if (!(evidence.emptyToastText ?? '').includes(EMPTY_TOAST)) {
    failures.push(`空草稿没有弹「${EMPTY_TOAST}」：实际 ${evidence.emptyToastText ?? '空'}`)
  }
  if (evidence.footerButtons !== undefined) {
    if (evidence.footerButtons.includes(FOOTER_CLOSE)) {
      failures.push(
        `DONE 底部不应出现「${FOOTER_CLOSE}」：关闭只走头部 X / Esc / 点卡片外 / 再点入口`,
      )
    }
    // 同样查「恰好一项」，多出任何按钮都不能只靠「含优化」混过去。
    if (evidence.footerButtons.length !== 1 || evidence.footerButtons[0] !== DONE_MAIN_BUTTON) {
      failures.push(
        `DONE 底部应只有「${DONE_MAIN_BUTTON}」：实际 ${evidence.footerButtons.join('、') || '空'}`,
      )
    }
  }
  // 06 §6：同一相位只允许一个主按钮——DONE 的唯一主按钮是「继续优化」；底部「优化」、
  // 「复制」「替换」都是次按钮。按计算样式判主按钮外观，不依赖类名。
  if (evidence.primaryButtons !== undefined) {
    const list = evidence.primaryButtons
    if (list.length !== 1 || list[0] !== CONTINUE_OPTIMIZE) {
      failures.push(
        `DONE 卡片内应只有一个主按钮「${CONTINUE_OPTIMIZE}」：实际 ${list.join('、') || '空'}`,
      )
    }
  }
  // 全相位主按钮计数（06 §6）：READY / ERROR 的唯一主按钮是「优化」，RUNNING / STOPPING 无主按钮。
  if (evidence.readyPrimaryButtons !== undefined) {
    const list = evidence.readyPrimaryButtons
    if (list.length !== 1 || list[0] !== START_BUTTON) {
      failures.push(
        `READY 卡片内应只有一个主按钮「${START_BUTTON}」：实际 ${list.join('、') || '空'}`,
      )
    }
  }
  if (evidence.errorPrimaryButtons !== undefined) {
    const list = evidence.errorPrimaryButtons
    if (list.length !== 1 || list[0] !== START_BUTTON) {
      failures.push(
        `ERROR 卡片内应只有一个主按钮「${START_BUTTON}」：实际 ${list.join('、') || '空'}`,
      )
    }
  }
  if (evidence.donePrimaryButtons !== undefined && evidence.primaryButtons !== undefined) {
    const a = evidence.primaryButtons.join('|')
    const b = evidence.donePrimaryButtons.join('|')
    if (a !== b) failures.push(`DONE 主按钮在两次采样间不一致：${a} vs ${b}`)
  }
  if (evidence.originalCollapsed !== true) {
    failures.push('原始提示词应默认折叠：details 初始为关闭态')
  }
  // 历史区常显与空态（06-ui.md §4）：首次 DONE 尚无历史组，仍要渲染折叠区与空态文案。
  if (evidence.historyEmpty === undefined || evidence.historyEmpty === null) {
    failures.push('缺少首次 DONE 历史区证据 evidence.historyEmpty：历史常显口径未被验证')
  } else {
    const empty = evidence.historyEmpty
    if (empty.present !== true) {
      failures.push('DONE 应始终渲染历史优化区：无历史组时也不得隐藏')
    }
    // 标题与计数已拆成两格：标题节点是「历史优化」，计数在 meta 槽位（「（0）」）。
    if (empty.title !== '历史优化') {
      failures.push(`历史区标题应为「历史优化」：实际 ${empty.title ?? '未测'}`)
    }
    if (empty.count !== '（0）') {
      failures.push(`无历史时区域头计数应为「（0）」：实际 ${empty.count ?? '未测'}`)
    }
    if (!`${empty.title ?? ''}${empty.count ?? ''}`.startsWith('历史优化（')) {
      failures.push(
        `历史区区域头可见文字应以「历史优化（」开头：实际 ${empty.title ?? '未测'}${empty.count ?? ''}`,
      )
    }
    if (!(empty.emptyText ?? '').includes('暂无历史优化')) {
      failures.push(`历史区空态应显示「暂无历史优化」：实际 ${empty.emptyText ?? '未测'}`)
    }
    if (empty.open !== false) {
      failures.push('历史优化区应默认折叠：details 初始为关闭态')
    }
  }
  // 三区固定布局与统一区域头（06-ui.md §4）。
  if (evidence.regionLayout === undefined || evidence.regionLayout === null) {
    failures.push('缺少三区布局证据 evidence.regionLayout：固定顺序与区域头未被验证')
  } else {
    const layout = evidence.regionLayout
    const expectedOrder = ['original', 'optimize', 'history']
    if (layout.scrollbarGutter !== 'stable') {
      failures.push(
        `主卡片滚动容器 scrollbar-gutter 应为 stable：实际 ${layout.scrollbarGutter ?? '未测'}`,
      )
    }
    if (layout.order.join(',') !== expectedOrder.join(',')) {
      failures.push(
        `三区顺序应为 ${expectedOrder.join(' → ')}：实际 ${layout.order.join(' → ') || '空'}`,
      )
    }
    if (layout.headers.length !== 3) {
      failures.push(`应有三处区域头：实际 ${String(layout.headers.length)} 处`)
    }
    for (const header of layout.headers) {
      if (!header.hasHead) failures.push(`${header.region} 区域缺少 data-dsh-po-region-head`)
      if (header.fontSize !== '13px' || header.fontWeight !== '600') {
        failures.push(
          `${header.region} 区域标题应为 13px/600：实际 ${header.fontSize}/${header.fontWeight}`,
        )
      }
    }
    // 折叠区（原始/历史）的箭头必须存在且 16px；优化区是普通容器，不渲染箭头（06 §5）。
    const foldable = layout.headers.filter((header) => header.region !== 'optimize')
    for (const header of foldable) {
      if (header.arrowFontSize !== '16px') {
        failures.push(
          `${header.region} 折叠区箭头字号应为 16px：实际 ${header.arrowFontSize || '未测'}`,
        )
      }
    }
    const optimizeHead = layout.headers.find((header) => header.region === 'optimize')
    if (optimizeHead !== undefined) {
      if (optimizeHead.arrowFontSize !== '') {
        failures.push('优化区为普通容器、不可折叠：区域头不应渲染滚动箭头（06 §5）')
      }
    }
    // 三区互等（06 §5）：区域头与正文必须逐字段相等，任一项不等即判失败。
    // 绝对值断言只能防「某一区被单独改歪」，防不住「三区一起漂」；互等断言补这一半。
    const headShared = assertRegionsEqual(
      layout.headers,
      REGION_HEAD_SHARED_FIELDS,
      failures,
      '区域头',
    )
    const sample = layout.headers[0]
    if (headShared && sample !== undefined) {
      if (sample.headGap !== '8px') {
        failures.push(`区域头间距应为 8px：实际 ${sample.headGap ?? '未测'}`)
      }
      if (sample.headMarginBottom !== '4px') {
        failures.push(`区域头下边距应为 4px：实际 ${sample.headMarginBottom ?? '未测'}`)
      }
      if (sample.arrowGap !== '8px') {
        failures.push(`区域箭头与标题间距应为 8px：实际 ${sample.arrowGap ?? '未测'}`)
      }
      if (sample.lineHeight === undefined || sample.lineHeight === '') {
        failures.push(`区域标题 lineHeight 未采到：实际 ${sample.lineHeight ?? '未测'}`)
      }
      if (sample.color === undefined || sample.color === '') {
        failures.push(`区域标题颜色未采到：实际 ${sample.color ?? '未测'}`)
      }
      if (sample.metaFontSize !== '12px') {
        failures.push(`区域头 meta 字号应为 12px：实际 ${sample.metaFontSize ?? '未测'}`)
      }
      if (sample.metaColor === undefined || sample.metaColor === '') {
        failures.push(`区域头 meta 颜色未采到：实际 ${sample.metaColor ?? '未测'}`)
      }
    }
    // token 级绝对值（06 §5 / ADR-013 写的是 primary + tertiary）：互等 + 非空挡不住
    // 「三区一起把 tertiary 改成 primary」，所以拿宿主 token 的解析值当参照比。
    assertRegionTokens(layout.headers, layout.tokens, failures)
    assertBodiesEqual(layout.bodies, layout.tokens, failures)
    const titles = new Map(layout.headers.map((header) => [header.region, header.title]))
    if (titles.get('original') !== '原始提示词') {
      failures.push(`原始区标题应为「原始提示词」：实际 ${titles.get('original') ?? '未测'}`)
    }
    if (titles.get('optimize') !== '优化工作区') {
      failures.push(`优化区标题应为「优化工作区」：实际 ${titles.get('optimize') ?? '未测'}`)
    }
    // 计数已从标题文字拆进区域头 meta 槽位（06 §5）：标题节点只剩前缀，可见文字仍是
    // 「历史优化（N）」。两条都判，防止只改半边——前缀没了或 meta 没跟上都要报。
    if (titles.get('history') !== '历史优化') {
      failures.push(`历史区标题应为「历史优化」：实际 ${titles.get('history') ?? '未测'}`)
    }
    const historyMeta = layout.headers.find((header) => header.region === 'history')
    if (historyMeta?.metaFontSize === undefined || historyMeta.metaFontSize === '') {
      failures.push('历史区区域头缺少 meta 槽位：组数应放在 dsh-po-region-meta 里')
    }
  }
  if (evidence.originalBeforeResult !== true) {
    failures.push('原始提示词应排在结果块之前：DONE 主区原始折叠区位于优化区之上')
  }
  if (evidence.templateBarContainsTemplate !== true) {
    failures.push('模板下拉应在顶部模板条内：未在 data-dsh-po-template-bar 中定位到下拉')
  }
  if (evidence.templateNotInRunbar !== true) {
    failures.push('模板下拉不应再位于底部运行栏：runbar 内仍包含 data-dsh-po-template')
  }
  if (evidence.templateBarBeforeOriginal !== true) {
    failures.push('顶部模板条应位于原始提示词之前：模板选择常显于主体之上')
  }
  if (evidence.hasTemplateHint !== true) {
    failures.push('顶部模板条应常显作用域副标：缺少 data-dsh-po-template-hint')
  }
  if (evidence.currentLabelPresent !== false) {
    failures.push('应移除「当前选中版本」标签：DONE 元信息合并为一行')
  }
  if (typeof evidence.focusRingWidth !== 'number' || evidence.focusRingWidth < 2) {
    const actual =
      typeof evidence.focusRingWidth === 'number' ? `${String(evidence.focusRingWidth)}px` : '未测'
    failures.push(`焦点环应可见且宽度 ≥2px：实际 ${actual}`)
  }
  if (evidence.centeredLayout !== true) {
    failures.push('矮视口下卡片应切到居中弹层，而不是压成窄缝')
  }
  if (evidence.originalReadonly !== true) {
    failures.push('原始提示词应只读：只渲染 pre，不提供可编辑控件')
  }
  if (evidence.doneEditable !== true) {
    failures.push('DONE 结果区应为可编辑 textarea：就地编辑入口缺失')
  }
  if (evidence.resultViewSwitchCount !== 0) {
    failures.push(
      `DONE 结果区不应再有结果视图切换控件：实际 ${String(evidence.resultViewSwitchCount ?? '未测')} 个`,
    )
  }
  if (evidence.doneResultTextareaCount !== 1) {
    failures.push(
      `DONE 结果区应恰有 1 个结果 textarea：实际 ${String(evidence.doneResultTextareaCount ?? '未测')} 个`,
    )
  }
  if (
    evidence.doneEditableText !== undefined &&
    typeof evidence.doneText === 'string' &&
    evidence.doneEditableText.trim() !== evidence.doneText.trim()
  ) {
    failures.push('结果 textarea 文本应与结果一致：单一结果框不得改变 version.text')
  }
  if (evidence.actionsInOptRegion !== true) {
    failures.push('结果动作行应位于优化区内（06 §4）')
  }
  if (evidence.actionsBeforeHistory === false) {
    failures.push('结果动作行应位于历史区之上（06 §4）')
  }
  if (evidence.innerScrollers !== undefined && evidence.innerScrollers !== 0) {
    failures.push(`主卡片应只有一层滚动：内层滚动容器 ${String(evidence.innerScrollers)} 个`)
  }
  if (evidence.templateLabelStyle !== undefined) {
    const label = evidence.templateLabelStyle
    if (
      label === null ||
      label.singleLine !== true ||
      label.whiteSpace !== 'nowrap' ||
      label.flexGrow !== '0' ||
      label.letterSpacing < 0.4
    ) {
      failures.push('「模板」标签应单行不换行、不收缩且字间距 ≥0.4px（06 §2）')
    }
  }
  if (evidence.editApplied !== true) {
    failures.push('结果就地编辑未生效：编辑后 textarea 值未保留标记')
  }
  if (evidence.clipboardMatchesEdited !== true) {
    failures.push('编辑后复制内容与编辑结果不一致：剪贴板未拿到编辑全文')
  }
  if (evidence.iterateTemplateOptionCount !== 1) {
    failures.push(
      `继续优化界面迭代模板应只有 1 项：实际 ${String(evidence.iterateTemplateOptionCount)}`,
    )
  }
  if (evidence.iterateTemplateDisabled !== true) {
    failures.push('继续优化界面迭代模板应禁用改选：本期只认内置通用迭代模板')
  }
  if (evidence.iterateFooterButtons !== undefined) {
    const buttons = evidence.iterateFooterButtons
    if (buttons.length !== 1 || buttons[0] !== ITERATE_SUBMIT) {
      failures.push(
        `继续优化界面底部应只有「${ITERATE_SUBMIT}」：实际 ${buttons.join('、') || '空'}`,
      )
    }
  }
  if (evidence.iterateClosedStaysDone !== true) {
    failures.push('关闭继续优化界面后应仍停在 DONE：卡片与结果动作不得消失')
  }
  if (evidence.resultStillEdited !== true) {
    failures.push('关闭继续优化界面后结果编辑内容丢失：应保留就地编辑文本')
  }
  if (evidence.errorFooterButtons !== undefined) {
    if (
      evidence.errorFooterButtons.length !== 1 ||
      evidence.errorFooterButtons[0] !== START_BUTTON
    ) {
      failures.push(
        `错误态底部应只有「${START_BUTTON}」：实际 ${evidence.errorFooterButtons.join('、') || '空'}`,
      )
    }
  }
  if (evidence.errorTemplateDisabled === true) {
    failures.push('错误态模板不应被锁：允许换模板后重新开始')
  }
  if (evidence.errorBlockInOptRegion !== true) {
    failures.push('错误块应位于优化工作区内容位（[data-dsh-po-opt-region] [data-dsh-po-error]）')
  }
  if (evidence.errorBannerInOptRegion !== true) {
    failures.push('错误横幅应位于优化区错误块内')
  }
  if (evidence.errorBannerOutsideOptRegion !== false) {
    failures.push('错误横幅不应渲染在 compare 顶部（原始区之前）')
  }
  // 运行期三区锁定与优化区开合口径（06-ui.md §3 RUNNING / §4 优化工作区）。
  // 快照必填：缺证据即失败，防止新口径「没采集」被当成「已通过」。
  if (evidence.running === undefined) {
    failures.push('缺少运行期三区快照 evidence.running：运行期锁定口径未被验证')
  } else {
    const running = evidence.running
    if (running.title !== '优化工作区') {
      failures.push(`运行期优化区应显示区域头「优化工作区」：实际 ${running.title ?? '未测'}`)
    }
    // 运行期没有主按钮：「停止」是普通次按钮（06 §6）。
    if (running.primaryButtons !== undefined) {
      const list = running.primaryButtons
      if (list.length !== 0) {
        failures.push(`运行期不应有主按钮：实际 ${list.join('、')}`)
      }
    }
    if (running.optimize === null) {
      failures.push('运行期未找到优化工作区 [data-dsh-po-opt-region]')
    } else {
      if (running.optimize.isDetails !== false) {
        failures.push('运行期优化工作区不应是 details：应始终展开且不可折叠')
      }
      if (running.optimize.headerInteractive !== false) {
        failures.push(
          '运行期优化区区域头不应可交互：不得是 summary/button 或带 tabindex/aria-disabled',
        )
      }
      if (running.optimize.locked !== false) {
        failures.push('运行期优化工作区不应带 aria-disabled：它不是可折叠控件')
      }
      // 优化区是普通容器：不渲染箭头（06 §4/§5），没有可旋转的箭头元素。
      if (running.optimize.arrow !== '') {
        failures.push('运行期优化区不应渲染折叠箭头：界面探针读到箭头样式（06 §5）')
      }
    }
    if (running.original === null) {
      failures.push('运行期未找到原始提示词区 details[data-dsh-po-original]')
    } else if (running.original.locked !== true) {
      failures.push('运行期原始提示词区应锁定：summary 应 aria-disabled="true"')
    }
    if (running.history === null) {
      failures.push('运行期未找到历史区 #dsh-po-history：历史区应始终渲染')
    } else {
      if (running.history.open !== false) {
        failures.push('运行期历史区应保持当前折叠态：折叠进入运行期时不得强制展开')
      }
      if (running.history.locked !== true) {
        failures.push('运行期历史区应锁定：summary 应 aria-disabled="true"')
      }
    }
    // 区头同帧取证（06-ui.md §4）：探针把两个区头的矩形与视口高写进 heads，
    // 光记录不判等于没验——上一轮唯一一次返工就是两区头不同帧、只能靠人看 PNG。
    if (running.heads === undefined || running.heads === null) {
      failures.push('缺少运行期区头同帧证据 evidence.running.heads：截图同帧可见性未被验证')
    } else {
      const heads = running.heads
      if (heads.optimize === null || heads.history === null) {
        failures.push(
          '运行期区头矩形缺失：同帧截图里应同时量到「优化工作区」与「历史优化」两个区头',
        )
      } else if (heads.sameFrame !== true) {
        failures.push(
          `运行期两个区头应落在同一帧：优化区 ${heads.optimize.top}–${heads.optimize.bottom}px、` +
            `历史区 ${heads.history.top}–${heads.history.bottom}px，视口高 ${heads.viewportHeight}px`,
        )
      }
    }
  }
  // DONE 三区解锁、解锁后箭头随开合两态（06-ui.md §4 / §8）。快照必填。
  if (evidence.regions === undefined) {
    failures.push('缺少 DONE 三区快照 evidence.regions：折叠箭头口径未被验证')
  } else {
    const regions = evidence.regions
    // 优化区：始终展开、不可折叠、静态箭头；点区域头不改变结构。
    if (regions.optimizeExpanded === null) {
      failures.push('DONE 未找到优化工作区 [data-dsh-po-opt-region]')
    } else {
      if (regions.optimizeExpanded.isDetails !== false) {
        failures.push('DONE 优化工作区不应是 details：应始终展开且不可折叠')
      }
      if (regions.optimizeExpanded.headerInteractive !== false) {
        failures.push(
          'DONE 优化区区域头不应可交互：不得是 summary/button 或带 tabindex/aria-disabled',
        )
      }
      if (regions.optimizeExpanded.open !== true) {
        failures.push('DONE 优化工作区应始终展开')
      }
      if (regions.optimizeExpanded.locked !== false) {
        failures.push('DONE 优化工作区不应带 aria-disabled：它不是可折叠控件')
      }
      if (regions.optimizeExpanded.arrow !== '') {
        failures.push('DONE 优化区不应渲染折叠箭头：界面探针读到箭头样式（06 §5）')
      }
    }
    if (regions.optimizeAfterClick === null) {
      failures.push('DONE 优化区点击后快照未测到')
    } else {
      if (
        regions.optimizeAfterClick.isDetails !== false ||
        regions.optimizeAfterClick.open !== true ||
        regions.optimizeAfterClick.locked !== false
      ) {
        failures.push('DONE 点击优化区区域头后仍应保持静态展开、不可折叠')
      }
      if (
        regions.optimizeExpanded !== null &&
        regions.optimizeExpanded.arrow !== regions.optimizeAfterClick.arrow
      ) {
        failures.push('DONE 点击优化区区域头不应改变箭头样式（该区本无箭头）')
      }
    }
    // 原始区：默认折叠（open=false，与 originalCollapsed 一致）、解锁，两态箭头不同。
    if (regions.originalCollapsed === null) {
      failures.push('DONE 原始区折叠态未测到')
    } else {
      if (regions.originalCollapsed.open !== false) {
        failures.push('DONE 原始区应默认折叠：details 不应 open')
      }
      if (regions.originalCollapsed.locked !== false) {
        failures.push('DONE 原始区应解锁')
      }
      if (
        evidence.originalCollapsed !== undefined &&
        evidence.originalCollapsed !== !regions.originalCollapsed.open
      ) {
        failures.push('DONE 原始区折叠快照与 evidence.originalCollapsed 不一致')
      }
    }
    if (regions.originalExpanded === null) {
      failures.push('DONE 原始区展开态未测到')
    } else {
      if (regions.originalExpanded.open !== true) {
        failures.push('DONE 原始区展开态应展开：details 应 open')
      }
      // 箭头是真实元素，读不到就是 `''`：以前探针会退回读 `summary::before`，把「箭头
      // 整块丢失」读成「有箭头但不转」，两态比较随即失效。这里显式拦「未采到」。
      if (regions.originalExpanded.arrow === '') {
        failures.push('DONE 原始区箭头未采到：区域头应渲染真实 data-dsh-po-region-arrow')
      }
      if (
        regions.originalCollapsed !== null &&
        regions.originalExpanded.arrow === regions.originalCollapsed.arrow
      ) {
        failures.push('原始区折叠箭头应随开合两态不同')
      }
    }
    // 历史区：默认折叠、解锁，两态箭头不同。
    if (regions.historyCollapsed === null) {
      failures.push('DONE 历史区折叠态未测到')
    } else {
      if (regions.historyCollapsed.open !== false) {
        failures.push('DONE 历史区应默认折叠：details 不应 open')
      }
      if (regions.historyCollapsed.locked !== false) {
        failures.push('DONE 历史区应解锁')
      }
    }
    if (regions.historyExpanded === null) {
      failures.push('DONE 历史区展开态未测到')
    } else {
      if (regions.historyExpanded.open !== true) {
        failures.push('DONE 历史区展开态应展开：details 应 open')
      }
      if (regions.historyExpanded.arrow === '') {
        failures.push('DONE 历史区箭头未采到：区域头应渲染真实 data-dsh-po-region-arrow')
      }
      if (
        regions.historyCollapsed !== null &&
        regions.historyExpanded.arrow === regions.historyCollapsed.arrow
      ) {
        failures.push('历史区折叠箭头应随开合两态不同')
      }
    }
    if (regions.historyCollapsedBeforeRun === null) {
      failures.push('DONE 历史区运行前折叠态未测到')
    } else if (regions.historyCollapsedBeforeRun.open !== false) {
      failures.push('DONE 历史区运行前应已折叠回默认态')
    }
  }
  // 跨相位双帧（计划 §4.6）：运行期（首 delta 后）与 DONE 的逐区域几何与结果框样式。
  // 两态证据必填：缺 crossPhase 或任一帧、任一节点矩形，均显式判失败，不静默跳过。
  const crossPhase = evidence.crossPhase
  if (crossPhase === undefined || crossPhase === null) {
    failures.push('缺少跨相位双帧证据 evidence.crossPhase：运行期与 DONE 的几何一致性未被验证')
  } else {
    const runningFrame = crossPhase.running
    const doneFrame = crossPhase.done
    if (runningFrame === undefined || runningFrame === null) {
      failures.push('缺少跨相位运行期帧 evidence.crossPhase.running')
    }
    if (doneFrame === undefined || doneFrame === null) {
      failures.push('缺少跨相位 DONE 帧 evidence.crossPhase.done')
    }
    if (
      runningFrame !== undefined &&
      runningFrame !== null &&
      doneFrame !== undefined &&
      doneFrame !== null
    ) {
      const incomplete: string[] = []
      const isComplete = (frame: CrossPhaseFrame): boolean =>
        frame.compare !== null &&
        frame.original !== null &&
        frame.optRegion !== null &&
        frame.regionHead !== null &&
        frame.optHead !== null &&
        frame.result !== null &&
        frame.resultStyle !== null &&
        frame.foot !== null
      if (!isComplete(runningFrame)) incomplete.push('运行期')
      if (!isComplete(doneFrame)) incomplete.push('DONE')
      if (incomplete.length > 0) {
        failures.push(
          `跨相位帧缺少节点矩形或样式：${incomplete.join('、')}（compare/original/optRegion/regionHead/optHead/result/resultStyle/foot 应齐全）`,
        )
      } else {
        const rRegion = runningFrame.optRegion as CrossPhaseRect
        const dRegion = doneFrame.optRegion as CrossPhaseRect
        if (rRegion.left !== dRegion.left) {
          failures.push(`两态优化区 left 应完全相等：运行期 ${rRegion.left}、DONE ${dRegion.left}`)
        }
        if (rRegion.width !== dRegion.width) {
          failures.push(
            `两态优化区 width 应完全相等：运行期 ${rRegion.width}、DONE ${dRegion.width}`,
          )
        }
        if (Math.abs(rRegion.top - dRegion.top) > CROSS_PHASE_TOP_TOLERANCE) {
          failures.push(
            `两态优化区 top 应相差 ≤${CROSS_PHASE_TOP_TOLERANCE}px：运行期 ${rRegion.top}、DONE ${dRegion.top}`,
          )
        }
        const topPairs: ReadonlyArray<
          readonly [string, CrossPhaseRect | null, CrossPhaseRect | null]
        > = [
          ['区域头', runningFrame.regionHead, doneFrame.regionHead],
          ['行1', runningFrame.optHead, doneFrame.optHead],
          ['行3', runningFrame.result, doneFrame.result],
        ]
        for (const [name, r, d] of topPairs) {
          if (r === null || d === null) continue
          if (Math.abs(r.top - d.top) > CROSS_PHASE_TOP_TOLERANCE) {
            failures.push(
              `两态${name} top 应相差 ≤${CROSS_PHASE_TOP_TOLERANCE}px：运行期 ${r.top}、DONE ${d.top}`,
            )
          }
        }
        const rStyle = runningFrame.resultStyle as CrossPhaseResultStyle
        const dStyle = doneFrame.resultStyle as CrossPhaseResultStyle
        for (const field of CROSS_PHASE_STYLE_FIELDS) {
          if (rStyle[field] !== dStyle[field]) {
            failures.push(
              `两态结果框 ${field} 应相等：运行期 ${rStyle[field]}、DONE ${dStyle[field]}`,
            )
          }
        }
        for (const [name, foot] of [
          ['运行期', runningFrame.foot],
          ['DONE', doneFrame.foot],
        ] as const) {
          if (foot !== null) {
            if (typeof foot.minHeight !== 'number' || !Number.isFinite(foot.minHeight)) {
              failures.push(
                `${name}底部信息行 min-height 应为有限数值（px）：实际 ${String(foot.minHeight)}`,
              )
            } else if (foot.minHeight < CROSS_PHASE_FOOT_MIN_HEIGHT) {
              failures.push(
                `${name}底部信息行 min-height 应 ≥${CROSS_PHASE_FOOT_MIN_HEIGHT}px：实际 ${foot.minHeight}`,
              )
            }
          }
        }
        if (runningFrame.result !== null && doneFrame.result !== null) {
          const delta = doneFrame.result.height - runningFrame.result.height
          if (delta < 0) {
            failures.push(
              `DONE 结果框高度不应小于运行期：运行期 ${runningFrame.result.height}、DONE ${doneFrame.result.height}`,
            )
          } else if (delta > CROSS_PHASE_HEIGHT_DELTA_MAX) {
            failures.push(`DONE 结果框高度差应 ≤${CROSS_PHASE_HEIGHT_DELTA_MAX}px：实际 ${delta}`)
          }
        }
      }
    }
  }
  const optimize = evidence.responses?.filter((item) => item.url.includes('/optimize')) ?? []
  if (!optimize.some((item) => item.status === 200)) {
    failures.push('未观察到 optimize 请求的 200 响应')
  }

  return { ok: failures.length === 0, failures }
}
