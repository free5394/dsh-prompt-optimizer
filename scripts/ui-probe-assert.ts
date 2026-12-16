/**
 * `scripts/ui-optimize-probe.mjs` 写出的 evidence.json 的判定口径。
 *
 * 探针只负责「记录真实宿主里看到了什么」，判定放在这里：它决定 `verify:ui` 是否
 * 以非零退出，从而让「界面行为没被验证」变成可见失败，而不是一份躺在 `.scratch/`
 * 里的 JSON。纯函数、无 IO，便于逐条单测。
 *
 * 判定项来自 `docs/spec/06-ui.md` §4/§5/§7：COUNTDOWN 只给「停止」、DONE 才在结果
 * 右下角出现「复制」「替换」「继续优化」、空草稿不打开卡片只弹 toast。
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
  readonly optDetails: CrossPhaseRect | null
  readonly regionHead: CrossPhaseRect | null
  readonly optHead: CrossPhaseRect | null
  readonly segRow: CrossPhaseRect | null
  readonly result: CrossPhaseRect | null
  readonly resultStyle: CrossPhaseResultStyle | null
  /** DONE「原文」可编辑 textarea 的 7 项 computed style（D4：应与结果框逐项相等）；运行期为 null。 */
  readonly resultStyleEdit: CrossPhaseResultStyle | null
  readonly foot: CrossPhaseFoot | null
}

/** 运行期（首 delta 后）与 DONE 两帧；缺任一即判失败。 */
export interface CrossPhaseEvidence {
  readonly running: CrossPhaseFrame | null
  readonly done: CrossPhaseFrame | null
}

export interface OptimizeEvidence {
  countdownVisible?: boolean
  startVisibleInCountdown?: boolean
  countdownTemplateDisabled?: boolean
  countdownFooterButtons?: string[]
  doneText?: string
  actions?: string[]
  footerButtons?: string[]
  originalCollapsed?: boolean
  originalReadonly?: boolean
  doneEditable?: boolean
  /** DONE 默认视图是否为只读结果（`.doc-md`，06 §4）。 */
  doneDefaultView?: boolean
  /** 「原文」视图输入框文本，应与结果同一 version.text（06 §4）。 */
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
  /** 倒计时块中心相对承载区的偏移（px，应 ≤1，06 §3）。 */
  countdownCentered?: { readonly dx: number; readonly dy: number } | null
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
  composerMatchesResult?: boolean
  cardAfterClose?: number
  cardAfterAbort?: number
  emptyCardCount?: number
  emptyToastText?: string
  /** 运行期（RUNNING/STOPPING）三区快照：区域头标题与原始/优化/历史（无历史为 null）。 */
  running?: {
    readonly title: string | null
    readonly original: RegionSnapshot | null
    readonly optimize: RegionSnapshot | null
    readonly history: RegionSnapshot | null
    /** 两个区头的矩形与是否同帧；探针在截图那一刻写入，缺了就算这项没验。 */
    readonly heads?: RegionHeads | null
  }
  /** DONE 三区快照：原始/优化/历史各采展开与折叠两态，用于验证箭头随开合。 */
  regions?: {
    readonly originalExpanded: RegionSnapshot | null
    readonly originalCollapsed: RegionSnapshot | null
    readonly optimizeExpanded: RegionSnapshot | null
    readonly optimizeCollapsed: RegionSnapshot | null
    readonly historyExpanded: RegionSnapshot | null
    readonly historyCollapsed: RegionSnapshot | null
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

/** 可开始优化与错误态复用的主按钮文案（06-ui.md §7）。 */
const START_BUTTON = '开始优化'
/** DONE 态底部主按钮文案（R-04：对齐原型 primary lg，由「开始优化」改为「优化」）。 */
const DONE_MAIN_BUTTON = '优化'

/** 继续优化界面底部唯一动作（06-ui.md §14）。 */
const ITERATE_SUBMIT = '提交'

/** 倒计时底部唯一动作（06-ui.md §5）。 */
const COUNTDOWN_STOP = '停止'

/** 判定一次 `ui-optimize-probe` 的证据是否通过；每失败一项都给出可读原因。 */
export function evaluateOptimizeEvidence(evidence: OptimizeEvidence): AssertionResult {
  const failures: string[] = []

  if (evidence.countdownVisible !== true) {
    failures.push('首次打开没有倒计时：COUNTDOWN 应出现「即将开始优化…」')
  }
  if (evidence.startVisibleInCountdown === true) {
    failures.push('倒计时里出现「开始优化」：COUNTDOWN 应只有「停止」')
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
  if (evidence.countdownTemplateDisabled !== true) {
    failures.push('倒计时期间模板选择器应禁用：避免倒计时中途改选')
  }
  if (evidence.countdownFooterButtons !== undefined) {
    // 逐项等于「停止」不足以区分「只剩停止」与「底部为空」，按规格要求恰好一项。
    const buttons = evidence.countdownFooterButtons
    if (buttons.length !== 1 || buttons[0] !== COUNTDOWN_STOP) {
      failures.push(`倒计时底部应只有「${COUNTDOWN_STOP}」：实际 ${buttons.join('、') || '空'}`)
    }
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
  if (evidence.originalCollapsed !== true) {
    failures.push('原始提示词应默认折叠：details 初始为关闭态')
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
    failures.push('DONE「原文」视图应为可编辑 textarea：就地编辑入口缺失')
  }
  if (evidence.doneDefaultView !== true) {
    failures.push('DONE 默认视图应为只读结果（.dsh-po-doc-md）')
  }
  if (
    evidence.doneEditableText !== undefined &&
    typeof evidence.doneText === 'string' &&
    evidence.doneEditableText.trim() !== evidence.doneText.trim()
  ) {
    failures.push('「原文」视图文本应与结果一致：切换不得改变 version.text')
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
  if (evidence.countdownCentered !== undefined) {
    const centered = evidence.countdownCentered
    if (centered === null || centered.dx > 1 || centered.dy > 1) {
      failures.push(
        `倒计时应在内容区水平+垂直居中（误差 ≤1px）：实际 ${
          centered === null ? '未测' : `dx=${centered.dx.toFixed(1)} dy=${centered.dy.toFixed(1)}`
        }`,
      )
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
  // 运行期三区锁定与优化区开合口径（06-ui.md §3 RUNNING / §4 优化工作区）。
  // 快照必填：缺证据即失败，防止新口径「没采集」被当成「已通过」。
  if (evidence.running === undefined) {
    failures.push('缺少运行期三区快照 evidence.running：运行期锁定口径未被验证')
  } else {
    const running = evidence.running
    if (running.title !== '优化工作区') {
      failures.push(`运行期优化区应显示区域头「优化工作区」：实际 ${running.title ?? '未测'}`)
    }
    if (running.optimize === null) {
      failures.push('运行期未找到优化工作区 details[data-dsh-po-opt-details]')
    } else {
      // 跨相位同构（计划 D1）：运行期不改写折叠态，open 应与 DONE 折叠后的状态一致。
      const optimizeCollapsedOpen = evidence.regions?.optimizeCollapsed?.open
      if (optimizeCollapsedOpen !== undefined && running.optimize.open !== optimizeCollapsedOpen) {
        failures.push('运行期优化工作区开合应与 DONE 一致：运行期不强制翻转折叠态')
      }
      if (running.optimize.locked !== true) {
        failures.push('运行期优化工作区应锁定：summary 应 aria-disabled="true"')
      }
    }
    if (running.original === null) {
      failures.push('运行期未找到原始提示词区 details[data-dsh-po-original]')
    } else if (running.original.locked !== true) {
      failures.push('运行期原始提示词区应锁定：summary 应 aria-disabled="true"')
    }
    if (running.history === null) {
      failures.push('运行期未找到历史区 #dsh-po-history：应展示「展开但锁定」的历史区')
    } else {
      if (running.history.open !== true) {
        failures.push('运行期历史区应保持展开：details#dsh-po-history 应 open')
      }
      if (running.history.locked !== true) {
        failures.push('运行期历史区存在时应锁定：summary 应 aria-disabled="true"')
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
    // 优化区：默认展开、解锁，折叠后收起，箭头两态不同。
    if (regions.optimizeExpanded === null) {
      failures.push('DONE 未找到优化工作区 details[data-dsh-po-opt-details]')
    } else {
      if (regions.optimizeExpanded.open !== true) {
        failures.push('DONE 优化工作区应默认展开')
      }
      if (regions.optimizeExpanded.locked !== false) {
        failures.push('DONE 优化工作区应解锁：summary 不应 aria-disabled="true"')
      }
    }
    if (regions.optimizeCollapsed === null) {
      failures.push('DONE 优化区折叠态未测到')
    } else {
      if (regions.optimizeCollapsed.open !== false) {
        failures.push('DONE 优化区折叠态应为收起：details 不应 open')
      }
      if (
        regions.optimizeExpanded !== null &&
        regions.optimizeExpanded.arrow === regions.optimizeCollapsed.arrow
      ) {
        failures.push(
          `优化区折叠箭头应随开合两态不同：展开/折叠同为 ${regions.optimizeExpanded.arrow || '空'}`,
        )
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
    } else if (
      regions.historyCollapsed !== null &&
      regions.historyExpanded.arrow === regions.historyCollapsed.arrow
    ) {
      failures.push('历史区折叠箭头应随开合两态不同')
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
        frame.optDetails !== null &&
        frame.regionHead !== null &&
        frame.optHead !== null &&
        frame.segRow !== null &&
        frame.result !== null &&
        frame.resultStyle !== null &&
        frame.foot !== null
      if (!isComplete(runningFrame)) incomplete.push('运行期')
      if (!isComplete(doneFrame)) incomplete.push('DONE')
      if (incomplete.length > 0) {
        failures.push(
          `跨相位帧缺少节点矩形或样式：${incomplete.join('、')}（compare/original/optRegion/optDetails/regionHead/optHead/segRow/result/resultStyle/foot 应齐全）`,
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
          ['行2', runningFrame.segRow, doneFrame.segRow],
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
        const dEditStyle = doneFrame.resultStyleEdit
        if (dEditStyle === null || dEditStyle === undefined) {
          failures.push(
            '缺少 DONE「原文」textarea 的计算样式 evidence.crossPhase.done.resultStyleEdit：D4 的 textarea 样式对齐未被验证',
          )
        } else {
          for (const field of CROSS_PHASE_STYLE_FIELDS) {
            if (dEditStyle[field] !== dStyle[field]) {
              failures.push(
                `DONE「原文」textarea ${field} 应与结果框相等：textarea ${dEditStyle[field]}、结果框 ${dStyle[field]}`,
              )
            }
          }
        }
        for (const [name, foot] of [
          ['运行期', runningFrame.foot],
          ['DONE', doneFrame.foot],
        ] as const) {
          if (foot !== null && foot.minHeight < CROSS_PHASE_FOOT_MIN_HEIGHT) {
            failures.push(
              `${name}底部信息行 min-height 应 ≥${CROSS_PHASE_FOOT_MIN_HEIGHT}px：实际 ${foot.minHeight}`,
            )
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
