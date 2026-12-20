/**
 * 可折叠区域的外壳：`<details>` + 受控 `<summary>` 表头。
 *
 * 卡片里三处折叠区（原文、历史、优化工作区）用同一套受控开合与锁定语义，
 * 差别只在表头内容、meta 与展开后的正文。抽出来的目的只是让这三处不必各自
 * 重写一遍 `preventDefault` 与锁定复位（见 `detailsLockProps` 的注释）。
 */

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'

/**
 * 锁定时把被宿主翻开的 `<details>` 复位回受控 `open`。
 *
 * 浏览器在 `preventDefault` 之外仍可能异步翻 `open`（jsdom 尤其如此），
 * 因此在 `onToggle` 里再兜一次。
 */
export function detailsLockProps(
  locked: boolean,
  isOpen: boolean,
): { onToggle: (event: { currentTarget: HTMLDetailsElement }) => void } {
  return {
    onToggle: (event: { currentTarget: HTMLDetailsElement }) => {
      if (locked && event.currentTarget.open !== isOpen) event.currentTarget.open = isOpen
    },
  }
}

/** 受控折叠表头的点击处理：拦掉 `<summary>` 原生开合，锁定态不动 state。 */
export function regionToggleProps(
  locked: boolean,
  isOpen: boolean,
  setOpen: (next: boolean) => void,
): { 'aria-disabled'?: true; onClick: (event: ReactMouseEvent<HTMLElement>) => void } {
  return {
    ...(locked ? { 'aria-disabled': true as const } : {}),
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault()
      if (locked) return
      setOpen(!isOpen)
    },
  }
}

/** 折叠区属性。 */
export interface RegionProps {
  /** `<details>` 的 id；没有时省略。 */
  readonly id?: string
  /** `<details>` 的类名（各处基础样式不同）。 */
  readonly className: string
  /** `<details>` 上的 `data-dsh-po-*` 锚点属性名。 */
  readonly anchor: `data-${string}`
  /** 表头左侧标题。 */
  readonly title: ReactNode
  /** 表头右侧的 meta（原文块显示字数）；没有时不渲染。 */
  readonly meta?: ReactNode
  readonly open: boolean
  readonly setOpen: (next: boolean) => void
  /** 运行期锁定：表头不改 state，`<details>` 的 open 保持受控值。 */
  readonly locked: boolean
  readonly children: ReactNode
}

/** 受控折叠区：表头 + 正文。 */
export function Region(props: RegionProps): ReactNode {
  const { id, className, anchor, title, meta, open, setOpen, locked, children } = props
  return (
    <details
      {...(id === undefined ? {} : { id })}
      className={className}
      {...{ [anchor]: '' }}
      open={open}
      {...detailsLockProps(locked, open)}
    >
      <summary
        className="dsh-po-region-head"
        data-dsh-po-region-head=""
        {...regionToggleProps(locked, open, setOpen)}
      >
        <span className="dsh-po-region-title" data-dsh-po-region-title="">
          {title}
        </span>
        {meta === undefined ? null : meta}
      </summary>
      {children}
    </details>
  )
}
