/**
 * 草稿浮层卡片：展示当前草稿、执行并展示宿主契约探针。
 *
 * 卡片通过 portal 挂到 `document.body`，避免被 docked composer 的
 * overflow 裁切；定位由 {@link computeLayout} 统一计算，滚动与 resize 时重算。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

import { draftsMatch, probeResult, summarizeProbes, type ProbeResult } from '../shared/probes.ts'
import { computeCardLayout, type CardLayout } from './card-layout.ts'
import {
  fetchServerProbes,
  readComposerValue,
  runDomProbes,
  runSseProbe,
} from './probe-runner.ts'
import type { InputActions, InputState, SnapshotSelectorHook, Translate } from './types.ts'

/** 卡片内可聚焦元素的查询选择器。 */
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/** 卡片属性。 */
export interface DraftCardProps {
  readonly anchor: HTMLElement
  readonly useInput: SnapshotSelectorHook<InputState>
  readonly inputActions: InputActions
  readonly t: Translate
  readonly draftRevBaseline: number
  readonly onClose: () => void
}

/** 计算卡片相对视口的位置；上方不足 240px 时翻到输入区下方。 */
export function computeLayout(anchor: HTMLElement): CardLayout {
  const composer = anchor.closest('[data-composer-card]')
  const rect = (composer ?? anchor).getBoundingClientRect()
  return computeCardLayout(rect, { width: window.innerWidth, height: window.innerHeight })
}

/** 状态徽标文案键。 */
function statusLabel(status: ProbeResult['status']): string {
  return `status.${status}`
}

/** 草稿浮层。 */
export function DraftCard({ anchor, useInput, inputActions, t, draftRevBaseline, onClose }: DraftCardProps) {
  const draft = useInput((state) => state.draft)
  const draftRev = useInput((state) => state.draftRev)
  const [layout, setLayout] = useState<CardLayout>(() => computeLayout(anchor))
  const [probes, setProbes] = useState<ProbeResult[]>([])
  const [running, setRunning] = useState(false)
  const [wroteProbe, setWroteProbe] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const writeProbeRef = useRef<ProbeResult | undefined>(undefined)
  const writeTimerRef = useRef<number | undefined>(undefined)
  /** 本次写入的探针文本，用于「清除探针草稿」判断；语言切换后仍指向写入值。 */
  const writtenDraftRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const latest = useRef({ draft, draftRev })
  latest.current = { draft, draftRev }

  const composerRect = useCallback(() => {
    const composer = anchor.closest('[data-composer-card]')
    return (composer ?? anchor).getBoundingClientRect()
  }, [anchor])

  const runProbes = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setRunning(true)

    const dom = runDomProbes({
      card: cardRef.current,
      anchor,
      draft: latest.current.draft,
      draftRev: latest.current.draftRev,
      draftRevBaseline,
      composerRect: composerRect(),
    })
    const [server, sse] = await Promise.all([
      fetchServerProbes(controller.signal),
      runSseProbe(controller.signal),
    ])
    if (controller.signal.aborted) return
    const extra = writeProbeRef.current === undefined ? [] : [writeProbeRef.current]
    setProbes([...dom, ...server, ...extra, sse])
    setRunning(false)
  }, [anchor, composerRect, draftRevBaseline])

  useLayoutEffect(() => {
    const update = () => setLayout(computeLayout(anchor))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [anchor])

  // 先把焦点移进卡片，再对背景加 inert/aria-hidden：Chrome 会拒绝给
  // 「仍包含焦点」的祖先节点设置 aria-hidden。
  useEffect(() => {
    mountedRef.current = true
    closeRef.current?.focus()
    return () => {
      mountedRef.current = false
      if (writeTimerRef.current !== undefined) {
        window.clearTimeout(writeTimerRef.current)
        writeTimerRef.current = undefined
      }
      abortRef.current?.abort()
    }
  }, [])

  // 浮层是 aria-modal 对话框：把 body 下除本层以外的节点全部移出辅助技术树，
  // 卸载时逐项恢复。`inert` 同时挡住键盘与指针，避免焦点逃回宿主 UI。
  // cleanup 在本 effect 内先解除 inert，再把焦点还给锚点。
  useEffect(() => {
    const layer = layerRef.current
    if (layer === null) return
    const siblings = Array.from(document.body.children).filter((node) => node !== layer)
    const previous = siblings.map((node) => ({
      node,
      ariaHidden: node.getAttribute('aria-hidden'),
      inert: node instanceof HTMLElement ? node.inert : false,
    }))
    for (const entry of previous) {
      entry.node.setAttribute('aria-hidden', 'true')
      if (entry.node instanceof HTMLElement) entry.node.inert = true
    }
    return () => {
      for (const entry of previous) {
        if (entry.ariaHidden === null) entry.node.removeAttribute('aria-hidden')
        else entry.node.setAttribute('aria-hidden', entry.ariaHidden)
        if (entry.node instanceof HTMLElement) entry.node.inert = entry.inert
      }
      anchor.focus()
    }
  }, [anchor])

  /**
   * Esc 与 Tab 焦点循环的唯一处理入口。
   *
   * 处理挂在卡片自身的 React `onKeyDown` 上，不再额外挂 document 监听：
   * 宿主若在捕获阶段处理 Esc，冒泡阶段的 document 监听会再触发一次关闭。
   */
  const onCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Tab' || cardRef.current === null) return
    const nodes = Array.from(cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (node) => !node.hasAttribute('disabled'),
    )
    if (nodes.length === 0) return
    const first = nodes[0]!
    const last = nodes[nodes.length - 1]!
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  useEffect(() => {
    void runProbes()
  }, [runProbes])

  const writeDraft = () => {
    if (latest.current.draft !== '') return
    const text = t('card.probeDraft')
    const before = latest.current.draftRev
    inputActions.setDraft(text)
    writtenDraftRef.current = text
    if (writeTimerRef.current !== undefined) window.clearTimeout(writeTimerRef.current)
    writeTimerRef.current = window.setTimeout(() => {
      writeTimerRef.current = undefined
      if (!mountedRef.current) return
      const after = latest.current
      const ok = after.draft === text && after.draftRev > before
      writeProbeRef.current = probeResult(
        'inputActions.setDraft',
        ok ? 'pass' : 'fail',
        `setDraft 后 draftRev ${before} → ${after.draftRev}，草稿长度 ${after.draft.length}`,
      )
      setWroteProbe(true)
      void runProbes()
    }, 80)
  }

  const undoDraft = () => {
    if (latest.current.draft === writtenDraftRef.current) inputActions.setDraft('')
    writtenDraftRef.current = null
    setWroteProbe(false)
    writeProbeRef.current = undefined
  }

  const match = draftsMatch({
    draft,
    composerValue: readComposerValue(anchor),
  })
  const summary = summarizeProbes(probes)
  const panelStyle: CSSProperties =
    layout.bottom === undefined
      ? { left: layout.left, top: layout.top, width: layout.width, maxHeight: layout.maxHeight }
      : { left: layout.left, bottom: layout.bottom, width: layout.width, maxHeight: layout.maxHeight }

  return createPortal(
    <div ref={layerRef} data-dsh-po-layer="">
      <div className="dsh-po-backdrop" data-dsh-po-backdrop="" onClick={onClose} />
      <div
        ref={cardRef}
        className="dsh-po-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dsh-po-card-title"
        data-dsh-po-card=""
        style={panelStyle}
        onKeyDown={onCardKeyDown}
      >
        <header className="dsh-po-card__header">
          <h2 className="dsh-po-card__title" id="dsh-po-card-title">
            {t('card.title')}
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="dsh-po-card__close"
            aria-label={t('card.close')}
            title={t('card.close')}
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M3.5 3.5l9 9M12.5 3.5l-9 9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        <div className="dsh-po-card__body">
          <section className="dsh-po-card__section" aria-label={t('card.draftLabel')}>
            <div className="dsh-po-card__section-head">
              <span className="dsh-po-card__label">{t('card.draftLabel')}</span>
              <span className="dsh-po-card__meta">
                {t('card.rev')} {draftRev}
                {match ? '' : ` · ${t('card.draftMismatch')}`}
              </span>
            </div>
            {draft === '' ? (
              <div className="dsh-po-empty" data-dsh-po-empty="">
                <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                  <rect
                    x="6.5"
                    y="6.5"
                    width="19"
                    height="19"
                    rx="4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M11 13h10M11 17h7M11 21h4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <p className="dsh-po-empty__title">{t('card.empty')}</p>
                <p className="dsh-po-empty__hint">{t('card.emptyHint')}</p>
              </div>
            ) : (
              <pre className="dsh-po-draft" data-dsh-po-draft="" data-draft-length={draft.length}>
                {draft}
              </pre>
            )}
          </section>

          <section className="dsh-po-card__section" aria-label={t('card.probesTitle')}>
            <div className="dsh-po-card__section-head">
              <span className="dsh-po-card__label">{t('card.probesTitle')}</span>
              <span className="dsh-po-card__meta">
                {running ? t('card.running') : `${summary.pass}/${probes.length}`}
              </span>
            </div>
            <p className="dsh-po-card__hint">{t('card.probesHint')}</p>
            {probes.length === 0 ? (
              <p className="dsh-po-card__hint">{t('card.noProbe')}</p>
            ) : (
              <ul className="dsh-po-probes">
                {probes.map((probe) => (
                  <li className="dsh-po-probe" key={probe.id} data-status={probe.status}>
                    <span className={`dsh-po-probe__badge is-${probe.status}`}>
                      {t(statusLabel(probe.status))}
                    </span>
                    <span className="dsh-po-probe__title">{t(`card.probe.${probe.id}`)}</span>
                    <span className="dsh-po-probe__evidence">{probe.evidence}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <footer className="dsh-po-card__footer">
          <div className="dsh-po-card__footer-left">
            <button
              type="button"
              className="dsh-po-btn"
              onClick={() => void runProbes()}
              disabled={running}
            >
              {t('card.rerun')}
            </button>
            {wroteProbe ? (
              <button type="button" className="dsh-po-btn" onClick={undoDraft}>
                {t('card.clearProbe')}
              </button>
            ) : (
              <button
                type="button"
                className="dsh-po-btn"
                onClick={writeDraft}
                disabled={draft !== ''}
                title={draft === '' ? undefined : t('card.writeProbeHint')}
              >
                {t('card.writeProbe')}
              </button>
            )}
          </div>
          <button type="button" className="dsh-po-btn dsh-po-btn--primary" onClick={onClose}>
            {t('card.footerClose')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
