/**
 * 区域外壳与区域头：`RegionHead` 供三区共用，`Region` 是它的折叠版本。
 *
 * 卡片里三处区域（原文、历史、优化工作区）的表头必须长得一样：箭头、标题、meta
 * 三格，间距由 `.dsh-po-region-head` 的 flex `gap` 统一给。箭头刻意做成真实
 * `<span>` 而不是 `summary::before`——伪元素不在 flex 流里，吃不到 `gap`，两处
 * 箭头间距就会肉眼可辨地不同（06-ui §5）。抽成一份 `RegionHead` 是为了让优化区
 * 那块静态表头与折叠区共用同一段结构，不再各写一遍。
 *
 * `Region` 额外承担受控开合与锁定：拦掉 `preventDefault` 与锁定复位（见
 * `detailsLockProps` 的注释）；优化区不用 `Region`，它是不可折叠的普通容器。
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

/** 区域头属性：三区共用。 */
export interface RegionHeadProps {
  /** 标题文字。 */
  readonly title: ReactNode
  /** 标题右侧的 meta（原始区字数、历史区组数、优化区留空）；没有时不渲染。 */
  readonly meta?: ReactNode
  /** 是否处在展开态：决定箭头朝向（`data-open`）。 */
  readonly open: boolean
  /**
   * 锁定态：折叠区在 `RUNNING` 时标 `aria-disabled`（说明它此刻点不动）；
   * 优化区不可折叠但并非被锁，恒为 `false`。
   */
  readonly disabled?: boolean
}

/**
 * 区域头：箭头 + 标题 + meta 三格。
 *
 * 折叠区与优化区都用它渲染，结构不会再分叉：折叠区由外层 `<summary>` 承担点击，
 * 区头自己只带 `aria-disabled`；优化区 `open` 恒为真、不带 `aria-disabled`，因此
 * 不可点击也不可聚焦。
 */
export function RegionHead(props: RegionHeadProps): ReactNode {
  const { title, meta, open, disabled = false } = props
  return (
    <div
      className="dsh-po-region-head"
      data-dsh-po-region-head=""
      {...(disabled ? { 'aria-disabled': 'true' as const } : {})}
    >
      <span
        className="dsh-po-region-arrow"
        data-dsh-po-region-arrow=""
        aria-hidden="true"
        {...(open ? { 'data-open': '' } : {})}
      >
        ▸
      </span>
      <span className="dsh-po-region-title" data-dsh-po-region-title="">
        {title}
      </span>
      {meta === undefined ? null : meta}
    </div>
  )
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
      <summary {...regionToggleProps(locked, open, setOpen)}>
        <RegionHead title={title} meta={meta} open={open} disabled={locked} />
      </summary>
      {children}
    </details>
  )
}
