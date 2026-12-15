/**
 * 输入框左侧入口按钮。
 *
 * 只在 composer 处于 `plain` 阶段时可用；Tooltip 延迟 500ms，hover 与键盘
 * 聚焦都触发，点击后打开优化卡片。
 *
 * 宿主提供 `useInput` 时挂到真实输入状态上，否则退化为独立按钮；两条路径
 * 各自是独立组件，避免同一个组件内 hook 身份在渲染之间切换。
 */

import { useEffect, useRef, useState } from 'react'

import { CONFIG_DEFAULTS } from '../shared/config.ts'
import { Card } from './Card.tsx'
import { ErrorBoundary } from './ErrorBoundary.tsx'
import { Tooltip } from './Tooltip.tsx'
import type {
  InputActions,
  InputState,
  LocalizedSlotProps,
  RuntimeConfig,
  SnapshotSelectorHook,
  Translate,
} from './types.ts'

const EMPTY_INPUT: InputState = { draft: '', draftRev: 0, phase: 'plain' }

const noopUseInput: SnapshotSelectorHook<InputState> = (selector) => selector(EMPTY_INPUT)

const TOOLTIP_DELAY_MS = 500

/** 空草稿提示的固定元素 id：提示可见时按钮的辅助说明指向它。 */
const EMPTY_TOAST_ID = 'dsh-po-empty-toast'

interface EntryButtonViewProps {
  readonly useInput: SnapshotSelectorHook<InputState>
  readonly inputActions?: InputActions
  readonly t?: Translate
  readonly config?: () => RuntimeConfig
  readonly phase: InputState['phase']
  readonly draft: string
  readonly draftRev: number
}

/** 入口按钮：按宿主是否提供 `useInput` 选择实现。 */
export function EntryButton(props: LocalizedSlotProps) {
  const { useInput } = props
  return useInput === undefined ? (
    <StandaloneButton {...props} />
  ) : (
    <ConnectedButton {...props} useInput={useInput} />
  )
}

/** 宿主提供了输入状态：订阅 phase/draft/draftRev。 */
function ConnectedButton({
  useInput,
  ...rest
}: LocalizedSlotProps & { readonly useInput: SnapshotSelectorHook<InputState> }) {
  const phase = useInput((state) => state.phase)
  const draft = useInput((state) => state.draft)
  const draftRev = useInput((state) => state.draftRev)
  return (
    <EntryButtonView
      {...rest}
      useInput={useInput}
      phase={phase}
      draft={draft}
      draftRev={draftRev}
    />
  )
}

/** 宿主没有输入状态槽：按钮保持可用，点击后只渲染卡片外壳。 */
function StandaloneButton(props: LocalizedSlotProps) {
  return <EntryButtonView {...props} useInput={noopUseInput} phase="plain" draft="" draftRev={0} />
}

/** 按钮、Tooltip 与卡片的共享视图；hook 调用恒定。 */
function EntryButtonView({
  useInput,
  inputActions,
  t,
  config,
  phase,
  draft,
  draftRev,
}: EntryButtonViewProps) {
  const disabled = phase !== 'plain' || inputActions === undefined || t === undefined
  const [snapshot, setSnapshot] = useState<{ draft: string; rev: number } | null>(null)
  const [tooltipVisible, setTooltipVisible] = useState(false)
  // 空草稿提示：点入口若输入为空/纯空白，弹轻量 toast（约 3 秒），不打开卡片。
  const [emptyToastVisible, setEmptyToastVisible] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const toastTimerRef = useRef<number | undefined>(undefined)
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

  useEffect(
    () => () => {
      clearTimer()
      if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!tooltipVisible) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [tooltipVisible])

  const label = disabled
    ? (t?.('entry.disabled') ?? '输入框正在发送，暂不可用')
    : (t?.('entry.ariaLabel') ?? '优化提示词')
  const tooltip = disabled
    ? (t?.('entry.disabled') ?? '输入框正在发送，暂不可用')
    : (t?.('entry.tooltip') ?? '优化提示词')

  const toggle = () => {
    if (disabled) return
    setTooltipVisible(false)
    // 空草稿：不打开卡片，只弹轻量 toast（需求 §3.2、FR-32）。
    if (snapshot === null && latest.current.draft.trim().length === 0) {
      setEmptyToastVisible(true)
      if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current)
      toastTimerRef.current = window.setTimeout(() => setEmptyToastVisible(false), 3000)
      return
    }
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
    countdownSeconds: CONFIG_DEFAULTS.countdownSeconds,
    modelOverride: CONFIG_DEFAULTS.modelOverride,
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
        aria-describedby={emptyToastVisible ? EMPTY_TOAST_ID : undefined}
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
      <Tooltip
        label={tooltip}
        anchor={buttonRef.current}
        visible={tooltipVisible && !open && !emptyToastVisible}
      />
      {emptyToastVisible ? (
        <Tooltip
          id={EMPTY_TOAST_ID}
          label={t?.('state.emptyToast') ?? '请在输入内容之后重试'}
          anchor={buttonRef.current}
          visible
        />
      ) : null}
      {open && inputActions !== undefined && t !== undefined ? (
        <ErrorBoundary t={t}>
          <Card
            anchor={buttonRef.current ?? document.body}
            useInput={useInput}
            inputActions={inputActions}
            t={t}
            initialDraft={snapshot.draft}
            initialRev={snapshot.rev}
            initialTemplateId={runtime.defaultTemplateId}
            maxInputChars={runtime.maxInputChars}
            streaming={runtime.stream}
            countdownSeconds={runtime.countdownSeconds}
            modelLabel={runtime.modelOverride ?? undefined}
            onClose={() => setSnapshot(null)}
          />
        </ErrorBoundary>
      ) : null}
    </>
  )
}
