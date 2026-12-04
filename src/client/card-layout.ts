/**
 * 草稿浮层卡片的定位计算。
 *
 * 纯函数，不依赖 DOM 与 window，便于在 Node 里回归布局边界；
 * `DraftCard` 的 `computeLayout` 只负责从元素上取矩形并传入视口尺寸。
 */

/** 卡片相对视口的定位结果。 */
export interface CardLayout {
  readonly left: number
  readonly width: number
  readonly maxHeight: number
  readonly bottom?: number
  readonly top?: number
}

/** 锚点（或输入区）的视口矩形；只用到这三个边。 */
export interface CardRect {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

/** 视口尺寸。 */
export interface CardViewport {
  readonly width: number
  readonly height: number
}

/** 上方空间小于该值时把卡片翻到输入区下方。 */
const FLIP_THRESHOLD = 240

/** 卡片与视口边缘的最小间距。 */
const VIEWPORT_GAP = 8

/**
 * 计算卡片相对视口的位置；上方不足 240px 时翻到输入区下方。
 *
 * @param anchorRect - 锚点（优先取输入区）的视口矩形。
 * @param viewport - 视口宽高。
 */
export function computeCardLayout(anchorRect: CardRect, viewport: CardViewport): CardLayout {
  const width = Math.min(480, viewport.width - 32)
  const left = Math.max(VIEWPORT_GAP, Math.min(anchorRect.left, viewport.width - width - VIEWPORT_GAP))
  const spaceAbove = anchorRect.top - 16
  const maxHeight = Math.min(560, viewport.height * 0.6)

  if (spaceAbove >= FLIP_THRESHOLD) {
    return {
      left,
      width,
      bottom: viewport.height - anchorRect.top + VIEWPORT_GAP,
      maxHeight: Math.min(maxHeight, spaceAbove),
    }
  }
  const top = anchorRect.bottom + VIEWPORT_GAP
  return {
    left,
    width,
    top,
    maxHeight: Math.max(120, Math.min(maxHeight, viewport.height - top - VIEWPORT_GAP)),
  }
}
