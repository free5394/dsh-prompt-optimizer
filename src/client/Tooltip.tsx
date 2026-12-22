/**
 * 轻量 Tooltip：复刻宿主 InputBar 的 500ms 延迟、hover/focus 触发与 portal
 * 定位，但不依赖 `@deepseek-ai/dsh-client-ui-primitives`（浏览器 bundle 白名单
 * 之外的模块无法 require）。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

/** 浮层与视口边缘的最小留白（px）。 */
const VIEWPORT_MARGIN = 8
/** 浮层与锚点之间的竖直间隔（px）。 */
const ANCHOR_GAP = 6

/**
 * 锚点上方 6px 的浮层；左右按浮层自身宽度夹进视口，锚点滚动或视口缩放时重算。
 * 浮层比视口还宽时不夹取（保持左缘对齐视口留白），避免出现负偏移。
 */
export function Tooltip({ label, anchor, visible, id }: TooltipProps) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)
  const bubbleRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    if (!visible || anchor === null) {
      setPosition(null)
      return
    }
    const update = (): void => {
      const rect = anchor.getBoundingClientRect()
      const bubble = bubbleRef.current
      const width = bubble === null ? 0 : bubble.offsetWidth
      const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - VIEWPORT_MARGIN - width)
      setPosition({
        left: Math.round(Math.max(VIEWPORT_MARGIN, Math.min(rect.left, maxLeft))),
        top: Math.round(rect.top - ANCHOR_GAP),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor, visible])

  // 浮层自身宽度变化（换行/字号）时重算左缘；滚动不重建观察器。
  useEffect(() => {
    const bubble = bubbleRef.current
    if (bubble === null || position === null) return
    const clamp = (): void => {
      const maxLeft = Math.max(
        VIEWPORT_MARGIN,
        window.innerWidth - VIEWPORT_MARGIN - bubble.offsetWidth,
      )
      const clamped = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(position.left, maxLeft)))
      if (clamped !== position.left) setPosition({ left: clamped, top: position.top })
    }
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(clamp)
    observer.observe(bubble)
    return () => observer.disconnect()
  }, [position])

  if (!visible || position === null) return null

  return createPortal(
    <div
      ref={bubbleRef}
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
