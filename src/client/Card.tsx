/**
 * 优化卡片：从草稿到流式结果。
 *
 * 卡片通过 portal 挂到 `document.body`，避免被 docked composer 的 overflow
 * 裁切；状态全部由 `shared/card.ts` 的纯 reducer 管理，本组件只负责渲染与
 * 把用户动作翻译成事件。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import type { OptimizeRequestBody, TemplateLoadError, TemplateSummary } from '../shared/api.ts'
import { DIRECTION_COUNTER_VISIBLE_AT, MAX_DIRECTION_CHARS } from '../shared/api.ts'
import {
  activeGroup,
  activeGroupNumber,
  canStart,
  countdownRemainingSeconds,
  createCardState,
  draftChanged,
  pendingGroupNumber,
  pickDefaultTemplate,
  reduceCard,
  selectedVersion,
  type CardState,
  type DraftBaseline,
  type ResultVersion,
} from '../shared/card.ts'
import { ERROR_I18N_KEY } from '../shared/errors.ts'
import { charCount } from '../shared/text.ts'
import { ApiFailure, fetchTemplates, runOptimize } from './api.ts'
import { computeLayout, type CardLayout } from './card-layout.ts'
import { ResultActions, type ResultAction } from './ResultActions.tsx'
import { groupTemplates, templateName, uiLanguage } from './template-groups.ts'
import type { InputActions, InputState, SnapshotSelectorHook, Translate } from './types.ts'

/** 宿主设置页路径；缺少模型时从错误卡片跳转到这里。 */
const SETTINGS_PATH = '/settings'

/** 替换未写回时的提示文案键。 */
const REPLACE_NOTICE_KEY = {
  changed: 'replace.notWritten',
  failed: 'replace.failed',
} as const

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
  /** 首次打开卡片时的倒计时秒数；0 表示立即开始。 */
  readonly countdownSeconds: number
  /** 底部左侧展示的模型名（provider/model）；缺省显示「默认模型」。 */
  readonly modelLabel?: string
  readonly onClose: () => void
}

/** 唯一迭代模板的内置 id；自定义 `iterate` 模板本期不参与选择（需求 §2.2、§5.2）。 */
const ITERATE_TEMPLATE_ID = 'iterate-general'

/** 迭代模板：只认内置 `iterate-general`，用户目录里的 `iterate` 模板本期不提供。 */
function resolveIterateTemplate(
  templates: readonly TemplateSummary[],
): TemplateSummary | undefined {
  return templates.find((item) => item.id === ITERATE_TEMPLATE_ID && item.builtin)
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
    countdownSeconds,
    modelLabel,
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
  // 模板清单是否已有结果（成功或失败）。自动开始要等它，否则会拿着配置里的
  // 初始 id 与硬编码的 user 模式抢先发请求（03-data-model §2 的回退也就失效）。
  const [templatesSettled, setTemplatesSettled] = useState(false)
  const [templatesErrors, setTemplatesErrors] = useState<readonly TemplateLoadError[]>([])
  const [copied, setCopied] = useState(false)
  // 替换未能写回时给出的原因：草稿已变化（用户取消确认）或写入本身失败。
  const [replaceNotice, setReplaceNotice] = useState<'changed' | 'failed' | null>(null)
  /** 历史组替换的已替换回显：只回显刚被点的那一组，避免误读成「当前结果已替换」。 */
  const [historyReplaced, setHistoryReplaced] = useState<string | null>(null)
  /** 历史组复制的已复制回显：同一时刻只回显被点的那一组（计划 R2）。 */
  const [historyCopied, setHistoryCopied] = useState<string | null>(null)
  const [stillGenerating, setStillGenerating] = useState(false)
  // 继续优化模态框：只存在于组件本地状态，确认时才生成 PendingRun（规格 03 §2）。
  const [iterateOpen, setIterateOpen] = useState(false)
  const [iterateDirection, setIterateDirection] = useState('')
  // 历史区每组的本地选中版本（仅界面态，不改主状态）。
  const [historySelection, setHistorySelection] = useState<Record<string, string>>({})
  const [clock, setClock] = useState(() => Date.now())
  const [language] = useState<'zh' | 'en'>(uiLanguage)
  const [resultView, setResultView] = useState<'original' | 'result'>('result')
  // 优化工作区折叠态（本地 UI 状态）：默认展开；相位切换不重置，重开卡片回到默认。
  const [optExpanded, setOptExpanded] = useState(true)
  // 原始提示词 / 历史优化两区的折叠态（本地 UI 状态）：默认折叠；换相位与再次优化都不
  // 重置，重开卡片回到默认；运行期由 regionsLocked 锁定，仅优化区在进入运行期时强制展开。
  const [originalExpanded, setOriginalExpanded] = useState(false)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  // 内容高度（含头部/底部与主体内边距）：运行期据此给卡片显式高度，让增高与回落
  // 都走一段短过渡（06 §8）；测量失败或环境无布局（jsdom）时保持 null，退回 max-height。
  const [contentHeight, setContentHeight] = useState<number | null>(null)
  // 首次量到高度后下一帧才开启过渡：挂载瞬间不该有动画，只有运行期变化才平滑。
  const [heightAnimated, setHeightAnimated] = useState(false)
  const heightAnimatedRef = useRef(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLPreElement>(null)
  const iteratePanelRef = useRef<HTMLDivElement>(null)
  const iterateDirectionRef = useRef<HTMLTextAreaElement>(null)
  const iterateOpenRef = useRef(false)
  // 模态关闭后焦点归还到「继续优化」触发按钮（规格 06 §14 / 无障碍）。
  const continueButtonRef = useRef<HTMLButtonElement>(null)
  const iterateWasOpenRef = useRef(false)
  // 与 latest/phaseRef/closeRef 一致：用 ref 缓存最新值供事件回调读取，仓库
  // .oxlintrc.json 已把 react/refs 设为 off 并注明此写法有意为之。
  iterateOpenRef.current = iterateOpen
  const copyTimerRef = useRef<number | undefined>(undefined)
  const historyTimerRef = useRef<number | undefined>(undefined)
  const historyCopyTimerRef = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (historyTimerRef.current !== undefined) window.clearTimeout(historyTimerRef.current)
      if (historyCopyTimerRef.current !== undefined)
        window.clearTimeout(historyCopyTimerRef.current)
    },
    [],
  )
  const abortRef = useRef<AbortController | null>(null)
  const latest = useRef({ draft, draftRev })
  latest.current = { draft, draftRev }
  // 替换的比对基准。初始是打开卡片时的快照；替换成功后改写成结果文本，避免
  // 写回自身引起的 draftRev 递增被当成「用户改过草稿」再弹一次确认。
  const baselineRef = useRef<DraftBaseline>({ text: initialDraft, rev: initialRev })
  // start / 相位 / 布防的 ref 副本：供 effect、计时器与事件回调读取最新值。
  const startRef = useRef<() => void>(() => {})
  const phaseRef = useRef<CardState['phase']>(state.phase)
  phaseRef.current = state.phase
  const armedRef = useRef(false)
  // 倒计时渲染用的「当前时间」，由计时器每秒推进，触发剩余整秒重算。
  const [now, setNow] = useState(() => Date.now())

  const dispatch = useCallback((event: Parameters<typeof reduceCard>[1]) => {
    setState((current) => reduceCard(current, event))
  }, [])

  /** 视口或布局变化时重算位置。 */
  const relayout = useCallback(() => setLayout(computeLayout(anchor)), [anchor])

  /**
   * 量一次「头部 + 主体内容 + 底部」的自然高度，作为卡片显式高度的依据。
   *
   * 量的是主体内部内容容器的 `scrollHeight`：主体自己带 `overflow: auto`，
   * 一旦卡片被 `maxHeight` 夹住，`offsetHeight` 只会返回夹后的值，量不出真实高度。
   * 观测对象同样是内容容器而不是卡片根节点，否则会形成
   * 「改高度 → 触发观测 → 再改高度」的回环。量不到（无布局环境、高度为 0）时
   * 置 null，退回 `max-height` 的老行为。
   */
  const measureHeight = useCallback(() => {
    const header = headerRef.current
    const body = bodyRef.current
    const footer = footerRef.current
    if (header === null || body === null || footer === null) return
    const total = header.offsetHeight + body.scrollHeight + footer.offsetHeight
    setContentHeight(total > 0 ? total : null)
    // 首帧量到的是挂载高度，不该有动画；此后的变化才开启过渡。
    if (total > 0 && !heightAnimatedRef.current) {
      heightAnimatedRef.current = true
      setHeightAnimated(true)
    }
  }, [])

  useLayoutEffect(() => {
    relayout()
    window.addEventListener('resize', relayout)
    window.addEventListener('scroll', relayout, true)
    // 输入区会随内容增高，只在 resize/scroll 时重算会漏掉它（06-ui §12）。
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(relayout)
    observer?.observe(anchor)
    return () => {
      window.removeEventListener('resize', relayout)
      window.removeEventListener('scroll', relayout, true)
      observer?.disconnect()
    }
  }, [anchor, relayout])

  /**
   * 内容高度变化后重算卡片显式高度（06 §8：高度过渡只跟随内容变化）。
   *
   * 主体自己带 `overflow: auto`，被 `maxHeight` 夹住时它的边框盒尺寸恒定，
   * 观测主体只会漏掉内容继续增长的场景；所以观测主体的每个直接子节点，
   * 并在阶段切换时重建观测（子节点集合随阶段变化）。
   */
  useLayoutEffect(() => {
    measureHeight()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measureHeight)
    const body = bodyRef.current
    if (body !== null) {
      for (const child of Array.from(body.children)) observer.observe(child)
    }
    for (const node of [headerRef.current, footerRef.current]) {
      if (node !== null) observer.observe(node)
    }
    return () => observer.disconnect()
  }, [measureHeight, state.phase])

  // 流式结果增长时始终停在底部（06-ui §4）。
  useEffect(() => {
    if (state.phase !== 'running' && state.phase !== 'stopping') return
    const node = resultRef.current
    if (node === null) return
    node.scrollTop = node.scrollHeight
  }, [state.phase, state.streamBuffer])

  /** 打开时拉模板清单。 */
  useEffect(() => {
    const controller = new AbortController()
    void fetchTemplates(controller.signal)
      .then((body) => {
        dispatch({ type: 'templates', templates: body.templates })
        setTemplatesErrors(body.errors)
        setState((current) => {
          // 命中清单时也要校正模式：配置可能指向 system 模板，而初态固定 user。
          const selected = body.templates.find((item) => item.id === current.templateId)
          if (selected !== undefined && selected.mode !== 'iterate') {
            return selected.mode === current.mode
              ? current
              : reduceCard(current, { type: 'mode', mode: selected.mode })
          }
          // 缺失或指向 iterate：按 03-data-model §2 回退到可用的初始模板。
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
      .finally(() => {
        if (!controller.signal.aborted) setTemplatesSettled(true)
      })
    return () => controller.abort()
  }, [dispatch])

  /**
   * 关闭等同「停止」再关闭（FR-02）：先中断在途请求，再由 `close` 丢弃本次会话的
   * 全部结果；倒计时由 `close` 清掉截止时间、计时器随相位清理。草稿由宿主保留，
   * 这里从不写回。
   */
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
        // 模态框打开时先关模态框，不关闭卡片、不丢弃优化组（规格 06 §14）。
        if (iterateOpenRef.current) {
          setIterateOpen(false)
          return
        }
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

  /** 打开继续优化模态框时聚焦方向输入；关闭时把焦点归还触发按钮（规格 06 §14）。 */
  useEffect(() => {
    if (iterateOpen) {
      iterateDirectionRef.current?.focus()
    } else if (iterateWasOpenRef.current) {
      continueButtonRef.current?.focus()
    }
    iterateWasOpenRef.current = iterateOpen
  }, [iterateOpen])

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

  /** 发送一次请求并把流式回包翻译成 reducer 事件；abort 走 STOPPING → stopped。 */
  const runRequest = useCallback(
    async (request: OptimizeRequestBody, runEvent: Parameters<typeof reduceCard>[1]) => {
      const controller = new AbortController()
      abortRef.current = controller
      dispatch(runEvent)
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
        if (controller.signal.aborted) {
          // 用户停止触发的 abort：交由 STOPPING → stopped 落定，不当作失败。
          dispatch({ type: 'stopped' })
          return
        }
        const code = error instanceof ApiFailure ? error.code : 'E_INTERNAL'
        dispatch({ type: 'fail', code })
      } finally {
        if (abortRef.current === controller) abortRef.current = null
      }
    },
    [dispatch],
  )

  /** 新建优化组发起一次优化（READY / ERROR / DONE 均可）。 */
  const start = useCallback(async () => {
    // 单请求互斥：已在运行/停止过渡或在途请求时忽略重复触发。
    if (phaseRef.current === 'running' || phaseRef.current === 'stopping') return
    if (abortRef.current !== null) return
    // 模板清单未就绪时 state.mode 还是打开时的初值，发出去可能与该模板的 mode 不符。
    if (!state.templates.some((item) => item.id === state.templateId)) return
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
    }
    await runRequest(request, { type: 'start', request, at: Date.now() })
  }, [dispatch, maxInputChars, runRequest, state, streaming])

  /** 继续优化：在模态框确认后，以选中版本为基准向当前组追加版本。 */
  const continueOptimize = useCallback(async () => {
    if (phaseRef.current !== 'done') return
    if (abortRef.current !== null) return
    const base = selectedVersion(state)
    if (base === undefined) return
    const direction = iterateDirection.trim()
    if (direction.length === 0 || charCount(direction) > MAX_DIRECTION_CHARS) return
    const resolvedTemplate = resolveIterateTemplate(state.templates)
    if (resolvedTemplate === undefined) return
    const request: OptimizeRequestBody = {
      prompt: base.text,
      mode: 'iterate',
      templateId: resolvedTemplate.id,
      direction,
      stream: streaming,
    }
    setIterateOpen(false)
    await runRequest(request, { type: 'iterate', request, at: Date.now() })
  }, [iterateDirection, runRequest, state, streaming])

  /** 中止当前请求或取消倒计时。 */
  const stop = useCallback(() => {
    if (phaseRef.current === 'countdown') {
      // 取消倒计时：直接回 READY，不会自动开始。
      dispatch({ type: 'stop' })
      return
    }
    if (phaseRef.current !== 'running') return
    // 先进入 STOPPING，abort 落定后由 start 的 catch 发 stopped 收尾。
    dispatch({ type: 'stop' })
    abortRef.current?.abort()
    abortRef.current = null
  }, [dispatch])

  startRef.current = () => {
    void start()
  }

  /**
   * 首次打开时的布防：非空草稿按 countdownSeconds 进入倒计时或立即开始。
   * `armedRef` 保证只触发一次；`DONE` 后点【开始优化】不再经过这里。
   */
  useEffect(() => {
    if (!templatesSettled) return
    if (armedRef.current || state.phase !== 'ready') return
    armedRef.current = true
    if (countdownSeconds > 0) {
      dispatch({ type: 'armCountdown', endsAt: Date.now() + countdownSeconds * 1000 })
    } else {
      void startRef.current()
    }
  }, [countdownSeconds, dispatch, state.phase, templatesSettled])

  /** 倒计时时钟：以截止时间戳重算剩余整秒，归零即发起请求。 */
  useEffect(() => {
    if (state.phase !== 'countdown' || state.countdownEndsAt === undefined) return
    const deadline = state.countdownEndsAt
    let timer: number | undefined
    const tick = () => {
      const left = deadline - Date.now()
      setNow(Date.now())
      if (left <= 0) {
        void startRef.current()
        return
      }
      // 贴着整秒边界刷新（上限 250ms），显示误差远小于 200ms。
      timer = window.setTimeout(tick, Math.min(250, Math.max(50, left % 1000 || 250)))
    }
    tick()
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [state.countdownEndsAt, state.phase])

  /** 后台节流保护：回到前台时若倒计时已过期，不补发请求，转回 READY。 */
  useEffect(() => {
    if (state.phase !== 'countdown' || state.countdownEndsAt === undefined) return
    const deadline = state.countdownEndsAt
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() >= deadline) {
        dispatch({ type: 'stop' })
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [dispatch, state.countdownEndsAt, state.phase])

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

  /**
   * 结果区键盘：焦点在结果区且没有选中文本时，Ctrl/Cmd+C 复制当前选中版本
   * （06 §6）。有选区时不拦截，让浏览器复制用户实际选中的片段。
   */
  const onResultKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'c') return
      // 结果区是可编辑 textarea，选区走 selectionStart/End；有选区时不拦截，交给浏览器复制。
      const field = event.currentTarget
      if (field.selectionStart !== field.selectionEnd) return
      event.preventDefault()
      copy()
    },
    [copy],
  )

  /** 宿主是否提供写回能力；缺失时只保留复制与手动粘贴提示（FR-38 降级路径）。 */
  const canSetDraft = typeof inputActions.setDraft === 'function'

  /**
   * 把一段结果文本整体替换回输入框；成功返回 true。
   *
   * 本次结果的【替换】与历史组的【替换】共用：单次 `setDraft` 调用写入整段纯
   * 文本（NFR-12 原子性），不会有「先清空再写入」的中间态；写入抛错时状态机不动，
   * 输入框保持原样。草稿相对打开时已变化时先确认一次（FR-39），取消则不写回并
   * 说明原因。
   */
  const writeBack = useCallback(
    (text: string): boolean => {
      const changed = draftChanged(baselineRef.current, {
        text: latest.current.draft,
        rev: latest.current.draftRev,
      })
      if (changed && !window.confirm(t('confirm.draftChanged'))) {
        setReplaceNotice('changed')
        return false
      }
      try {
        inputActions.setDraft?.(text)
      } catch {
        setReplaceNotice('failed')
        return false
      }
      // 写回后草稿就是这版结果；基准改成文本比对，重复点击不会误判为「用户改过」。
      baselineRef.current = { text, rev: null }
      return true
    },
    [inputActions, t],
  )

  /** 把当前选中版本整体替换回输入框（FR-38/FR-39）。 */
  const replace = useCallback(() => {
    const version = selectedVersion(state)
    if (version === undefined || !canSetDraft) return
    setReplaceNotice(null)
    if (!writeBack(version.text)) return
    dispatch({ type: 'replaced', at: Date.now() })
  }, [canSetDraft, dispatch, state, writeBack])

  const grouped = useMemo(() => {
    // 分组与排序口径与设置页下拉共用一份实现（06 §9/§11）。
    return groupTemplates(state.templates, language).map((group) => ({
      label: t(group.labelKey),
      items: group.items,
    }))
  }, [state.templates, t, language])
  const version = selectedVersion(state)
  // 当前组：标题与参数都取自组快照，不读输入框里可能已被改动的模板与方向。
  const group = activeGroup(state)
  const groupNumber = activeGroupNumber(state)
  const historyGroups = state.groups
    .filter((item) => item.id !== state.activeGroupId)
    .sort((a, b) => b.createdAt - a.createdAt)
  const hasHistory = historyGroups.length > 0
  // 倒计时上下文行用：当前选中的模板名（尚未建组，取 state.templateId）。
  const pendingTemplate = state.templates.find((item) => item.id === state.templateId)
  const pendingTemplateName =
    pendingTemplate === undefined ? state.templateId : templateName(pendingTemplate, language)
  const versionBaseNumber = (baseVersionId: string | null): number | undefined =>
    group?.versions.find((item) => item.id === baseVersionId)?.version
  // 迭代模板本期唯一：内置「通用迭代模板」。单项下拉只读展示，不提供自定义来源。
  const resolvedIterateTemplate = resolveIterateTemplate(state.templates)
  // 受控 select 的 value 与唯一 option 用同一表达式，避免二者不一致时显示空选。
  const iterateTemplateValue = resolvedIterateTemplate?.id ?? ITERATE_TEMPLATE_ID
  const iterateDirectionTrimmed = iterateDirection.trim()
  const canConfirmIterate =
    iterateDirectionTrimmed.length > 0 &&
    charCount(iterateDirectionTrimmed) <= MAX_DIRECTION_CHARS &&
    resolvedIterateTemplate !== undefined
  const running = state.phase === 'running'
  // RUNNING 时：新建组尚未落盘，用 pendingGroupNumber；iterate 追加版本不建组，用当前组号。
  const runningGroupNumber =
    state.pendingRun?.kind === 'iterate' ? activeGroupNumber(state) : pendingGroupNumber(state)
  // 生成中（含 STOPPING 过渡）：沿用同一结果视图，避免停止瞬间内容闪空。
  const generating = state.phase === 'running' || state.phase === 'stopping'
  // 运行期（RUNNING/STOPPING）三区一律锁定折叠；COUNTDOWN 不属于运行期，不锁（06 §3/§4）。
  const regionsLocked = state.phase === 'running' || state.phase === 'stopping'
  // 进入运行期时强制展开优化工作区；离开运行期后保留展开态，不重置三区开合。
  useEffect(() => {
    if (regionsLocked) setOptExpanded(true)
  }, [regionsLocked])
  // 折叠状态完全由受控 React state 驱动：摘要点击 preventDefault 阻止原生开合，
  // 再由 state 重渲染决定 open；锁定态不改 state，并在微任务里把 DOM open 复位，避免宿主差异。
  const regionToggleProps = (
    locked: boolean,
    isOpen: boolean,
    setOpen: (next: boolean) => void,
  ): { 'aria-disabled'?: true; onClick: (event: ReactMouseEvent<HTMLElement>) => void } => ({
    ...(locked ? { 'aria-disabled': true as const } : {}),
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault()
      if (locked) {
        const details = event.currentTarget.parentElement
        if (details !== null && details.tagName === 'DETAILS') {
          const target = details as HTMLDetailsElement
          queueMicrotask(() => {
            target.open = isOpen
          })
        }
        return
      }
      setOpen(!isOpen)
    },
  })
  const countdownRemaining =
    state.phase === 'countdown' && state.countdownEndsAt !== undefined
      ? countdownRemainingSeconds(state.countdownEndsAt, now)
      : 0
  const preview = generating ? state.streamBuffer : (version?.text ?? '')
  const replaced = state.replacedAt !== undefined && clock - state.replacedAt < 2000
  const historyReplaceLabel = (groupId: string): string =>
    historyReplaced === groupId ? t('action.replaced') : t('action.replace')
  const historyCopyLabel = (groupId: string): string =>
    historyCopied === groupId ? t('action.copied') : t('action.copy')

  /**
   * 版本 chip 统一渲染（t31）：始终显示、按 version 降序 vn…v1；
   * 优化工作区 / 运行期 / 历史组 / 运行期旧当前组共用，避免多处重复 map。
   */
  const renderVersionChips = (options: {
    readonly versions: readonly ResultVersion[]
    readonly selectedId: string
    readonly disabled?: boolean
    readonly inline?: boolean
    readonly onSelect?: (versionId: string) => void
  }): ReactNode => {
    const { versions, selectedId, disabled = false, inline = false, onSelect } = options
    const sorted = [...versions].sort((left, right) => right.version - left.version)
    return (
      <div
        className={inline ? 'dsh-po-versions dsh-po-versions--inline' : 'dsh-po-versions'}
        role="group"
        aria-label={t('version.groupLabel')}
        aria-disabled={disabled ? 'true' : undefined}
        data-dsh-po-versions=""
      >
        {sorted.map((item) => {
          const active = item.id === selectedId
          const base = versionBaseNumber(item.baseVersionId)
          const tooltip =
            item.kind === 'initial' || base === undefined
              ? t('version.tooltip.initial')
              : t('version.tooltip.iterate', { n: base })
          return (
            <button
              key={item.id}
              type="button"
              className={active ? 'dsh-po-version dsh-po-version--active' : 'dsh-po-version'}
              aria-pressed={active}
              aria-label={tooltip}
              title={tooltip}
              disabled={disabled}
              onClick={() => {
                if (disabled) return
                if (onSelect !== undefined) onSelect(item.id)
                else dispatch({ type: 'version', versionId: item.id })
              }}
            >
              {t('version.label', { n: item.version })}
            </button>
          )
        })}
      </div>
    )
  }
  /**
   * 原始文本块。只读、提供折叠控件且默认折叠；展开后保留原始空白与换行、
   * 不截断，超长内容由预览区的最大高度 + 内部滚动承载（规格 06 §4、FR-18）。
   * 未完成态与 DONE 态各复用一次；展开态由原生 `<details>` 维护，同一子树内
   * 重渲染不重置。
   */
  const originalBlock = (
    <details
      className="dsh-po-original"
      data-dsh-po-original=""
      open={originalExpanded}
      onToggle={(event) => {
        if (regionsLocked) event.currentTarget.open = originalExpanded
      }}
    >
      <summary
        className="dsh-po-card__label"
        {...regionToggleProps(regionsLocked, originalExpanded, setOriginalExpanded)}
      >
        {t('result.original')}　{charCount(state.snapshot.text)}
      </summary>
      <pre className="dsh-po-preview dsh-po-preview--original" data-dsh-po-original-text="">
        {state.snapshot.text}
      </pre>
    </details>
  )
  /**
   * 运行期唯一状态文案（06 §3/§4）：停止中 → 8 秒未出首字 → 尚无内容 → 已有内容，
   * 按优先级互斥取一，只出现在结果区的状态位里。
   */
  const statusText = (): string => {
    if (state.phase === 'stopping') return t('state.stopping')
    if (stillGenerating) return t('state.stillGenerating')
    if (state.streamBuffer.length === 0) return t('state.waiting')
    return t('state.running')
  }

  /** 底部主操作区。用分支代替嵌套三元，相位一多才读得顺。 */
  const footerActions = (): ReactNode => {
    if (state.phase === 'countdown') {
      return (
        <button type="button" className="dsh-po-btn" onClick={stop}>
          {t('action.stop')}
        </button>
      )
    }
    if (state.phase === 'stopping') {
      return (
        <button type="button" className="dsh-po-btn" disabled>
          {t('state.stopping')}
        </button>
      )
    }
    if (running) {
      return (
        <button type="button" className="dsh-po-btn" onClick={stop}>
          {t('action.stop')}
        </button>
      )
    }
    if (state.phase === 'done') {
      // 复制/替换/继续优化已移入结果区右下角（FR-19、06 §4）；底部只留主按钮「优化」，
      // 对齐原型 v3 的 primary lg，点击仍走 start（新建组），行为不变。
      return (
        <button
          type="button"
          className="dsh-po-btn dsh-po-btn--primary dsh-po-btn--lg"
          onClick={() => void start()}
        >
          {t('action.optimize')}
        </button>
      )
    }
    return (
      <button
        type="button"
        className="dsh-po-btn dsh-po-btn--primary"
        disabled={!canStart(state)}
        onClick={() => void start()}
      >
        {t('action.start')}
      </button>
    )
  }

  /**
   * 本次结果右下角三动作：复制 → 替换（宿主支持写回时）→ 继续优化，固定顺序，
   * 全部作用于当前显示版本（FR-19、FR-40、06 §4）。
   */
  const resultActions = (): ResultAction[] => {
    const actions: ResultAction[] = [
      {
        kind: 'copy',
        label: copied ? t('action.copied') : t('action.copy'),
        onClick: copy,
        // 宿主没有写回能力时替换缺席，复制接任唯一主按钮。
        variant: canSetDraft ? 'secondary' : 'primary',
      },
    ]
    if (canSetDraft) {
      actions.push({
        kind: 'replace',
        label: replaced ? t('action.replaced') : t('action.replace'),
        onClick: replace,
        variant: 'primary',
      })
    }
    actions.push({
      kind: 'continueOptimize',
      label: t('action.continueOptimize'),
      onClick: () => {
        setIterateDirection('')
        setIterateOpen(true)
      },
      buttonRef: continueButtonRef,
      variant: 'secondary',
    })
    return actions
  }

  /** DONE 顶部横幅：失败优先，其次「已停止」提示。 */
  const resultBanner = (): ReactNode => {
    if (state.errorCode !== undefined) {
      return (
        <div className="dsh-po-banner" role="alert" data-dsh-po-banner="error">
          {t('error.banner')}
        </div>
      )
    }
    if (state.stopped === true) {
      return (
        <div className="dsh-po-banner" role="status" data-dsh-po-banner="stopped">
          {t('state.stopped')}
        </div>
      )
    }
    return null
  }

  // 矮视口走居中弹层：宽 min(520,100vw-32)、高 min(680,80vh)、四周留白（06 §12）。
  const cardStyle: CSSProperties =
    layout.centered === true
      ? {
          left: '50%',
          top: '50%',
          width: layout.width,
          maxHeight: layout.maxHeight,
          ...(contentHeight === null ? {} : { height: contentHeight }),
        }
      : {
          left: layout.left,
          width: layout.width,
          maxHeight: layout.maxHeight,
          // 量到自然高度就用显式 height：高度变化才有可过渡的两端（06 §8）；
          // 量不到时保持 maxHeight 的自适应，不写死高度。
          ...(contentHeight === null ? {} : { height: contentHeight }),
          ...(layout.bottom === undefined ? {} : { bottom: layout.bottom }),
          ...(layout.top === undefined ? {} : { top: layout.top }),
        }
  const cardClassName = [
    'dsh-po-card',
    heightAnimated ? 'dsh-po-card--height-anim' : '',
    layout.centered === true ? 'dsh-po-card--centered' : '',
  ]
    .filter((name) => name !== '')
    .join(' ')

  /**
   * new-group 运行期的旧当前组：**原地不动**，仍留在「当前」位只读渲染，
   * 不搬进历史（#64）。它不属于结果区，所以不挂 --result 类，避免与流式结果区混。
   */
  const heldCurrentGroup = () =>
    group === undefined ? null : (
      <div className="dsh-po-compare__result">
        <div className="dsh-po-group-title" data-dsh-po-group-title="">
          <span>
            {t('result.group')} · {t('result.groupLabel', { n: groupNumber })}
          </span>
          <span className="dsh-po-status" data-dsh-po-status="done">
            {t('state.done')}
          </span>
        </div>
        {renderVersionChips({
          versions: group.versions,
          selectedId: group.selectedVersionId,
          disabled: true,
        })}
        <div className="dsh-po-card__label">{t('result.current')}</div>
        <pre className="dsh-po-preview" data-dsh-po-held-version="">
          {version?.text ?? ''}
        </pre>
        <p className="dsh-po-card__hint">{t('history.readonly')}</p>
      </div>
    )

  /**
   * 历史优化区：DONE/ERROR/READY 可折叠；运行期（locked）锁定折叠与条目操作（06 §4）。
   * 06 §4：位于结果区下方、按时间倒序；运行期只展示条目，不显示只读/写回提示与动作行。
   */
  const historyRegion = (locked: boolean) => (
    <div className="dsh-po-card__section">
      <details
        id="dsh-po-history"
        className="dsh-po-details"
        data-dsh-po-history=""
        open={historyExpanded}
        onToggle={(event) => {
          if (locked) event.currentTarget.open = historyExpanded
        }}
      >
        <summary
          className="dsh-po-card__label"
          {...regionToggleProps(locked, historyExpanded, setHistoryExpanded)}
        >
          {t('history.title', { count: historyGroups.length })}
        </summary>
        <div className="dsh-po-hist-list">
          {historyGroups.map((item) => {
            const ordinal = state.groups.findIndex((group) => group.id === item.id) + 1
            const selected = historySelection[item.id] ?? item.selectedVersionId
            const selectedText = item.versions.find((entry) => entry.id === selected)?.text
            return (
              <div key={item.id} className="dsh-po-history" data-dsh-po-history-group="">
                <div className="dsh-po-group-title" data-dsh-po-group-title="">
                  <span>{t('result.groupLabel', { n: ordinal })}</span>
                  {/* R-05：历史组版本 chip 与组名同一行、可折行；restore 右对齐，不单列一行。 */}
                  {renderVersionChips({
                    versions: item.versions,
                    selectedId: selected,
                    inline: true,
                    disabled: locked,
                    onSelect: (versionId) => {
                      setHistorySelection((current) => ({ ...current, [item.id]: versionId }))
                    },
                  })}
                  <button
                    type="button"
                    className="dsh-po-btn dsh-po-btn--text dsh-po-history__restore"
                    disabled={locked}
                    onClick={() => {
                      dispatch({
                        type: 'restoreGroup',
                        groupId: item.id,
                        versionId: selected,
                      })
                    }}
                  >
                    {t('history.restore')}
                  </button>
                </div>
                <pre className="dsh-po-preview" data-dsh-po-result="">
                  {selectedText ?? ''}
                </pre>
                {locked ? null : <p className="dsh-po-card__hint">{t('history.readonly')}</p>}
                {canSetDraft ? null : (
                  <p className="dsh-po-card__hint">{t('replace.manualPaste')}</p>
                )}
                {/* 06 §4/§7：历史组结果右下角复制 + 替换，不提供继续优化。运行期锁定不渲染。 */}
                {locked ? null : (
                  <div className="dsh-po-actions dsh-po-actions--result" data-dsh-po-actions="">
                    <ResultActions
                      actions={[
                        {
                          kind: 'copy',
                          label: historyCopyLabel(item.id),
                          variant: canSetDraft ? 'secondary' : 'primary',
                          onClick: () => {
                            if (selectedText === undefined) return
                            const written = navigator.clipboard?.writeText(selectedText)
                            if (written === undefined) return
                            // 仅成功回显：失败静默不改文案（计划 R3）。
                            void written.then(
                              () => {
                                setHistoryCopied(item.id)
                                if (historyCopyTimerRef.current !== undefined) {
                                  window.clearTimeout(historyCopyTimerRef.current)
                                }
                                historyCopyTimerRef.current = window.setTimeout(
                                  () => setHistoryCopied(null),
                                  2000,
                                )
                              },
                              () => {
                                // 复制失败不回显。
                              },
                            )
                          },
                        },
                        ...(canSetDraft
                          ? [
                              {
                                kind: 'replace' as const,
                                label: historyReplaceLabel(item.id),
                                variant: 'primary' as const,
                                onClick: () => {
                                  if (selectedText === undefined) return
                                  setReplaceNotice(null)
                                  if (!writeBack(selectedText)) return
                                  setHistoryReplaced(item.id)
                                  if (historyTimerRef.current !== undefined) {
                                    window.clearTimeout(historyTimerRef.current)
                                  }
                                  historyTimerRef.current = window.setTimeout(
                                    () => setHistoryReplaced(null),
                                    2000,
                                  )
                                },
                              },
                            ]
                          : []),
                      ]}
                    />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </details>
    </div>
  )

  const pendingNewGroup = state.pendingRun?.kind === 'new-group'

  return createPortal(
    <>
      <div className="dsh-po-backdrop" data-dsh-po-backdrop="" onClick={close} />
      <div
        ref={cardRef}
        className={cardClassName}
        data-dsh-po-card=""
        role="dialog"
        aria-modal="true"
        aria-label={t('card.title')}
        tabIndex={-1}
        style={cardStyle}
        onClick={(event) => event.stopPropagation()}
      >
        <div ref={headerRef} className="dsh-po-card__header">
          <span className="dsh-po-card__title" data-dsh-po-card-title="">
            {t('card.title')}
          </span>
          <button
            type="button"
            className="dsh-po-card__close"
            aria-label={t('card.close')}
            data-dsh-po-action="closeCard"
            onClick={close}
          >
            ×
          </button>
        </div>
        <div ref={bodyRef} className="dsh-po-card__body">
          {/* 顶部模板条（R1）移入 body 首行并全出血；下拉只服务下一次「开始优化」新建的组。 */}
          <div className="dsh-po-template-bar" data-dsh-po-template-bar="">
            <div className="dsh-po-template-bar__field">
              <label
                className="dsh-po-card__label"
                htmlFor="dsh-po-template"
                data-dsh-po-template-label=""
              >
                {t('template.label')}
              </label>
              <select
                id="dsh-po-template"
                className="dsh-po-select"
                data-dsh-po-template=""
                aria-describedby="dsh-po-template-hint"
                value={state.templateId}
                // ERROR 不锁：错误态收不到结果，让人先换个模板再试才有意义（06-ui §3）。
                disabled={!canStart(state) || grouped.length === 0}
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
              {templatesFailed ? <p className="dsh-po-error-text">{t('error.templates')}</p> : null}
              {templatesErrors.map((error, index) => (
                <p key={`${error.file}:${String(index)}`} className="dsh-po-error-text">
                  {t('template.skipped', { file: error.file, message: error.message })}
                </p>
              ))}
            </div>
            <span
              id="dsh-po-template-hint"
              className="dsh-po-template-bar__hint"
              data-dsh-po-template-hint=""
            >
              {t('template.scopeHint')}
            </span>
          </div>
          {state.phase === 'done' ? null : (
            <div className="dsh-po-card__section">{originalBlock}</div>
          )}

          {state.phase === 'ready' ? (
            <div className="dsh-po-ready" data-dsh-po-empty="">
              <p className="dsh-po-card__hint">{t('state.ready')}</p>
            </div>
          ) : null}

          {state.phase === 'countdown' ? (
            <div
              className="dsh-po-card__section dsh-po-countdown-host"
              data-dsh-po-countdown-host=""
            >
              <div className="dsh-po-countdown" data-dsh-po-countdown="" aria-live="polite">
                <span
                  className={
                    countdownRemaining <= 2
                      ? 'dsh-po-countdown__number dsh-po-countdown__number--urgent'
                      : 'dsh-po-countdown__number'
                  }
                >
                  {countdownRemaining}
                </span>
                <span className="dsh-po-countdown__hint">{t('state.countdown')}</span>
                <span className="dsh-po-countdown__context" data-dsh-po-countdown-context="">
                  {t('result.groupLabel', { n: pendingGroupNumber(state) })} · {pendingTemplateName}
                </span>
              </div>
            </div>
          ) : null}

          {generating ? (
            <>
              <div className="dsh-po-card__section dsh-po-opt-region" data-dsh-po-opt-region="">
                <details
                  className="dsh-po-details dsh-po-opt-details"
                  open={optExpanded || regionsLocked}
                  data-dsh-po-opt-details=""
                  onToggle={(event) => {
                    if (regionsLocked) event.currentTarget.open = true
                  }}
                >
                  <summary
                    className="dsh-po-region-head"
                    {...regionToggleProps(
                      regionsLocked,
                      optExpanded || regionsLocked,
                      setOptExpanded,
                    )}
                  >
                    <span className="dsh-po-region-title" data-dsh-po-region-title="">
                      {t('result.optimizeRegion')}
                    </span>
                  </summary>
                  {/* 运行期统一三行：行1 当前组 + 已有版本（禁用、倒序）；行2 分段（禁用）；行3 流式只读框；无三按钮。 */}
                  <div className="dsh-po-opt-head" data-dsh-po-opt-head="">
                    <span className="dsh-po-opt-gname" data-dsh-po-opt-gname="">
                      {t('result.currentGroup', { n: runningGroupNumber })}
                    </span>
                    {group === undefined
                      ? null
                      : renderVersionChips({
                          versions: group.versions,
                          selectedId: group.selectedVersionId,
                          disabled: true,
                          inline: true,
                        })}
                  </div>
                  <div className="dsh-po-segrow">
                    <div className="dsh-po-segs" role="tablist" aria-label={t('result.viewSwitch')}>
                      <button
                        type="button"
                        role="tab"
                        id="dsh-po-result-tab-result"
                        aria-controls="dsh-po-result-panel-result"
                        aria-selected
                        disabled
                        className="dsh-po-seg dsh-po-seg--on"
                      >
                        {t('result.tabResult')}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        id="dsh-po-result-tab-edit"
                        aria-selected={false}
                        disabled
                        className="dsh-po-seg"
                      >
                        {t('result.tabOriginal')}
                      </button>
                    </div>
                  </div>
                  <pre
                    ref={resultRef}
                    id="dsh-po-result-panel-result"
                    role="tabpanel"
                    aria-labelledby="dsh-po-result-tab-result"
                    className="dsh-po-doc-md dsh-po-preview--result"
                    aria-live="polite"
                    data-dsh-po-result=""
                  >
                    {preview}
                  </pre>
                  {/* 06 §3/§4：运行期唯一状态位，长在结果区上，文案按优先级互斥取一。 */}
                  <p className="dsh-po-status dsh-po-status--running" data-dsh-po-status="running">
                    {statusText()}
                  </p>
                  {/* new-group 运行期旧当前组原地不动（#64）：仍渲染在「当前」位，不搬进历史。 */}
                  {pendingNewGroup ? heldCurrentGroup() : null}
                </details>
              </div>
              {/* 运行期历史区（有历史才显示）：锁定折叠与条目操作，不显示禁用提示。 */}
              {hasHistory ? historyRegion(true) : null}
            </>
          ) : null}

          {state.phase === 'done' ? (
            <div className="dsh-po-card__section dsh-po-compare" data-dsh-po-compare="">
              {resultBanner()}
              {/* v3 定稿：原始提示词折叠区位于优化区之上。 */}
              {originalBlock}
              <div className="dsh-po-compare__result dsh-po-opt-region" data-dsh-po-opt-region="">
                {/* t31：优化工作区可折叠，默认展开；折叠只留区域头（标题+箭头）。 */}
                <details
                  className="dsh-po-details dsh-po-opt-details"
                  open={optExpanded}
                  data-dsh-po-opt-details=""
                >
                  <summary
                    className="dsh-po-region-head"
                    {...regionToggleProps(false, optExpanded, setOptExpanded)}
                  >
                    <span className="dsh-po-region-title" data-dsh-po-region-title="">
                      {t('result.optimizeRegion')}
                    </span>
                  </summary>
                  {/* 行1：当前优化组 N + 版本号紧贴右侧（始终显示、倒序 vn…v1）。 */}
                  <div className="dsh-po-opt-head" data-dsh-po-opt-head="">
                    <span className="dsh-po-opt-gname" data-dsh-po-opt-gname="">
                      {t('result.currentGroup', { n: groupNumber })}
                    </span>
                    {group === undefined
                      ? null
                      : renderVersionChips({
                          versions: group.versions,
                          selectedId: group.selectedVersionId,
                          inline: true,
                        })}
                  </div>
                  {/* 行2：「结果」「原文」分段胶囊独立成行，结果在前。 */}
                  <div className="dsh-po-segrow">
                    <div className="dsh-po-segs" role="tablist" aria-label={t('result.viewSwitch')}>
                      <button
                        type="button"
                        role="tab"
                        id="dsh-po-result-tab-result"
                        aria-controls={
                          resultView === 'result' ? 'dsh-po-result-panel-result' : undefined
                        }
                        aria-selected={resultView === 'result'}
                        className={
                          resultView === 'result' ? 'dsh-po-seg dsh-po-seg--on' : 'dsh-po-seg'
                        }
                        onClick={() => setResultView('result')}
                      >
                        {t('result.tabResult')}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        id="dsh-po-result-tab-edit"
                        aria-controls={
                          resultView === 'original' ? 'dsh-po-result-panel-edit' : undefined
                        }
                        aria-selected={resultView === 'original'}
                        className={
                          resultView === 'original' ? 'dsh-po-seg dsh-po-seg--on' : 'dsh-po-seg'
                        }
                        onClick={() => setResultView('original')}
                      >
                        {t('result.tabOriginal')}
                      </button>
                    </div>
                  </div>
                  {/* 行3：结果只读框（min-height 160、随内容撑高）/ 原文可编辑框。 */}
                  {resultView === 'result' ? (
                    <div
                      role="tabpanel"
                      id="dsh-po-result-panel-result"
                      aria-labelledby="dsh-po-result-tab-result"
                    >
                      <pre className="dsh-po-doc-md" data-dsh-po-result="">
                        {version?.text ?? ''}
                      </pre>
                    </div>
                  ) : (
                    <div
                      role="tabpanel"
                      id="dsh-po-result-panel-edit"
                      aria-labelledby="dsh-po-result-tab-edit"
                    >
                      <textarea
                        className="dsh-po-src-edit dsh-po-preview--result"
                        aria-label={t('result.editLabel')}
                        data-dsh-po-result=""
                        value={version?.text ?? ''}
                        onChange={(event) => dispatch({ type: 'edit', text: event.target.value })}
                        onKeyDown={onResultKeyDown}
                      />
                    </div>
                  )}
                  {replaceNotice === null ? null : (
                    <p className="dsh-po-card__hint" role="status">
                      {t(REPLACE_NOTICE_KEY[replaceNotice])}
                    </p>
                  )}
                  {canSetDraft ? null : (
                    <p className="dsh-po-card__hint">{t('replace.manualPaste')}</p>
                  )}
                  {/* 结果三按钮（复制/替换/继续优化）成功后右下；历史区在优化区下方。 */}
                  <div className="dsh-po-actions dsh-po-actions--result" data-dsh-po-actions="">
                    <ResultActions actions={resultActions()} />
                  </div>
                </details>
              </div>
            </div>
          ) : null}

          {hasHistory &&
          (state.phase === 'done' || state.phase === 'error' || state.phase === 'ready')
            ? historyRegion(false)
            : null}

          {state.phase === 'error' ? (
            <div className="dsh-po-empty" role="alert" data-dsh-po-error="">
              <p className="dsh-po-empty__title">{t('state.error')}</p>
              <p className="dsh-po-error-text">
                {t(ERROR_I18N_KEY[state.errorCode ?? 'E_INTERNAL'] ?? 'error.internal', {
                  max: maxInputChars,
                })}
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

          {iterateOpen && state.phase === 'done'
            ? createPortal(
                <div
                  className="dsh-po-modal"
                  role="presentation"
                  data-dsh-po-modal=""
                  onClick={(event) => {
                    // 点遮罩只关闭模态框，停留 DONE（规格 06 §14）。
                    if (event.target === event.currentTarget) setIterateOpen(false)
                  }}
                >
                  <div
                    className="dsh-po-modal__panel"
                    ref={iteratePanelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="dsh-po-iterate-title"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key !== 'Tab') return
                      const list = Array.from(
                        iteratePanelRef.current?.querySelectorAll<HTMLElement>(
                          'button:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
                        ) ?? [],
                      )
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
                    }}
                  >
                    <div className="dsh-po-modal__title">
                      {/* aria-labelledby 指向纯文本标题，关闭 X 不并入对话框可访问名。 */}
                      <span id="dsh-po-iterate-title">{t('iterate.title')}</span>
                      {/* 关闭 X：与 Esc、点界面外同义，只关界面，不丢结果、不改选中（06 §14）。 */}
                      <button
                        type="button"
                        className="dsh-po-card__close"
                        aria-label={t('action.close')}
                        data-dsh-po-action="closeIterate"
                        onClick={() => setIterateOpen(false)}
                      >
                        ×
                      </button>
                    </div>
                    <div className="dsh-po-card__section">
                      <label className="dsh-po-card__label" htmlFor="dsh-po-iterate-template">
                        {t('iterate.template')}
                      </label>
                      {/* 单项下拉：只有内置「通用迭代模板」，自定义来源本期不提供（06 §14）。 */}
                      <select
                        id="dsh-po-iterate-template"
                        className="dsh-po-select"
                        data-dsh-po-iterate-template=""
                        value={iterateTemplateValue}
                        disabled
                      >
                        <option value={iterateTemplateValue}>
                          {resolvedIterateTemplate === undefined
                            ? t('iterate.group.general')
                            : templateName(resolvedIterateTemplate, language)}
                        </option>
                      </select>
                    </div>
                    <div className="dsh-po-card__section">
                      <label className="dsh-po-card__label" htmlFor="dsh-po-iterate-direction">
                        {t('iterate.direction')}
                      </label>
                      <textarea
                        id="dsh-po-iterate-direction"
                        ref={iterateDirectionRef}
                        className="dsh-po-input"
                        data-dsh-po-iterate-direction=""
                        rows={3}
                        maxLength={MAX_DIRECTION_CHARS}
                        value={iterateDirection}
                        placeholder={t('iterate.placeholder')}
                        onChange={(event) => setIterateDirection(event.target.value)}
                        onKeyDown={(event) => {
                          if (
                            event.key === 'Enter' &&
                            (event.metaKey || event.ctrlKey) &&
                            canConfirmIterate
                          ) {
                            event.preventDefault()
                            void continueOptimize()
                          }
                        }}
                      />
                      {charCount(iterateDirection) > DIRECTION_COUNTER_VISIBLE_AT ? (
                        <span className="dsh-po-counter">
                          {t('direction.counter', {
                            count: charCount(iterateDirection),
                            max: MAX_DIRECTION_CHARS,
                          })}
                        </span>
                      ) : null}
                    </div>
                    <div className="dsh-po-modal__actions">
                      <button
                        type="button"
                        className="dsh-po-btn dsh-po-btn--primary"
                        data-dsh-po-action="iterateSubmit"
                        disabled={!canConfirmIterate}
                        onClick={() => void continueOptimize()}
                      >
                        {t('iterate.submit')}
                      </button>
                    </div>
                  </div>
                </div>,
                document.body,
              )
            : null}
        </div>
        {/* 底部不设【关闭】：关闭只走头部 X / Esc / 点卡片外 / 再点入口（FR-02、AC-51）。 */}
        {/* 底部运行栏（#87 D3 / R1）：模板下拉已上提到顶部模板条，这里只保留动作按钮。 */}
        <div ref={footerRef} className="dsh-po-card__footer" data-dsh-po-footer="">
          <span className="dsh-po-foot-model" data-dsh-po-footer-model="">
            {modelLabel ?? t('footer.defaultModel')}
          </span>
          <div className="dsh-po-runbar" data-dsh-po-runbar="">
            <div className="dsh-po-runbar__action">{footerActions()}</div>
          </div>
        </div>
      </div>
    </>,
    document.body,
  )
}
