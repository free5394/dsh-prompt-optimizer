/**
 * 优化卡片状态机。
 *
 * 纯函数 reducer：界面只负责把事件交给它，再把新状态渲染出来。字段与
 * `docs/spec/03-data-model.md` §2 一致；本票只用到 EMPTY/READY/RUNNING/DONE/
 * ERROR/CLOSED 六个相位，倒计时（COUNTDOWN）与停止过渡（STOPPING）留给后续票。
 */

import type { ErrorCode, OptimizeMode, OptimizeRequestBody, TemplateSummary } from './api.ts'

/** 卡片相位。 */
export type CardPhase = 'empty' | 'ready' | 'running' | 'done' | 'error' | 'closed'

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
  | { readonly type: 'stop' }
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

/** 当前组的当前版本。 */
export function selectedVersion(state: CardState): ResultVersion | undefined {
  const group = state.groups.find((item) => item.id === state.activeGroupId)
  if (group === undefined) return undefined
  return group.versions.find((item) => item.id === group.selectedVersionId)
}

/** 当前组。 */
export function activeGroup(state: CardState): OptimizationGroup | undefined {
  return state.groups.find((item) => item.id === state.activeGroupId)
}

/** 只有 READY / DONE / ERROR 可以发起新请求。 */
export function canStart(state: CardState): boolean {
  return state.phase === 'ready' || state.phase === 'done' || state.phase === 'error'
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
      if (!canStart(state)) return state
      return {
        ...state,
        phase: 'running',
        streamBuffer: '',
        errorCode: undefined,
        requestId: undefined,
        replacedAt: undefined,
        pendingRun: { kind: 'new-group', request: event.request, startedAt: event.at },
      }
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
      const clear = { streamBuffer: '', pendingRun: undefined, requestId: undefined }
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
 * 优先级：配置里的 `defaultTemplateId` → `user-basic` → 首个 user 模式 → 清单首条。
 */
export function pickDefaultTemplate(
  templates: readonly TemplateSummary[],
  preferredId: string,
): string | undefined {
  const preferred = templates.find((item) => item.id === preferredId)
  if (preferred !== undefined) return preferred.id

  const fallback = templates.find((item) => item.id === FALLBACK_TEMPLATE_ID)
  if (fallback !== undefined) return fallback.id

  const userMode = templates.find((item) => item.mode === 'user')
  return userMode?.id ?? templates[0]?.id
}
