/**
 * 优化卡片：从草稿到流式结果。
 *
 * 卡片通过 portal 挂到 `document.body`，避免被 docked composer 的 overflow
 * 裁切；状态全部由 `shared/card.ts` 的纯 reducer 管理，本组件只负责渲染与
 * 把用户动作翻译成事件。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'

import type { OptimizeRequestBody, TemplateLoadError, TemplateSummary } from '../shared/api.ts'
import { DIRECTION_COUNTER_VISIBLE_AT, MAX_DIRECTION_CHARS } from '../shared/api.ts'
import {
  canStart,
  createCardState,
  pickDefaultTemplate,
  reduceCard,
  selectedVersion,
  type CardState,
} from '../shared/card.ts'
import { ERROR_I18N_KEY } from '../shared/errors.ts'
import { charCount } from '../shared/text.ts'
import { ApiFailure, fetchTemplates, runOptimize } from './api.ts'
import type { InputActions, InputState, SnapshotSelectorHook, Translate } from './types.ts'

/** 宿主设置页路径；缺少模型时从错误卡片跳转到这里。 */
const SETTINGS_PATH = '/settings'

/** 卡片属性。 */
export interface CardProps {
  readonly anchor: HTMLElement
  readonly useInput: SnapshotSelectorHook<InputState>
  readonly inputActions: InputActions
  readonly t: Translate
  readonly initialDraft: string
  readonly initialRev: number
  readonly initialTemplateId: string
  readonly maxInputChars: number
  readonly streaming: boolean
  readonly onClose: () => void
}

interface CardLayout {
  readonly left: number
  readonly width: number
  readonly maxHeight: number
  readonly bottom?: number
  readonly top?: number
}

/** 计算卡片相对视口的位置；上方不足 240px 时翻到输入区下方。 */
export function computeLayout(anchor: HTMLElement): CardLayout {
  const composer = anchor.closest('[data-composer-card]')
  const rect = (composer ?? anchor).getBoundingClientRect()
  const width = Math.min(480, window.innerWidth - 32)
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const spaceAbove = rect.top - 16
  const maxHeight = Math.min(560, window.innerHeight * 0.6)

  if (spaceAbove >= 240) {
    return {
      left,
      width,
      bottom: window.innerHeight - rect.top + 8,
      maxHeight: Math.min(maxHeight, spaceAbove),
    }
  }
  const top = rect.bottom + 8
  return {
    left,
    width,
    top,
    maxHeight: Math.max(120, Math.min(maxHeight, window.innerHeight - top - 8)),
  }
}

/** 模板显示名。 */
function templateName(template: TemplateSummary, language: 'zh' | 'en'): string {
  return template.name[language] ?? template.name.zh
}

/** 当前界面语言；宿主切换语言时重新挂载卡片即可刷新。 */
function uiLanguage(): 'zh' | 'en' {
  const lang =
    typeof document === 'undefined'
      ? 'zh'
      : document.documentElement.lang || navigator.language || 'zh'
  return /^zh/i.test(lang) ? 'zh' : 'en'
}

/** 优化卡片。 */
export function Card(props: CardProps) {
  const {
    anchor,
    inputActions,
    t,
    initialDraft,
    initialRev,
    initialTemplateId,
    maxInputChars,
    streaming,
    onClose,
  } = props
  const draft = props.useInput((state) => state.draft)
  const draftRev = props.useInput((state) => state.draftRev)
  const [state, setState] = useState<CardState>(() =>
    createCardState(
      { text: initialDraft, rev: initialRev },
      { templateId: initialTemplateId, mode: 'user' },
    ),
  )
  // 首帧不量 DOM：尺寸在 useLayoutEffect 里按锚点算好再绘制，避免渲染期副作用。
  const [layout, setLayout] = useState<CardLayout>({ left: 0, width: 0, maxHeight: 0 })
  const [templatesFailed, setTemplatesFailed] = useState(false)
  const [templatesErrors, setTemplatesErrors] = useState<readonly TemplateLoadError[]>([])
  const [templateDirMissing, setTemplateDirMissing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [stillGenerating, setStillGenerating] = useState(false)
  const [clock, setClock] = useState(() => Date.now())
  const [language] = useState<'zh' | 'en'>(uiLanguage)
  const cardRef = useRef<HTMLDivElement>(null)
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const abortRef = useRef<AbortController | null>(null)
  const latest = useRef({ draft, draftRev })
  latest.current = { draft, draftRev }

  const dispatch = useCallback((event: Parameters<typeof reduceCard>[1]) => {
    setState((current) => reduceCard(current, event))
  }, [])

  /** 视口或布局变化时重算位置。 */
  const relayout = useCallback(() => setLayout(computeLayout(anchor)), [anchor])

  useLayoutEffect(() => {
    relayout()
    window.addEventListener('resize', relayout)
    window.addEventListener('scroll', relayout, true)
    return () => {
      window.removeEventListener('resize', relayout)
      window.removeEventListener('scroll', relayout, true)
    }
  }, [relayout])

  /** 打开时拉模板清单。 */
  useEffect(() => {
    const controller = new AbortController()
    void fetchTemplates(controller.signal)
      .then((body) => {
        dispatch({ type: 'templates', templates: body.templates })
        setTemplatesErrors(body.errors)
        setTemplateDirMissing(!body.templateDirExists)
        setState((current) => {
          if (current.templates.some((item) => item.id === current.templateId)) return current
          const fallback = pickDefaultTemplate(body.templates, current.templateId)
          if (fallback === undefined) return current
          const template = body.templates.find((item) => item.id === fallback)
          return reduceCard(reduceCard(current, { type: 'template', templateId: fallback }), {
            type: 'mode',
            mode: template?.mode ?? current.mode,
          })
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (error instanceof ApiFailure && error.code === 'E_AUTH') {
          dispatch({ type: 'reject', code: 'E_AUTH' })
          return
        }
        setTemplatesFailed(true)
      })
    return () => controller.abort()
  }, [dispatch])

  /** 关闭：先中止在途请求。 */
  const close = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    dispatch({ type: 'close' })
    onClose()
  }, [dispatch, onClose])
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : anchor
    const card = cardRef.current
    const focusables = (): HTMLElement[] =>
      Array.from(
        card?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.offsetParent !== null)

    focusables()[0]?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const list = focusables()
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
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus()
    }
  }, [anchor])

  /** 组件卸载时中止在途请求并清掉复制计时，覆盖所有关闭路径。 */
  useEffect(
    () => () => {
      abortRef.current?.abort()
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    },
    [],
  )

  /** 运行中收起「原始提示词」，结束后重新展开；展开态由浏览器维护。 */
  useLayoutEffect(() => {
    if (detailsRef.current !== null) detailsRef.current.open = state.phase !== 'running'
  }, [state.phase])

  /** RUNNING 超过 8 秒提示「仍在生成…」。 */
  useEffect(() => {
    if (state.phase !== 'running') {
      setStillGenerating(false)
      return
    }
    const timer = window.setTimeout(() => setStillGenerating(true), 8000)
    return () => window.clearTimeout(timer)
  }, [state.phase, state.pendingRun?.startedAt])

  /** 「已替换」只显示 2 秒。 */
  useEffect(() => {
    if (state.replacedAt === undefined) return
    const timer = window.setTimeout(() => setClock(Date.now()), 2000)
    return () => window.clearTimeout(timer)
  }, [state.replacedAt])

  /** 发起一次优化。 */
  const start = useCallback(async () => {
    const text = state.snapshot.text
    if (text.trim().length === 0) {
      dispatch({ type: 'reject', code: 'E_BAD_REQUEST' })
      return
    }
    if (charCount(text) > maxInputChars) {
      dispatch({ type: 'reject', code: 'E_TOO_LONG' })
      return
    }
    const request: OptimizeRequestBody = {
      prompt: text,
      mode: state.mode,
      templateId: state.templateId,
      stream: streaming,
      ...(state.direction.trim().length > 0 ? { direction: state.direction.trim() } : {}),
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    dispatch({ type: 'start', request, at: Date.now() })
    try {
      await runOptimize(
        request,
        {
          onStart: (frame) => dispatch({ type: 'accepted', requestId: frame.requestId }),
          onDelta: (delta) => dispatch({ type: 'delta', text: delta }),
          onDone: (frame) => dispatch({ type: 'done', text: frame.text, at: Date.now() }),
          onError: (frame) => dispatch({ type: 'fail', code: frame.code }),
        },
        controller.signal,
      )
    } catch (error) {
      if (controller.signal.aborted) return
      const code = error instanceof ApiFailure ? error.code : 'E_INTERNAL'
      dispatch({ type: 'fail', code })
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }, [
    dispatch,
    maxInputChars,
    state.direction,
    state.mode,
    state.snapshot.text,
    state.templateId,
    streaming,
  ])

  /** 中止当前请求。 */
  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    dispatch({ type: 'stop' })
  }, [dispatch])

  /** 复制当前结果。 */
  const copy = useCallback(() => {
    const version = selectedVersion(state)
    if (version === undefined) return
    void navigator.clipboard?.writeText(version.text).then(
      () => {
        setCopied(true)
        if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000)
      },
      () => setCopied(false),
    )
  }, [state])

  /** 替换草稿；输入框已被改动时先确认。 */
  const replace = useCallback(() => {
    const version = selectedVersion(state)
    if (version === undefined) return
    if (
      latest.current.draftRev !== state.snapshot.rev &&
      !window.confirm(t('confirm.draftChanged'))
    )
      return
    inputActions.setDraft(version.text)
    dispatch({ type: 'replaced', at: Date.now() })
  }, [dispatch, inputActions, state, t])

  const currentTemplate = useMemo(
    () => state.templates.find((item) => item.id === state.templateId),
    [state.templateId, state.templates],
  )
  const grouped = useMemo(() => {
    // 06 §9：组内内置在前、用户在后，同组按当前界面语言的名称升序。
    const order = (items: readonly TemplateSummary[]): TemplateSummary[] =>
      [...items].sort((a, b) => {
        if (a.builtin !== b.builtin) return a.builtin ? -1 : 1
        return templateName(a, language).localeCompare(
          templateName(b, language),
          language === 'zh' ? 'zh-Hans-CN' : 'en',
        )
      })
    const user = order(state.templates.filter((item) => item.mode === 'user'))
    const system = order(state.templates.filter((item) => item.mode === 'system'))
    return [
      { label: t('template.group.user'), items: user },
      { label: t('template.group.system'), items: system },
    ].filter((group) => group.items.length > 0)
  }, [state.templates, t, language])
  const version = selectedVersion(state)
  const running = state.phase === 'running'
  const preview = running ? state.streamBuffer : (version?.text ?? '')
  const replaced = state.replacedAt !== undefined && clock - state.replacedAt < 2000
  const cardStyle: CSSProperties = {
    left: layout.left,
    width: layout.width,
    maxHeight: layout.maxHeight,
    ...(layout.bottom === undefined ? {} : { bottom: layout.bottom }),
    ...(layout.top === undefined ? {} : { top: layout.top }),
  }

  return createPortal(
    <>
      <div className="dsh-po-backdrop" data-dsh-po-backdrop="" onClick={close} />
      <div
        ref={cardRef}
        className="dsh-po-card"
        data-dsh-po-card=""
        role="dialog"
        aria-modal="true"
        aria-label={t('card.title')}
        tabIndex={-1}
        style={cardStyle}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dsh-po-card__header">
          <span className="dsh-po-card__title">{t('card.title')}</span>
          <button
            type="button"
            className="dsh-po-card__close"
            aria-label={t('card.close')}
            onClick={close}
          >
            ×
          </button>
        </div>
        <div className="dsh-po-card__body">
          <div className="dsh-po-card__section">
            <label className="dsh-po-card__label" htmlFor="dsh-po-template">
              {t('template.label')}
            </label>
            <select
              id="dsh-po-template"
              className="dsh-po-select"
              value={state.templateId}
              disabled={running || grouped.length === 0}
              onChange={(event) => {
                const next = state.templates.find((item) => item.id === event.target.value)
                if (next === undefined) return
                dispatch({ type: 'template', templateId: next.id })
                dispatch({ type: 'mode', mode: next.mode })
              }}
            >
              {grouped.map((item) => (
                <optgroup key={item.label} label={item.label}>
                  {item.items.map((template) => (
                    <option key={template.id} value={template.id}>
                      {templateName(template, language)}
                      {template.builtin ? '' : ` · ${t('template.custom')}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {currentTemplate !== undefined ? (
              <p className="dsh-po-card__hint">
                {currentTemplate.description[language] ?? currentTemplate.description.zh}
              </p>
            ) : null}
            {templatesFailed ? <p className="dsh-po-error-text">{t('error.templates')}</p> : null}
            {templateDirMissing ? (
              <p className="dsh-po-card__hint">{t('template.dirMissing')}</p>
            ) : null}
            {templatesErrors.map((error, index) => (
              <p key={`${error.file}:${String(index)}`} className="dsh-po-error-text">
                {t('template.skipped', { file: error.file, message: error.message })}
              </p>
            ))}
          </div>

          <div className="dsh-po-card__section">
            <label className="dsh-po-card__label" htmlFor="dsh-po-direction">
              {t('direction.label')}
            </label>
            <input
              id="dsh-po-direction"
              className="dsh-po-input"
              type="text"
              value={state.direction}
              maxLength={MAX_DIRECTION_CHARS}
              disabled={running}
              placeholder={t('direction.placeholder')}
              onChange={(event) => dispatch({ type: 'direction', direction: event.target.value })}
            />
            {charCount(state.direction) > DIRECTION_COUNTER_VISIBLE_AT ? (
              <span className="dsh-po-counter">
                {t('direction.counter', {
                  count: charCount(state.direction),
                  max: MAX_DIRECTION_CHARS,
                })}
              </span>
            ) : null}
          </div>

          <div className="dsh-po-card__section">
            <details ref={detailsRef} className="dsh-po-details">
              <summary className="dsh-po-card__label">{t('result.original')}</summary>
              <pre className="dsh-po-preview dsh-po-preview--original">{state.snapshot.text}</pre>
            </details>
          </div>

          {state.phase === 'empty' ? (
            <div className="dsh-po-empty">
              <p className="dsh-po-empty__title">{t('state.empty')}</p>
              <p className="dsh-po-card__hint">{t('state.emptyHint')}</p>
            </div>
          ) : null}

          {state.phase === 'ready' ? (
            <div className="dsh-po-empty">
              <p className="dsh-po-card__hint">{t('state.ready')}</p>
            </div>
          ) : null}

          {running ? (
            <div className="dsh-po-card__section">
              <div className="dsh-po-group-title">
                <span>{t('state.runningGroup')}</span>
                <span className="dsh-po-status">
                  {stillGenerating ? t('state.stillGenerating') : t('state.running')}
                </span>
              </div>
              <pre className="dsh-po-preview dsh-po-preview--result" aria-live="polite">
                {preview.length > 0 ? preview : t('state.waiting')}
              </pre>
            </div>
          ) : null}

          {state.phase === 'done' ? (
            <div className="dsh-po-card__section">
              {state.errorCode !== undefined ? (
                <div className="dsh-po-banner" role="alert">
                  {t(ERROR_I18N_KEY[state.errorCode], { max: maxInputChars })}
                </div>
              ) : null}
              <div className="dsh-po-group-title">
                <span>{t('result.groupLabel', { mode: state.mode })}</span>
                <span className="dsh-po-status">{t('state.done')}</span>
              </div>
              <div className="dsh-po-card__label">{t('result.current')}</div>
              <pre className="dsh-po-preview dsh-po-preview--result">{version?.text ?? ''}</pre>
              <div className="dsh-po-actions">
                <button type="button" className="dsh-po-btn" onClick={copy}>
                  {copied ? t('action.copied') : t('action.copy')}
                </button>
                <button type="button" className="dsh-po-btn dsh-po-btn--primary" onClick={replace}>
                  {replaced ? t('action.replaced') : t('action.replace')}
                </button>
              </div>
            </div>
          ) : null}

          {state.phase === 'error' ? (
            <div className="dsh-po-empty" role="alert">
              <p className="dsh-po-empty__title">{t('state.error')}</p>
              <p className="dsh-po-error-text">
                {t(ERROR_I18N_KEY[state.errorCode ?? 'E_INTERNAL'], { max: maxInputChars })}
              </p>
              {state.errorCode === 'E_NO_MODEL' ? (
                <a className="dsh-po-link" href={SETTINGS_PATH} target="_blank" rel="noreferrer">
                  {t('action.openSettings')}
                </a>
              ) : null}
              {state.errorCode !== undefined ? (
                <p className="dsh-po-card__hint">{t('error.code', { code: state.errorCode })}</p>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="dsh-po-card__footer">
          {state.phase === 'empty' ? null : running ? (
            <button type="button" className="dsh-po-btn" onClick={stop}>
              {t('action.stop')}
            </button>
          ) : (
            <button
              type="button"
              className="dsh-po-btn dsh-po-btn--primary"
              disabled={!canStart(state)}
              onClick={() => void start()}
            >
              {state.phase === 'error' ? t('action.retry') : t('action.start')}
            </button>
          )}
          <button type="button" className="dsh-po-btn" onClick={close}>
            {t('action.close')}
          </button>
        </div>
      </div>
    </>,
    document.body,
  )
}
