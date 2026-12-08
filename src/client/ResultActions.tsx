/**
 * 结果操作按钮组：复制 / 替换 / 继续优化。
 *
 * 「本次优化结果」与「历史优化组」共用这一份按钮渲染与固定顺序（复制 → 替换 →
 * 继续优化）；调用方只决定呈现哪些动作、按钮层级与点击行为。容器由调用方提供：
 * 两处结果的动作行位置不同（底部按钮区 / 结果动作行 / 历史组内），组本身不额外包
 * 一层 DOM，避免改变既有布局。
 */

import type { Ref } from 'react'

/** 结果动作种类，同时用作组内按钮的稳定 key 与测试定位标记。 */
export type ResultActionKind = 'copy' | 'replace' | 'continueOptimize'

/** 按钮层级：主按钮、次按钮（缺省）、文本按钮。 */
export type ResultActionVariant = 'primary' | 'secondary' | 'text'

/** 一个结果动作。 */
export interface ResultAction {
  readonly kind: ResultActionKind
  /** 文案由调用方决定：「复制/已复制」「替换/已替换」的回显状态在调用方。 */
  readonly label: string
  readonly onClick: () => void
  readonly variant?: ResultActionVariant
  /** 需要在关闭子界面后归还焦点的动作（继续优化）用它取按钮句柄。 */
  readonly buttonRef?: Ref<HTMLButtonElement>
}

/** 结果操作组属性。 */
export interface ResultActionsProps {
  readonly actions: readonly ResultAction[]
}

/** 层级 → 类名；次按钮是基线，不附加修饰类。 */
const VARIANT_CLASS: Record<ResultActionVariant, string> = {
  primary: 'dsh-po-btn dsh-po-btn--primary',
  secondary: 'dsh-po-btn',
  text: 'dsh-po-btn dsh-po-btn--text',
}

/** 渲染结果动作按钮；不包容器，调用方按各自布局放置。 */
export function ResultActions({ actions }: ResultActionsProps) {
  return (
    <>
      {actions.map((action) => (
        <button
          key={action.kind}
          ref={action.buttonRef}
          type="button"
          className={VARIANT_CLASS[action.variant ?? 'secondary']}
          data-dsh-po-action={action.kind}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ))}
    </>
  )
}
