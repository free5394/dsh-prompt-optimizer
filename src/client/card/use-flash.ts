/**
 * 一次性的「回显」状态：给一个 id 打上标记，`durationMs` 后自动消失。
 *
 * 卡片里有四处同形状的回显：本次结果的「已复制 / 已替换」与历史组的两个同名回显。
 * 各 id 独立计时、互不干扰；卸载时清掉全部计时器，避免卸载后仍写 state。
 */

import { useCallback, useEffect, useRef, useState } from 'react'

/** 回显状态与触发函数。 */
export interface Flash {
  /** 当前处于回显中的 id 集合。 */
  readonly showing: ReadonlySet<string>
  /**
   * 让 id 开始回显（已在回显中则重新计时）。
   *
   * 给了 `exclusivePrefix` 时，先清掉同前缀（`前缀:…`）里其它还在回显的 id——
   * 历史组的「同一时刻只回显被点的那一组」就是靠它（计划 R2）。
   */
  readonly flash: (id: string, exclusivePrefix?: string) => void
}

/** 创建一个按时长自动消失的回显器。 */
export function useFlash(durationMs: number): Flash {
  const [showing, setShowing] = useState<ReadonlySet<string>>(() => new Set())
  const timers = useRef(new Map<string, number>())

  const flash = useCallback(
    (id: string, exclusivePrefix?: string) => {
      if (exclusivePrefix !== undefined) {
        for (const other of [...timers.current.keys()]) {
          if (other === id || !other.startsWith(`${exclusivePrefix}:`)) continue
          const timer = timers.current.get(other)
          if (timer !== undefined) window.clearTimeout(timer)
          timers.current.delete(other)
        }
        setShowing((current) => {
          const kept = [...current].filter(
            (entry) => entry === id || !entry.startsWith(`${exclusivePrefix}:`),
          )
          return new Set(kept)
        })
      }
      setShowing((current) => new Set(current).add(id))
      const existing = timers.current.get(id)
      if (existing !== undefined) window.clearTimeout(existing)
      const timer = window.setTimeout(() => {
        timers.current.delete(id)
        setShowing((current) => {
          if (!current.has(id)) return current
          const next = new Set(current)
          next.delete(id)
          return next
        })
      }, durationMs)
      timers.current.set(id, timer)
    },
    [durationMs],
  )

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
    }
  }, [])

  return { showing, flash }
}
