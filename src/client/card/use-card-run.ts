/**
 * 卡片的请求编排：模板清单加载、新建/继续优化、停止、关闭与首开自动开始。
 *
 * 与渲染无关：这里只把用户动作翻译成 reducer 事件，所有时序约束（单请求互斥、
 * `armedRef` 只触发一次、abort 走 STOPPING → stopped）集中在本文件，便于阅读与复查。
 * `docs/spec/02-flows.md` §8 的相位迁移是本文件的行为基准。
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import type { OptimizeRequestBody, SessionModel, TemplateLoadError } from '../../shared/api.ts'
import { MAX_DIRECTION_CHARS } from '../../shared/api.ts'
import {
  pickDefaultTemplate,
  reduceCard,
  selectedVersion,
  type CardState,
} from '../../shared/card.ts'
import { charCount } from '../../shared/text.ts'
import { ApiFailure, fetchTemplates, runOptimize } from '../api.ts'
import { resolveIterateTemplate } from './card-view.ts'

/** reducer 事件的窄化口；调用方只需要能派发事件。 */
type Dispatch = (event: Parameters<typeof reduceCard>[1]) => void

/** 请求体里「每次新建组都带上」的固定项：模式、模板、流式开关与模型选择。 */
export interface RequestBase {
  readonly mode: CardState['mode']
  readonly templateId: string
  readonly stream: boolean
  /** 配置里指定的推理等级；仅在配置了具体模型时携带（04-api §8）。 */
  readonly reasoningEffort?: string
  /** 主会话当前模型选择；由入口按钮在打开卡片时读取一次，用于「跟随主会话默认」。 */
  readonly sessionModel?: SessionModel
}

/** 编排属性。 */
export interface CardRunOptions {
  readonly state: CardState
  readonly dispatch: Dispatch
  /** `setState` 的函数式更新入口：模板清单到达时要连同模式一起校正。 */
  readonly update: (updater: (current: CardState) => CardState) => void
  readonly requestBase: RequestBase
  readonly maxInputChars: number
  readonly iterateDirection: string
  readonly setIterateOpen: (open: boolean) => void
  readonly onClose: () => void
  /**
   * 中止句柄；它与卡片共用同一份并会被改写（关闭、重新开始时置空），
   * 所以用可变 ref 而不是只读的 RefObject。
   */
  readonly abortRef: MutableRefObject<AbortController | null>
}

/** 编排产出的动作与状态。 */
export interface CardRun {
  readonly templatesFailed: boolean
  readonly templatesErrors: readonly TemplateLoadError[]
  readonly close: () => void
  readonly start: () => void
  readonly continueOptimize: () => void
  readonly stop: () => void
}

/** 拉起一份卡的请求编排。 */
export function useCardRun(options: CardRunOptions): CardRun {
  const {
    state,
    dispatch,
    update,
    requestBase,
    maxInputChars,
    iterateDirection,
    setIterateOpen,
    onClose,
    abortRef,
  } = options
  const [templatesFailed, setTemplatesFailed] = useState(false)
  const [templatesSettled, setTemplatesSettled] = useState(false)
  const [templatesErrors, setTemplatesErrors] = useState<readonly TemplateLoadError[]>([])
  const armedRef = useRef(false)
  const phaseRef = useRef<CardState['phase']>(state.phase)
  phaseRef.current = state.phase
  const latest = useRef(state)
  latest.current = state

  /** 打开时拉模板清单。 */
  useEffect(() => {
    const controller = new AbortController()
    void fetchTemplates(controller.signal)
      .then((body) => {
        dispatch({ type: 'templates', templates: body.templates })
        setTemplatesErrors(body.errors)
        update((current) => {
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
  }, [dispatch, update])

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
    [abortRef, dispatch],
  )

  /**
   * 关闭等同「停止」再关闭（FR-02）：先中断在途请求，再由 `close` 丢弃本次会话的
   * 全部结果；草稿由宿主保留，这里从不写回。
   */
  const close = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    dispatch({ type: 'close' })
    onClose()
  }, [abortRef, dispatch, onClose])

  /** 新建优化组发起一次优化（READY / ERROR / DONE 均可）。 */
  const start = useCallback(async () => {
    const current = latest.current
    // 单请求互斥：已在运行/停止过渡或在途请求时忽略重复触发。
    if (phaseRef.current === 'running' || phaseRef.current === 'stopping') return
    if (abortRef.current !== null) return
    // 模板清单未就绪时 state.mode 还是打开时的初值，发出去可能与该模板的 mode 不符。
    if (!current.templates.some((item) => item.id === current.templateId)) return
    const text = current.snapshot.text
    if (text.trim().length === 0) {
      dispatch({ type: 'reject', code: 'E_BAD_REQUEST' })
      return
    }
    if (charCount(text) > maxInputChars) {
      dispatch({ type: 'reject', code: 'E_TOO_LONG' })
      return
    }
    const request: OptimizeRequestBody = { ...requestBase, prompt: text }
    await runRequest(request, { type: 'start', request, at: Date.now() })
  }, [abortRef, dispatch, maxInputChars, requestBase, runRequest])

  /** 继续优化：在模态框确认后，以选中版本为基准向当前组追加版本。 */
  const continueOptimize = useCallback(async () => {
    const current = latest.current
    if (phaseRef.current !== 'done') return
    if (abortRef.current !== null) return
    const base = selectedVersion(current)
    if (base === undefined) return
    const direction = iterateDirection.trim()
    if (direction.length === 0 || charCount(direction) > MAX_DIRECTION_CHARS) return
    const resolvedTemplate = resolveIterateTemplate(current.templates)
    if (resolvedTemplate === undefined) return
    const request: OptimizeRequestBody = {
      ...requestBase,
      prompt: base.text,
      mode: 'iterate',
      templateId: resolvedTemplate.id,
      direction,
    }
    setIterateOpen(false)
    await runRequest(request, { type: 'iterate', request, at: Date.now() })
  }, [abortRef, iterateDirection, requestBase, runRequest, setIterateOpen])

  /** 中止当前请求。 */
  const stop = useCallback(() => {
    if (phaseRef.current !== 'running') return
    // 先进入 STOPPING，abort 落定后由 runRequest 的 catch 发 stopped 收尾。
    dispatch({ type: 'stop' })
    abortRef.current?.abort()
    abortRef.current = null
  }, [abortRef, dispatch])

  const startRef = useRef<() => void>(() => undefined)
  startRef.current = () => {
    void start()
  }

  /**
   * 首次打开时的自动开始：模板清单就绪后立即发起一次优化。
   * `armedRef` 保证只触发一次；手动停止回到 READY 或 DONE 后点【开始优化】不再经过这里。
   */
  useEffect(() => {
    if (!templatesSettled) return
    if (armedRef.current || state.phase !== 'ready') return
    armedRef.current = true
    startRef.current()
  }, [state.phase, templatesSettled])

  return {
    templatesFailed,
    templatesErrors,
    close,
    start: () => void start(),
    continueOptimize: () => void continueOptimize(),
    stop,
  }
}
