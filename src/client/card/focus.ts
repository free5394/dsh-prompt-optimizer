/**
 * 焦点工具：模态面板内的 Tab 循环。
 *
 * 卡片整体的 Tab 循环与「继续优化」模态框面板内的循环是同一份语义——
 * 在首尾之间回绕、两端之间不拦（规格 06 §14）。
 */

import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

/** Tab 焦点循环：在 `list` 首尾之间回绕，两端之间不拦。 */
export function trapTabFocus(
  event: ReactKeyboardEvent<HTMLElement> | KeyboardEvent,
  list: readonly HTMLElement[],
): void {
  const first = list[0]
  const last = list[list.length - 1]
  if (first === undefined || last === undefined) return
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}
