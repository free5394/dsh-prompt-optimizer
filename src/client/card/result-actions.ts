/**
 * 结果动作的构造：复制与替换。
 *
 * 本次结果与历史组用的是同一套语义，只差「回显 id」与「作用于哪段文本」。
 * 继续优化只属于本次结果（历史组不提供，06 §4/§7），因此留在 `Card.tsx`。
 */

import type { ResultAction } from '../ResultActions.tsx'
import { copyToClipboard } from './clipboard.ts'

/** 一组结果动作需要的写剪贴板、写回与回显能力。 */
export interface ResultActionOptions {
  /** 回显 id：同一次操作在 DOM 上只回显这一处。 */
  readonly copyFlashId?: string
  /** 复制成功后触发的回显；同样用于替换成功。 */
  readonly onCopied: (id: string) => void
  /** 该回显 id 当前是否在回显窗口内——决定按钮显示「已复制 / 已替换」。 */
  readonly isFlashing: (id: string) => boolean
  /** 要「替换」的文本；返回 false 表示没有写回（用户取消或写入失败）。 */
  readonly writeBack: (text: string) => boolean
  /** 替换成功后触发的回显 id。 */
  readonly replaceFlashId?: string
  /** 宿主没有写回能力时不出现在动作组里。 */
  readonly canReplace: boolean
  /** 复制按钮的层级：宿主没有写回能力时复制接任主按钮。 */
  readonly copyVariant: ResultAction['variant']
  readonly copiedLabel: string
  readonly copyLabel: string
  readonly replacedLabel: string
  readonly replaceLabel: string
}

/**
 * 构造复制 + 替换两个动作（顺序固定：复制 → 替换）。
 *
 * 标签只在这里按回显状态选一次：回显 id 命中就显示「已复制 / 已替换」。
 * 复制失败静默、不回显（计划 R3）；没有剪贴板能力时同样不改文案。
 */
export function createResultActions(
  text: string | undefined,
  options: ResultActionOptions,
): ResultAction[] {
  const flashing = (id: string | undefined): boolean =>
    id !== undefined && id !== '' && options.isFlashing(id)

  const actions: ResultAction[] = [
    {
      kind: 'copy',
      label: flashing(options.copyFlashId) ? options.copiedLabel : options.copyLabel,
      variant: options.copyVariant,
      onClick: () => {
        if (text === undefined) return
        void copyToClipboard(text)?.then(
          () => {
            if (options.copyFlashId !== undefined) options.onCopied(options.copyFlashId)
          },
          () => undefined,
        )
      },
    },
  ]

  if (options.canReplace) {
    actions.push({
      kind: 'replace',
      label: flashing(options.replaceFlashId) ? options.replacedLabel : options.replaceLabel,
      variant: 'primary',
      onClick: () => {
        if (text === undefined) return
        if (!options.writeBack(text)) return
        if (options.replaceFlashId !== undefined) options.onCopied(options.replaceFlashId)
      },
    })
  }
  return actions
}
