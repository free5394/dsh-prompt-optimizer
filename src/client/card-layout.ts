/**
 * 卡片相对锚点的几何计算。
 *
 * 从 `Card.tsx` 抽出来单独放：这段是纯函数，只读 DOM 矩形与视口尺寸，
 * 但边界条件（窄视口、贴右边缘、上方空间不足）靠肉眼很难覆盖，单独测试成本最低。
 */

/** 卡片在视口中的位置与尺寸。 */
export interface CardLayout {
  readonly left: number
  readonly width: number
  readonly maxHeight: number
  readonly bottom?: number
  readonly top?: number
  /** 矮视口 / 上下都放不下时改为居中弹层（06-ui §12）。 */
  readonly centered?: boolean
}

/** 卡片与视口边缘的最小留白。 */
const INSET = 8
/** 卡片与输入区之间的间距。 */
const GAP = 8
/** 最大宽度与最大高度上限。 */
const MAX_WIDTH = 480
const MAX_HEIGHT = 560
/** 上方至少留这么多像素才向上展开，否则翻到输入区下方。 */
const MIN_SPACE_ABOVE = 240
/** 向下展开时允许的最小高度；低于此值说明下方也放不下，改为居中弹层。 */
const MIN_HEIGHT_BELOW = 120

/**
 * 计算卡片相对视口的位置。
 *
 * - 上方空间足够（≥ 240px）→ 贴着锚点向上展开。
 * - 上方不足但下方放得下 → 翻到输入区下方。
 * - 上下都放不下（矮视口 / 输入框停靠底部）→ 居中弹层，不再压成窄缝内部滚动。
 *
 * @param anchor - 输入区锚点；若其祖先里有 `[data-composer-card]`，以祖先矩形为准。
 */
export function computeLayout(anchor: HTMLElement): CardLayout {
  const composer = anchor.closest('[data-composer-card]')
  const rect = (composer ?? anchor).getBoundingClientRect()
  const width = Math.min(MAX_WIDTH, window.innerWidth - 32)
  const left = Math.max(INSET, Math.min(rect.left, window.innerWidth - width - INSET))
  const spaceAbove = rect.top - 16
  const spaceBelow = window.innerHeight - rect.bottom - INSET
  const maxHeight = Math.min(MAX_HEIGHT, window.innerHeight * 0.6)

  if (spaceAbove < MIN_SPACE_ABOVE && spaceBelow < MIN_HEIGHT_BELOW) {
    // 矮视口：居中弹层，宽 min(480, 100vw-32)，高 min(560, 80vh)，四周留白。
    return {
      centered: true,
      left: 0,
      width,
      maxHeight: Math.min(MAX_HEIGHT, window.innerHeight * 0.8),
    }
  }

  if (spaceAbove >= MIN_SPACE_ABOVE) {
    return {
      left,
      width,
      bottom: window.innerHeight - rect.top + GAP,
      maxHeight: Math.min(maxHeight, spaceAbove),
    }
  }
  const top = rect.bottom + GAP
  return {
    left,
    width,
    top,
    maxHeight: Math.max(MIN_HEIGHT_BELOW, Math.min(maxHeight, window.innerHeight - top - INSET)),
  }
}
