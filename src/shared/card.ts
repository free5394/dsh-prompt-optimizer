/**
 * 优化卡片状态机。
 *
 * 纯函数 reducer：界面只负责把事件交给它，再把新状态渲染出来。字段与
 * `docs/spec/03-data-model.md` §2 一致。相位覆盖 READY/COUNTDOWN/RUNNING/
 * STOPPING/DONE/ERROR/CLOSED（空草稿由入口拦截、不打开卡片，故无 EMPTY）：倒计时
 * （COUNTDOWN）由 `armCountdown` 进入，停止过渡（STOPPING）在 `stop` 后等待 `stopped`
 * 落到 READY 或 DONE。
 */

import type { ErrorCode, OptimizeMode, OptimizeRequestBody, TemplateSummary } from './api.ts'

/** 卡片相位。 */
export type CardPhase = 'ready' | 'countdown' | 'running' | 'stopping' | 'done' | 'error' | 'closed'

/** 打开卡片时冻结的草稿快照。 */
export interface DraftSnapshot {
  readonly text: string
  readonly rev: number
}

/** 一条结果版本。 */
export interface ResultVersion {
  readonly id: string
  /** 组内连续版本号，从 1 开始。 */
  readonly version: number
  readonly text: string
  /** 是否被就地编辑过（仅内存，ADR-010）。 */
  readonly edited: boolean
  readonly kind: 'initial' | 'iterate'
  /** 继续优化版本基于的同组前序版本 id；初始版本为 null。 */
  readonly baseVersionId: string | null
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
 * `new-group`：从 READY / ERROR / DONE 发起新优化组，成功建 v1。运行期间旧当前组
 * **原地不动**——它仍是 `activeGroupId`，既不在当前位被搬走、也不折进历史；只有新组
 * 完成后才折进历史（#64）。`rollbackGroupId`/`rollbackVersionId` 仍记录发起时的当前
 * 组与选中版本，失败时据此恢复选中。
 *
 * `iterate`：在当前组继续优化，成功向同组追加 vN+1；`groupId`/`baseVersionId` 记录
 * 目标组与基准版本，失败或停止时把选中版本恢复为基准。
 */
export interface PendingRun {
  readonly kind: 'new-group' | 'iterate'
  /** iterate：追加到的组 id。 */
  readonly groupId?: string
  /** iterate：基准版本 id（继续优化前的选中版本）。 */
  readonly baseVersionId?: string
  /** new-group：发起前的当前组 id，失败或停止时恢复选中。 */
  readonly rollbackGroupId?: string
  /** new-group：发起前的选中版本 id，失败或停止时恢复选中。 */
  readonly rollbackVersionId?: string
  readonly request: OptimizeRequestBody
  readonly startedAt: number
}

/** 卡片完整状态。 */
export interface CardState {
  readonly phase: CardPhase
  readonly snapshot: DraftSnapshot
  readonly templateId: string
  readonly mode: OptimizeMode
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
  /** 上一次运行是被用户停止（而非失败）：用于 DONE 后显示「已停止，已回滚」横幅。 */
  readonly stopped?: boolean
}

/** 状态机事件。 */
export type CardEvent =
  | { readonly type: 'templates'; readonly templates: readonly TemplateSummary[] }
  | { readonly type: 'template'; readonly templateId: string }
  | { readonly type: 'mode'; readonly mode: OptimizeMode }
  | { readonly type: 'start'; readonly request: OptimizeRequestBody; readonly at: number }
  /** DONE 就地编辑当前选中版本文本（仅内存，ADR-010）。 */
  | { readonly type: 'edit'; readonly text: string }
  /** DONE 继续优化：在当前组追加版本；`request` 的 prompt 为选中版本全文。 */
  | { readonly type: 'iterate'; readonly request: OptimizeRequestBody; readonly at: number }
  /** DONE 切换当前组的选中版本，不重发请求。 */
  | { readonly type: 'version'; readonly versionId: string }
  /** DONE 历史区「恢复为当前」：切回历史组（保留历史，不清空）；可同时指定该组选中版本。 */
  | { readonly type: 'restoreGroup'; readonly groupId: string; readonly versionId?: string }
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

/** 打开卡片时的初态；空草稿由入口拦截、不进入卡片，初态恒为 READY。 */
export function createCardState(
  snapshot: DraftSnapshot,
  config: {
    readonly templateId: string
    readonly mode: OptimizeMode
  },
): CardState {
  return {
    // 空草稿由入口拦截，不会进入卡片；打开即进入 READY（首帧由布防转倒计时或运行）。
    phase: 'ready',
    snapshot,
    templateId: config.templateId,
    mode: config.mode,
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
    case 'start': {
      // 倒计时归零后从 COUNTDOWN 直接进入 RUNNING（倒计时只由首次打开布防）。
      if (!canStart(state) && state.phase !== 'countdown') return state
      const previous = activeGroup(state)
      return {
        ...state,
        phase: 'running',
        streamBuffer: '',
        errorCode: undefined,
        requestId: undefined,
        replacedAt: undefined,
        countdownEndsAt: undefined,
        stopped: undefined,
        // 旧当前组在运行期原地不动（#64）：既不进历史、也不清空当前位，只有新组
        // 完成后才折进历史。这里只登记发起时的选中版本，供失败回滚。
        pendingRun: {
          kind: 'new-group',
          ...(previous === undefined
            ? {}
            : { rollbackGroupId: previous.id, rollbackVersionId: previous.selectedVersionId }),
          request: event.request,
          startedAt: event.at,
        },
      }
    }
    case 'iterate': {
      // 只在 DONE 且有当前组时可用；不动组列表，仅登记追加目标与基准。
      if (state.phase !== 'done') return state
      const current = activeGroup(state)
      if (current === undefined) return state
      return {
        ...state,
        phase: 'running',
        streamBuffer: '',
        errorCode: undefined,
        requestId: undefined,
        replacedAt: undefined,
        stopped: undefined,
        pendingRun: {
          kind: 'iterate',
          groupId: current.id,
          baseVersionId: current.selectedVersionId,
          request: event.request,
          startedAt: event.at,
        },
      }
    }
    case 'version': {
      if (state.phase !== 'done') return state
      const current = activeGroup(state)
      if (current === undefined) return state
      if (!current.versions.some((item) => item.id === event.versionId)) return state
      if (current.selectedVersionId === event.versionId) return state
      return {
        ...state,
        groups: state.groups.map((group) =>
          group.id === current.id ? { ...group, selectedVersionId: event.versionId } : group,
        ),
      }
    }
    case 'edit': {
      // 仅 DONE：把当前组选中版本的文本就地覆盖并标记 edited；不重发请求、不改版本号/相位。
      if (state.phase !== 'done') return state
      const current = activeGroup(state)
      if (current === undefined) return state
      return {
        ...state,
        groups: state.groups.map((group) =>
          group.id === current.id
            ? {
                ...group,
                versions: group.versions.map((item) =>
                  item.id === group.selectedVersionId
                    ? { ...item, text: event.text, edited: true }
                    : item,
                ),
              }
            : group,
        ),
      }
    }
    case 'restoreGroup': {
      if (state.phase !== 'done') return state
      const target = state.groups.find((group) => group.id === event.groupId)
      if (target === undefined) return state
      const versionId = event.versionId
      if (versionId !== undefined && !target.versions.some((item) => item.id === versionId)) {
        return state
      }
      return {
        ...state,
        activeGroupId: target.id,
        groups:
          versionId === undefined
            ? state.groups
            : state.groups.map((group) =>
                group.id === target.id ? { ...group, selectedVersionId: versionId } : group,
              ),
      }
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
      return rollbackPending(state, state.pendingRun, event.code)
    }
    case 'reject': {
      // 卡片已关闭后迟到的鉴权拒绝不再改相位；否则会把 CLOSED 重新拉回界面状态。
      if (state.phase === 'closed') return state
      // 本地预检失败可能发生在发起前（无 pendingRun），也可能在运行中收到。
      return rollbackPending(state, state.pendingRun, event.code)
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
      // 停止不算失败：恢复上一个完整状态，不显示错误横幅。
      return rollbackPending(state, state.pendingRun, undefined)
    }
    case 'replaced':
      return { ...state, replacedAt: event.at }
    case 'close':
      // 关闭即丢弃全部优化组、版本与历史（TC-65）。卡片本身也会被卸载，
      // 这里显式清空是为了让「关闭清空」在状态层可断言，不依赖卸载时机。
      return {
        ...state,
        phase: 'closed',
        groups: [],
        activeGroupId: undefined,
        streamBuffer: '',
        pendingRun: undefined,
        requestId: undefined,
        countdownEndsAt: undefined,
        stopped: undefined,
        errorCode: undefined,
      }
    default:
      return state
  }
}

/** 回到 DONE 并恢复指定组与选中版本。 */
function restoreSelection(
  state: CardState,
  base: CardState,
  groupId: string,
  versionId: string | undefined,
): CardState {
  return {
    ...base,
    phase: 'done',
    activeGroupId: groupId,
    groups: state.groups.map((group) =>
      group.id === groupId && versionId !== undefined
        ? { ...group, selectedVersionId: versionId }
        : group,
    ),
  }
}

/**
 * 失败 / 停止后的回滚。
 *
 * - iterate：保留组与已有版本，把选中版本恢复为发起前的基准版本，落 DONE。
 * - new-group：恢复发起前的选中版本（运行期当前组原地不动，只需纠正选中），落 DONE；
 *   无旧组时按有无 `errorCode` 落到 ERROR（失败）或 READY（停止）。
 *
 * `errorCode === undefined` 表示停止（无错误横幅），否则为失败。
 */
function rollbackPending(
  state: CardState,
  pending: PendingRun | undefined,
  errorCode: ErrorCode | undefined,
): CardState {
  const base = {
    ...state,
    streamBuffer: '',
    pendingRun: undefined,
    requestId: undefined,
    countdownEndsAt: undefined,
    ...(errorCode === undefined
      ? { stopped: state.groups.length > 0 }
      : { stopped: undefined, errorCode }),
  }

  if (pending?.kind === 'iterate' && pending.groupId !== undefined) {
    return restoreSelection(state, base, pending.groupId, pending.baseVersionId)
  }

  const rollbackGroupId = pending?.rollbackGroupId
  if (rollbackGroupId !== undefined) {
    return restoreSelection(state, base, rollbackGroupId, pending?.rollbackVersionId)
  }

  let phase: CardPhase
  if (state.groups.length > 0) phase = 'done'
  else if (errorCode === undefined) phase = 'ready'
  else phase = 'error'
  return { ...base, phase }
}

/**
 * 收到 `done`：按 pendingRun 建新组或向当前组追加版本。
 *
 * - new-group：新建 `grp_<序号>_<时间>` 组，落地 v1 并选中。
 * - iterate：向 `pending.groupId` 追加 `vN+1`（version=versions.length+1），选中新版本。
 */
function finishRun(state: CardState, pending: PendingRun, text: string, at: number): CardState {
  const clear = {
    streamBuffer: '',
    pendingRun: undefined,
    requestId: undefined,
    errorCode: undefined,
    stopped: undefined,
  }

  if (pending.kind === 'iterate') {
    const target =
      pending.groupId === undefined
        ? undefined
        : state.groups.find((group) => group.id === pending.groupId)
    if (target === undefined) {
      return {
        ...state,
        ...clear,
        phase: 'error',
        errorCode: 'E_INTERNAL',
        activeGroupId: undefined,
      }
    }

    const version: ResultVersion = {
      id: `${target.id}_v${target.versions.length + 1}`,
      version: target.versions.length + 1,
      text,
      edited: false,
      kind: 'iterate',
      baseVersionId: pending.baseVersionId ?? null,
      request: pending.request,
    }
    const updated: OptimizationGroup = {
      ...target,
      versions: [...target.versions, version],
      selectedVersionId: version.id,
    }
    return {
      ...state,
      ...clear,
      phase: 'done',
      groups: state.groups.map((group) => (group.id === target.id ? updated : group)),
      activeGroupId: target.id,
    }
  }

  const groupId = `grp_${state.groups.length + 1}_${at.toString(32)}`
  const version: ResultVersion = {
    id: `${groupId}_v1`,
    version: 1,
    text,
    edited: false,
    kind: 'initial',
    baseVersionId: null,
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
