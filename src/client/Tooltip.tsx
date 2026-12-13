/**
 * 轻量 Tooltip：复刻宿主 InputBar 的 500ms 延迟、hover/focus 触发与 portal
 * 定位，但不依赖 `@deepseek-ai/dsh-client-ui-primitives`（浏览器 bundle 白名单
 * 之外的模块无法 require）。
 */

import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/** Tooltip 属性。 */
export interface TooltipProps {
  /** 文案。 */
  readonly label: string
  /** 锚点元素；为空时不渲染。 */
  readonly anchor: HTMLElement | null
  /** 是否可见。 */
  readonly visible: boolean
  /** 浮层元素 id；供 `aria-describedby` 指向。 */
  readonly id?: string
}

/** 锚点上方 6px 的浮层。 */
export function Tooltip({ label, anchor, visible, id }: TooltipProps) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!visible || anchor === null) {
      setPosition(null)
      return
    }
    const rect = anchor.getBoundingClientRect()
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 24)),
      top: rect.top - 6,
    })
  }, [anchor, visible])

  if (!visible || position === null) return null

  return createPortal(
    <div
      className="dsh-po-tooltip"
      id={id}
      role="tooltip"
      data-dsh-po-tooltip=""
      style={{ left: position.left, top: position.top, transform: 'translateY(-100%)' }}
    >
      {label}
    </div>,
    document.body,
  )
}
