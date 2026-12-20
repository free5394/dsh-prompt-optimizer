/**
 * 写系统剪贴板。全仓唯一的 `navigator.clipboard.writeText` 调用点。
 *
 * 宿主或测试环境可能没有 `navigator.clipboard`，此时返回 `undefined`——调用方据此
 * 区分「无法复制」（不改回显）与「复制失败」（静默，也不回显）。
 */

/** 写剪贴板；环境不提供时返回 undefined。 */
export function copyToClipboard(text: string): Promise<void> | undefined {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (clipboard === undefined) return undefined
  return clipboard.writeText(text)
}
