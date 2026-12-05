/**
 * 优化卡片状态机。
 *
 * 纯函数 reducer：界面只负责把事件交给它，再把新状态渲染出来。字段与
 * `docs/spec/03-data-model.md` §2 一致。相位覆盖 EMPTY/READY/COUNTDOWN/RUNNING/
 * STOPPING/DONE/ERROR/CLOSED：倒计时（COUNTDOWN）由 `armCountdown` 进入，停止过渡
 * （STOPPING）在 `stop` 后等待 `stopped` 落到 READY 或 DONE。
 */

import type { ErrorCode, OptimizeMode, OptimizeRequestBody, TemplateSummary } from './api.ts'

/** 卡片相位。 */
export type CardPhase =
  'empty' | 'ready' | 'countdown' | 'running' | 'stopping' | 'done' | 'error' | 'closed'

/** 打开卡片时冻结的草稿快照。 */
export interface DraftSnapshot {
  readonly text: string
  readonly rev: number
}

/** 一条结果版本。 */
export interface ResultVersion {
  readonly id: string
  readonly version: number
  readonly text: string
  readonly kind: 'initial' | 'iterate'
  readonly request: OptimizeRequestBody
}

/** 一次优化产生的版本组。 */
export interface OptimizationGroup {
  readonly id: string
  readonly createdAt: number
  readonly request: OptimizeRequestBody
  readonly versions: readonly ResultVersion[]
  readonly selectedVersionId: string
}

/**
 * 进行中的请求。
 *
 * `iterate` 目前不会被发出：继续优化（M5）尚未接入，`start` 恒为 `new-group`。
 * 接入后按 `docs/spec/03-data-model.md:108` 复用当前组并追加版本。
 */
export interface PendingRun {
  readonly kind: 'new-group' | 'iterate'
  readonly request: OptimizeRequestBody
  readonly startedAt: number
}

/** 卡片完整状态。 */
export interface CardState {
  readonly phase: CardPhase
  readonly snapshot: DraftSnapshot
  readonly templateId: string
  readonly mode: OptimizeMode
  readonly direction: string
  readonly templates: readonly TemplateSummary[]
  readonly groups: readonly OptimizationGroup[]
  readonly activeGroupId?: string
  readonly streamBuffer: string
  readonly pendingRun?: PendingRun
  readonly errorCode?: ErrorCode
  readonly requestId?: string
  readonly replacedAt?: number
  /** COUNTDOWN 相位下的截止时间戳（毫秒）；仅用于驱动倒计时展示与触发。 */
  readonly countdownEndsAt?: number
}

/** 状态机事件。 */
export type CardEvent =
  | { readonly type: 'templates'; readonly templates: readonly TemplateSummary[] }
  | { readonly type: 'template'; readonly templateId: string }
  | { readonly type: 'mode'; readonly mode: OptimizeMode }
  | { readonly type: 'direction'; readonly direction: string }
  | { readonly type: 'start'; readonly request: OptimizeRequestBody; readonly at: number }
  | { readonly type: 'accepted'; readonly requestId: string }
  | { readonly type: 'delta'; readonly text: string }
  | {
      readonly type: 'done'
      readonly text: string
      readonly at: number
    }
  | { readonly type: 'fail'; readonly code: ErrorCode }
  | { readonly type: 'reject'; readonly code: ErrorCode }
  /** READY 进入倒计时；`endsAt` 为绝对截止时间戳，便于后台节流后按时间戳校正。 */
  | { readonly type: 'armCountdown'; readonly endsAt: number }
  | { readonly type: 'stop' }
  /** 停止过渡结束：由组件在 abort 落定后发出，落到 READY 或 DONE。 */
  | { readonly type: 'stopped' }
  | { readonly type: 'replaced'; readonly at: number }
  | { readonly type: 'close' }

/** 打开卡片时的初态；空草稿直接进 EMPTY。 */
export function createCardState(
  snapshot: DraftSnapshot,
  config: {
    readonly templateId: string
    readonly mode: OptimizeMode
  },
): CardState {
  return {
    phase: snapshot.text.trim().length === 0 ? 'empty' : 'ready',
    snapshot,
    templateId: config.templateId,
    mode: config.mode,
    direction: '',
    templates: [],
    groups: [],
    streamBuffer: '',
  }
}

/** 当前组；没有当前组时为 undefined。 */
export function activeGroup(state: CardState): OptimizationGroup | undefined {
  return state.groups.find((item) => item.id === state.activeGroupId)
}

/** 当前组的当前版本。 */
export function selectedVersion(state: CardState): ResultVersion | undefined {
  const group = activeGroup(state)
  if (group === undefined) return undefined
  return group.versions.find((item) => item.id === group.selectedVersionId)
}

/** 当前组序号（1 起）；没有当前组时为 0。 */
export function activeGroupNumber(state: CardState): number {
  const index = state.groups.findIndex((item) => item.id === state.activeGroupId)
  return index < 0 ? 0 : index + 1
}

/**
 * 即将创建的组序号（1 起）。
 *
 * RUNNING 时新组尚未落盘（`done` 才建组），`groups` 里只有已完成的组，因此
 * 生成中标题显示的组号 = 已完成组数 + 1；与完成后 `activeGroupNumber` 的值吻合。
 */
export function pendingGroupNumber(state: CardState): number {
  return state.groups.length + 1
}

/**
 * 草稿比较基准。
 *
 * `rev` 可以为 `null`：替换成功后基准变成「草稿应等于这版结果文本」，此时没有
 * 可比对的版本号，只能按文本比对。宿主本身总是给得出整数 `draftRev`。
 */
export interface DraftBaseline {
  readonly text: string
  readonly rev: number | null
}

/**
 * 草稿相对基准是否已变化。
 *
 * 两侧都有可用的 `draftRev` 时按版本号比对——宿主每次写入草稿都会递增，能覆盖
 * 「改了又改回原文」这类文本相同但确实动过的情况。任一侧缺失时退化为文本比对，
 * 并把空草稿归一化：Lexical 序列化空文档得到的是 `"\n"` 而不是 `""`。
 *
 * 空草稿一律算已变化：DONE 时草稿被清空属于用户改动，替换前应当确认
 * （`02-flows.md` §9 E-16）。
 */
export function draftChanged(baseline: DraftBaseline, current: DraftBaseline): boolean {
  const baselineText = blankToEmpty(baseline.text)
  const currentText = blankToEmpty(current.text)
  if (currentText.length === 0 && baselineText.length > 0) return true

  const baselineRev = typeof baseline.rev === 'number' ? baseline.rev : null
  const currentRev = typeof current.rev === 'number' ? current.rev : null
  if (baselineRev !== null && currentRev !== null) return baselineRev !== currentRev
  return baselineText !== currentText
}

/**
 * 空草稿归一化为空串；其余内容原样保留（不 trim，空白改动也算改动）。
 *
 * 不复用 `text.ts` 的 `normalizeDraftText`：那个会把连续空行压平，用来比对渲染差异
 * 是对的，用来判断「用户是否改过草稿」会把换行调整误判成没变。
 */
function blankToEmpty(text: string): string {
  const unified = text.replace(/\r\n/g, '\n')
  return unified.trim().length === 0 ? '' : unified
}

/** 只有 READY / DONE / ERROR 可以发起新请求。 */
export function canStart(state: CardState): boolean {
  return state.phase === 'ready' || state.phase === 'done' || state.phase === 'error'
}

/**
 * 倒计时剩余整秒。
 *
 * 以绝对截止时间戳计算而非累加 tick，因此后台节流后回到前台仍能按真实时间校正；
 * 返回非负整数（向上取整，保证「1 秒」在最后一整秒内持续显示，归零即触发）。
 */
export function countdownRemainingSeconds(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000))
}

/** 状态迁移。 */
export function reduceCard(state: CardState, event: CardEvent): CardState {
  switch (event.type) {
    case 'templates':
      return { ...state, templates: event.templates }
    case 'template':
      return { ...state, templateId: event.templateId }
    case 'mode':
      return { ...state, mode: event.mode }
    case 'direction':
      return { ...state, direction: event.direction }
    case 'start':
      // 倒计时归零或「立即开始」时也允许从 COUNTDOWN 直接进入 RUNNING。
      if (!canStart(state) && state.phase !== 'countdown') return state
      return {
        ...state,
        phase: 'running',
        streamBuffer: '',
        errorCode: undefined,
        requestId: undefined,
        replacedAt: undefined,
        countdownEndsAt: undefined,
        pendingRun: { kind: 'new-group', request: event.request, startedAt: event.at },
      }
    case 'armCountdown':
      // 只在 READY 阶段布防；已进入其它相位时忽略，避免重复布防。
      return state.phase === 'ready'
        ? { ...state, phase: 'countdown', countdownEndsAt: event.endsAt }
        : state
    case 'accepted':
      return state.pendingRun === undefined ? state : { ...state, requestId: event.requestId }
    case 'delta':
      return state.phase === 'running'
        ? { ...state, streamBuffer: state.streamBuffer + event.text }
        : state
    case 'done': {
      const pending = state.pendingRun
      if (state.phase !== 'running' || pending === undefined) return state
      return finishRun(state, pending, event.text, event.at)
    }
    case 'fail': {
      if (state.phase !== 'running') return state
      const clear = {
        streamBuffer: '',
        pendingRun: undefined,
        requestId: undefined,
        errorCode: event.code,
      }
      return state.groups.length > 0
        ? { ...state, ...clear, phase: 'done' }
        : { ...state, ...clear, phase: 'error' }
    }
    case 'reject': {
      // 卡片已关闭后迟到的鉴权拒绝不再改相位；否则会把 CLOSED 重新拉回界面状态。
      if (state.phase === 'closed') return state
      const clear = {
        streamBuffer: '',
        pendingRun: undefined,
        requestId: undefined,
        errorCode: event.code,
      }
      return state.groups.length > 0
        ? { ...state, ...clear, phase: 'done' }
        : { ...state, ...clear, phase: 'error' }
    }
    case 'stop': {
      // 倒计时中停止 = 取消倒计时，直接回 READY，不产生任何请求。
      if (state.phase === 'countdown') {
        return { ...state, phase: 'ready', countdownEndsAt: undefined }
      }
      // 运行中停止先进入 STOPPING，等 `stopped` 落定再决定 READY / DONE。
      if (state.phase === 'running') return { ...state, phase: 'stopping' }
      return state
    }
    case 'stopped': {
      if (state.phase !== 'stopping') return state
      const clear = {
        streamBuffer: '',
        pendingRun: undefined,
        requestId: undefined,
        countdownEndsAt: undefined,
      }
      // 有完整组则保留并恢复其选中版本，落在 DONE；否则回 READY 可再次开始。
      return { ...state, ...clear, phase: state.groups.length > 0 ? 'done' : 'ready' }
    }
    case 'replaced':
      return { ...state, replacedAt: event.at }
    case 'close':
      return {
        ...state,
        phase: 'closed',
        streamBuffer: '',
        pendingRun: undefined,
        requestId: undefined,
        countdownEndsAt: undefined,
      }
    default:
      return state
  }
}

/** 收到 `done`：建组。继续优化（`iterate`）接入后在这里改成追加版本。 */
function finishRun(state: CardState, pending: PendingRun, text: string, at: number): CardState {
  const clear = {
    streamBuffer: '',
    pendingRun: undefined,
    requestId: undefined,
    errorCode: undefined,
  }
  const groupId = `grp_${state.groups.length + 1}_${at.toString(32)}`
  const version: ResultVersion = {
    id: `${groupId}_v1`,
    version: 1,
    text,
    kind: 'initial',
    request: pending.request,
  }
  const group: OptimizationGroup = {
    id: groupId,
    createdAt: at,
    request: pending.request,
    versions: [version],
    selectedVersionId: version.id,
  }
  return {
    ...state,
    ...clear,
    phase: 'done',
    groups: [...state.groups, group],
    activeGroupId: group.id,
  }
}

/** 默认模板 id；与规格 07-settings 的回落约定一致。 */
const FALLBACK_TEMPLATE_ID = 'user-basic'

/**
 * 从模板清单里挑一个可用的默认模板。
 *
 * 优先级：配置里的 `defaultTemplateId` → `user-basic` → 首个 user 模式 → 首个非
 * iterate 模板。`iterate` 模板不能作为初始模板（`03-data-model.md` §2）：它要求
 * 上一版结果作为输入，卡片首次打开时没有；配置指向它时按废弃处理并回退。
 */
export function pickDefaultTemplate(
  templates: readonly TemplateSummary[],
  preferredId: string,
): string | undefined {
  const preferred = templates.find((item) => item.id === preferredId && item.mode !== 'iterate')
  if (preferred !== undefined) return preferred.id

  const fallback = templates.find(
    (item) => item.id === FALLBACK_TEMPLATE_ID && item.mode !== 'iterate',
  )
  if (fallback !== undefined) return fallback.id

  const userMode = templates.find((item) => item.mode === 'user')
  return userMode?.id ?? templates.find((item) => item.mode !== 'iterate')?.id
}
