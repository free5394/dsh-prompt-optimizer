/**
 * 卡片派生的纯函数视图：把 `CardState` 与本地界面状态算成「显示什么」。
 *
 * 这里全是数据变换，不碰 React、不碰 DOM，便于单测；`Card.tsx` 只负责把用户的
 * 操作翻译成 reducer 事件，并把本文件的字段铺进 JSX。
 *
 * 口径来源：`docs/spec/06-ui.md` §4/§7/§14；「历史优化」定义见 `GLOSSARY.md`。
 */

import type { TemplateSummary } from '../../shared/api.ts'
import { MAX_DIRECTION_CHARS } from '../../shared/api.ts'
import {
  activeGroup,
  activeGroupNumber,
  pendingGroupNumber,
  selectedVersion,
  type CardState,
  type OptimizationGroup,
  type ResultVersion,
} from '../../shared/card.ts'
import { charCount } from '../../shared/text.ts'

/** 唯一迭代模板的内置 id；自定义 `iterate` 模板本期不参与选择（需求 §2.2、§5.2）。 */
export const ITERATE_TEMPLATE_ID = 'iterate-general'

/** 历史区里的一个组：组号取自 `groups` 里的序号（1 起），选中版本可能被历史区本地改写。 */
export interface HistoryEntry {
  readonly group: OptimizationGroup
  readonly ordinal: number
  readonly selectedId: string
}

/** 本地界面状态里会影响派生的那部分。 */
export interface CardViewUi {
  /** 继续优化模态框里填的方向原文（未 trim）。 */
  readonly iterateDirection: string
  /** 历史区每组的本地选中版本；缺省取组的 `selectedVersionId`。 */
  readonly historySelection: Readonly<Record<string, string>>
  /** 「已替换」回显的剩余时长计算基准（毫秒）。 */
  readonly now: number
}

/** 卡片派生的全部结果。 */
export interface CardViewModel {
  readonly group: OptimizationGroup | undefined
  readonly version: ResultVersion | undefined
  readonly groupNumber: number
  readonly history: readonly HistoryEntry[]
  /** 某一版本的版本号；`baseVersionId` 为空或不在当前组时返回 undefined。 */
  readonly versionBaseNumber: (baseVersionId: string | null) => number | undefined
  /** 内置「通用迭代模板」；清单里没有时 undefined。 */
  readonly iterateTemplate: TemplateSummary | undefined
  /** 继续优化模态框里迭代模板下拉的当前值。 */
  readonly iterateTemplateValue: string
  /** 继续优化模态框的【提交】是否可用。 */
  readonly canConfirmIterate: boolean
  /** RUNNING 相位。 */
  readonly running: boolean
  /** RUNNING 时标题显示的组号：新建组用待建序号，iterate 用当前组号。 */
  readonly runningGroupNumber: number
  /** RUNNING 与 STOPPING：沿用同一结果视图，避免停止瞬间内容闪空。 */
  readonly generating: boolean
  /** 运行期（RUNNING/STOPPING）锁定可交互性与 aria-disabled。 */
  readonly regionsLocked: boolean
  /** 本请求是否流式（`pendingRun.request.stream === true`）。 */
  readonly streaming: boolean
  /** 结果框是否渲染：有可展示内容才渲染（无内容时不渲染节点）。 */
  readonly resultVisible: boolean
  /** 流式预览中的临时版本：首段到达起出现，`done` 前不入 group.versions。 */
  readonly streamingVersion: ResultVersion | undefined
  /** 版本条渲染的版本（含流式临时版本）。 */
  readonly chipVersions: readonly ResultVersion[]
  /** 版本条当前选中的版本 id。 */
  readonly chipSelectedId: string
  /** 结果区当前显示的文本：生成中为流缓冲，否则为选中版本。 */
  readonly preview: string
  /** 「已替换」回显（2 秒）。 */
  readonly replaced: boolean
}

/**
 * 迭代模板：只认内置 `iterate-general`，用户目录里的 `iterate` 模板本期不提供。
 */
export function resolveIterateTemplate(
  templates: readonly TemplateSummary[],
): TemplateSummary | undefined {
  return templates.find((item) => item.id === ITERATE_TEMPLATE_ID && item.builtin)
}

/**
 * 历史优化：当前组之外、按创建时间倒序的组（`GLOSSARY.md`「历史优化」）。
 *
 * 每组带在 `groups` 里的序号（1 起）与历史区当前显示的版本——本地选中优先，
 * 没选过时取组的 `selectedVersionId`。
 */
export function historyEntries(
  state: CardState,
  selection: Readonly<Record<string, string>>,
): HistoryEntry[] {
  return state.groups
    .map((group, index) => ({ group, ordinal: index + 1 }))
    .filter((entry) => entry.group.id !== state.activeGroupId)
    .sort((left, right) => right.group.createdAt - left.group.createdAt)
    .map((entry) => ({
      ...entry,
      selectedId: selection[entry.group.id] ?? entry.group.selectedVersionId,
    }))
}

/** 计算卡片的全部派生值。 */
export function viewOf(state: CardState, ui: CardViewUi): CardViewModel {
  const group = activeGroup(state)
  const version = selectedVersion(state)
  const direction = ui.iterateDirection.trim()
  const iterateTemplate = resolveIterateTemplate(state.templates)
  const generating = state.phase === 'running' || state.phase === 'stopping'
  const pending = state.pendingRun
  const streaming = pending?.request.stream === true
  const hasStreamText = state.streamBuffer.length > 0
  const streamingVersion: ResultVersion | undefined =
    generating && streaming && hasStreamText && pending !== undefined
      ? {
          id: 'stream-preview',
          version: pending.kind === 'iterate' ? (group?.versions.length ?? 0) + 1 : 1,
          text: state.streamBuffer,
          edited: false,
          kind: pending.kind === 'iterate' ? 'iterate' : 'initial',
          baseVersionId: pending.kind === 'iterate' ? (pending.baseVersionId ?? null) : null,
          request: pending.request,
        }
      : undefined
  let preview: string
  if (generating) {
    if (hasStreamText) {
      preview = state.streamBuffer
    } else if (pending?.kind === 'iterate') {
      preview = version?.text ?? ''
    } else {
      preview = ''
    }
  } else {
    preview = version?.text ?? ''
  }

  return {
    group,
    version,
    groupNumber: activeGroupNumber(state),
    history: historyEntries(state, ui.historySelection),
    versionBaseNumber: (baseVersionId) =>
      group?.versions.find((item) => item.id === baseVersionId)?.version,
    iterateTemplate,
    iterateTemplateValue: iterateTemplate?.id ?? ITERATE_TEMPLATE_ID,
    canConfirmIterate:
      direction.length > 0 &&
      charCount(direction) <= MAX_DIRECTION_CHARS &&
      iterateTemplate !== undefined,
    running: state.phase === 'running',
    runningGroupNumber:
      state.pendingRun?.kind === 'iterate' ? activeGroupNumber(state) : pendingGroupNumber(state),
    generating,
    regionsLocked: generating,
    streaming,
    resultVisible: generating
      ? pending?.kind === 'iterate' || streamingVersion !== undefined
      : state.phase === 'done' && version !== undefined,
    streamingVersion,
    chipVersions:
      streamingVersion === undefined
        ? (group?.versions ?? [])
        : [...(group?.versions ?? []), streamingVersion],
    chipSelectedId: streamingVersion?.id ?? group?.selectedVersionId ?? '',
    preview,
    replaced: state.replacedAt !== undefined && ui.now - state.replacedAt < 2000,
  }
}
