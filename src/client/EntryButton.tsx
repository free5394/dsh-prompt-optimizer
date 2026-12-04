/**
 * 输入框左侧入口按钮。
 *
 * 只在 composer 处于 `plain` 阶段时可用；Tooltip 延迟 500ms，hover 与键盘
 * 聚焦都触发，点击后打开优化卡片。
 */

import { useEffect, useRef, useState } from 'react'

import { CONFIG_DEFAULTS } from '../shared/config.ts'
import { Card } from './Card.tsx'
import { Tooltip } from './Tooltip.tsx'
import type { InputState, LocalizedSlotProps, RuntimeConfig, SnapshotSelectorHook } from './types.ts'

const EMPTY_INPUT: InputState = { draft: '', draftRev: 0, phase: 'plain' }

const noopUseInput: SnapshotSelectorHook<InputState> = (selector) => selector(EMPTY_INPUT)

const TOOLTIP_DELAY_MS = 500

/** 入口按钮。 */
export function EntryButton({ useInput, inputActions, t, config }: LocalizedSlotProps) {
  const useInputHook = useInput ?? noopUseInput
  const phase = useInputHook((state) => state.phase)
  const draft = useInputHook((state) => state.draft)
  const draftRev = useInputHook((state) => state.draftRev)
  const disabled = phase !== 'plain' || inputActions === undefined || t === undefined
  const [snapshot, setSnapshot] = useState<{ draft: string; rev: number } | null>(null)
  const [tooltipVisible, setTooltipVisible] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const latest = useRef({ draft, draftRev })
  useEffect(() => {
    latest.current = { draft, draftRev }
  }, [draft, draftRev])

  const clearTimer = () => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }

  const showSoon = () => {
    if (disabled) return
    clearTimer()
    timerRef.current = window.setTimeout(() => setTooltipVisible(true), TOOLTIP_DELAY_MS)
  }

  const hide = () => {
    clearTimer()
    setTooltipVisible(false)
  }

  useEffect(() => () => clearTimer(), [])

  useEffect(() => {
    if (!tooltipVisible) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [tooltipVisible])

  const label = disabled ? t?.('entry.disabled') ?? '输入框正在发送，暂不可用' : t?.('entry.ariaLabel') ?? '优化提示词'
  const tooltip = disabled
    ? t?.('entry.disabled') ?? '输入框正在发送，暂不可用'
    : t?.('entry.tooltip') ?? '优化提示词'

  const toggle = () => {
    if (disabled) return
    setTooltipVisible(false)
    setSnapshot((current) => {
      if (current !== null) return null
      return { draft: latest.current.draft, rev: latest.current.draftRev }
    })
  }

  const open = snapshot !== null
  const runtime: RuntimeConfig = config?.() ?? {
    maxInputChars: CONFIG_DEFAULTS.maxInputChars,
    defaultTemplateId: CONFIG_DEFAULTS.defaultTemplateId,
    stream: CONFIG_DEFAULTS.stream,
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="dsh-po-entry"
        data-dsh-po-entry=""
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={toggle}
        onMouseEnter={showSoon}
        onMouseLeave={hide}
        onFocus={showSoon}
        onBlur={hide}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path
            d="M9.6 2.2l.55 1.45L11.6 4.2l-1.45.55L9.6 6.2l-.55-1.45L7.6 4.2l1.45-.55L9.6 2.2z"
            fill="currentColor"
            stroke="none"
          />
          <path
            d="M3.2 12.8L9.4 6.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M12.4 8.4l.35.9.9.35-.9.35-.35.9-.35-.9-.9-.35.9-.35.35-.9z"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      </button>
      <Tooltip label={tooltip} anchor={buttonRef.current} visible={tooltipVisible && !open} />
      {open && inputActions !== undefined && t !== undefined ? (
        <Card
          anchor={buttonRef.current ?? document.body}
          useInput={useInputHook}
          inputActions={inputActions}
          t={t}
          initialDraft={snapshot.draft}
          initialRev={snapshot.rev}
          initialTemplateId={runtime.defaultTemplateId}
          maxInputChars={runtime.maxInputChars}
          streaming={runtime.stream}
          onClose={() => setSnapshot(null)}
        />
      ) : null}
      <span className="dsh-po-draft-source" data-dsh-po-draft-source={draft.length} hidden />
    </>
  )
}
