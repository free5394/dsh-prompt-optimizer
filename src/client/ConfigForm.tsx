import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { TemplateSummary } from '../shared/api.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { fetchTemplates } from './api.ts'
import {
  configFromValues,
  decideSync,
  draftFromConfig,
  FIELDS,
  planConfigSave,
  type Draft,
  type ValidationIssue,
} from './config-ops.ts'
import { groupTemplates, templateName, uiLanguage } from './template-groups.ts'
import type { ConfigFormHandle, LocalizedSlotProps } from './types.ts'

/**
 * 保存结果提示的最短可见时长。
 *
 * 宿主接受写入后会推进 `revision` 并回推新快照，旧实现在这个快照到达的同一帧
 * 把提示复位成 idle，用户根本看不到「已保存」。现在提示至少停留这么久，或者
 * 直到下一次编辑（编辑会立刻清掉提示）。
 */
const NOTICE_MS = 4000

const UNAVAILABLE_SNAPSHOT = {
  status: 'unavailable',
  value: undefined,
  base: undefined,
  user: undefined,
  revision: undefined,
  writable: false,
} as const

const noopSubscribe = (): (() => void) => () => {}

const getUnavailableSnapshot = (): typeof UNAVAILABLE_SNAPSHOT => UNAVAILABLE_SNAPSHOT

/** 模板清单提供者：默认走真实请求，测试注入固定清单覆盖三态。 */
export type TemplateListProvider = () => Promise<readonly TemplateSummary[]>

/** 默认提供者：复用卡片已有的模板清单请求（同接口、同 `Accept-Language` 口径）。 */
const fetchTemplateList: TemplateListProvider = async () => (await fetchTemplates()).templates

export interface ConfigFormProps extends LocalizedSlotProps {
  readonly form?: ConfigFormHandle<PromptOptimizerConfig>
  /** 模板清单来源；缺省走真实请求。 */
  readonly templates?: TemplateListProvider
}

export function ConfigForm({ form, t, templates }: ConfigFormProps) {
  const translate = t ?? ((key: string) => key)
  const store = useMemo(
    () =>
      form === undefined
        ? undefined
        : {
            subscribe: (listener: () => void) => form.subscribe(listener),
            getSnapshot: () => form.getSnapshot(),
          },
    [form],
  )
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? getUnavailableSnapshot,
  )
  const [draft, setDraft] = useState<Draft | undefined>(undefined)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [error, setError] = useState<string | undefined>(undefined)
  const [conflict, setConflict] = useState(false)
  /** 草稿上次对齐到的宿主值，用来判断本地是否还有未保存修改。 */
  const synced = useRef<PromptOptimizerConfig | undefined>(undefined)
  /** 最近一次提交的值；宿主回推的正是它时说明这次变化由自己写入引起。 */
  const submitted = useRef<Record<string, unknown> | undefined>(undefined)
  const draftRef = useRef<Draft | undefined>(undefined)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** 模板清单：`undefined` 表示尚未拿到；`failed` 与空清单都降级为文本输入。 */
  const [templateList, setTemplateList] = useState<readonly TemplateSummary[] | undefined>(
    undefined,
  )
  const [templateState, setTemplateState] = useState<'loading' | 'ready' | 'failed'>('loading')

  const clearNoticeTimer = (): void => {
    if (noticeTimer.current !== undefined) {
      clearTimeout(noticeTimer.current)
      noticeTimer.current = undefined
    }
  }

  const scheduleNoticeClear = (): void => {
    clearNoticeTimer()
    noticeTimer.current = setTimeout(() => {
      noticeTimer.current = undefined
      setStatus('idle')
    }, NOTICE_MS)
  }

  useEffect(() => clearNoticeTimer, [])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  // 模板清单只取一次：设置页复用卡片同一条接口，不跨会话缓存。
  // 取不到（失败或空清单）时下拉降级为文本输入，字段仍可保存。
  useEffect(() => {
    let cancelled = false
    const load = templates ?? fetchTemplateList
    setTemplateState('loading')
    void load().then(
      (items) => {
        if (cancelled) return
        setTemplateList(items)
        setTemplateState(items.length === 0 ? 'failed' : 'ready')
      },
      () => {
        if (cancelled) return
        setTemplateList(undefined)
        setTemplateState('failed')
      },
    )
    return () => {
      cancelled = true
    }
  }, [templates])

  useEffect(() => {
    const incoming = snapshot.value
    if (incoming === undefined) return
    // 提交值只对紧接着到达的那次快照生效，读完立刻消费掉，避免旧提交值
    // 在后续宿主变更里被误判成 own-write 而覆盖用户的新编辑。
    const submittedValue = submitted.current
    submitted.current = undefined
    const decision = decideSync(synced.current, draftRef.current, incoming, submittedValue)
    if (decision.action === 'sync') {
      setDraft(draftFromConfig(incoming))
      setConflict(false)
      // 只有真正把草稿对齐到 incoming 时才更新基准；保留本地草稿的 keep
      // 分支仍以草稿最初对齐的宿主值为基准，连续变更才能继续判为本地编辑。
      synced.current = incoming
    } else {
      setConflict(true)
    }
    // 注意：这里刻意不动 status / error。宿主回推新 revision 属于保存的正常后半程，
    // 复位提示会让用户看不到结果。
  }, [snapshot.revision, snapshot.value])

  if (form === undefined) return null

  if (snapshot.status === 'unavailable') {
    return <p className="dsh-po-config__status">{translate('config.unavailable')}</p>
  }

  if (snapshot.status === 'loading' || draft === undefined) {
    return <p className="dsh-po-config__status">{translate('config.loading')}</p>
  }

  const disabled = !snapshot.writable || status === 'saving'
  const language = uiLanguage()
  const templateGroups = templateList === undefined ? [] : groupTemplates(templateList, language)
  /** 下拉可用条件：清单拿到且非空；否则降级文本输入。 */
  const templateSelectable = templateState === 'ready' && templateGroups.length > 0

  const describeIssue = (issue: ValidationIssue): string => {
    if (issue.key === 'config.required') {
      return translate(issue.key, { field: translate(`config.field.${issue.field}`) })
    }
    if (issue.key === 'config.invalidNumber') {
      return translate(issue.key, {
        field: translate(`config.field.${issue.field}`),
        min: issue.min,
        max: issue.max,
      })
    }
    return translate(issue.key)
  }

  const update = (key: keyof PromptOptimizerConfig, value: string | boolean): void => {
    setDraft((previous) => (previous === undefined ? previous : { ...previous, [key]: value }))
    clearNoticeTimer()
    setStatus('idle')
    setError(undefined)
  }

  const save = async (): Promise<void> => {
    if (draft === undefined) return
    const plan = planConfigSave(draft, snapshot.value)
    if (!plan.ok) {
      clearNoticeTimer()
      setStatus('idle')
      setError(describeIssue(plan.issue))
      return
    }
    const { ops, value } = plan
    clearNoticeTimer()
    setError(undefined)
    if (ops.length === 0) {
      setStatus('saved')
      scheduleNoticeClear()
      return
    }
    setStatus('saving')
    // 先登记提交值，宿主可能在 mutate 的 Promise 兑现前就回推新快照。
    submitted.current = value
    try {
      const accepted = await form.mutate(ops, snapshot.revision)
      if (!accepted) {
        submitted.current = undefined
        setStatus('failed')
        scheduleNoticeClear()
        return
      }
      const normalized = configFromValues(snapshot.value, value)
      submitted.current = undefined
      synced.current = normalized
      setDraft(draftFromConfig(normalized))
      setConflict(false)
      setStatus('saved')
      scheduleNoticeClear()
    } catch {
      submitted.current = undefined
      setStatus('failed')
      scheduleNoticeClear()
    }
  }

  return (
    <section className="dsh-po-config" aria-label={translate('config.title')}>
      <h3 className="dsh-po-config__title" data-dsh-po-config-title="">
        {translate('config.title')}
      </h3>
      <p className="dsh-po-config__intro">{translate('config.intro')}</p>
      {!snapshot.writable && (
        <p className="dsh-po-config__status">{translate('config.readonly')}</p>
      )}
      {conflict && (
        <p className="dsh-po-config__status" role="status">
          {translate('config.conflict')}
        </p>
      )}
      <div className="dsh-po-config__grid">
        {FIELDS.map((field) => {
          const id = `dsh-po-config-${field.key}`
          const hintId = `${id}-hint`
          const label = translate(`config.field.${field.key}`)
          const hint = translate(`config.hint.${field.key}`)
          if (field.kind === 'text') {
            return (
              <div className="dsh-po-config__field" key={field.key}>
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  type="text"
                  value={String(draft[field.key] ?? '')}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.value)}
                />
                <p className="dsh-po-config__hint" id={hintId}>
                  {hint}
                </p>
              </div>
            )
          }
          if (field.kind === 'toggle') {
            return (
              <div className="dsh-po-config__field dsh-po-config__field--toggle" key={field.key}>
                <input
                  id={id}
                  type="checkbox"
                  checked={draft[field.key] === true}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.checked)}
                />
                <label htmlFor={id}>{label}</label>
                <p className="dsh-po-config__hint" id={hintId}>
                  {hint}
                </p>
              </div>
            )
          }
          if (field.kind === 'template') {
            const current = String(draft[field.key] ?? '')
            // 当前值不在清单里（模板被删或清单降级后残留）时补一个同值临时项，
            // 否则下拉会把已保存的值显示成第一项。
            const missing =
              templateSelectable &&
              current !== '' &&
              !templateGroups.some((group) => group.items.some((item) => item.id === current))
            if (templateSelectable) {
              return (
                <div className="dsh-po-config__field" key={field.key}>
                  <label htmlFor={id}>{label}</label>
                  <select
                    className="dsh-po-select"
                    id={id}
                    value={current}
                    disabled={disabled}
                    aria-describedby={hintId}
                    onChange={(event) => update(field.key, event.target.value)}
                  >
                    {missing && <option value={current}>{current}</option>}
                    {templateGroups.map((group) => (
                      <optgroup key={group.labelKey} label={translate(group.labelKey)}>
                        {group.items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {templateName(item, language)}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <p className="dsh-po-config__hint" id={hintId}>
                    {hint}
                  </p>
                </div>
              )
            }
            // 降级：清单加载中/失败/为空时退回文本输入，降级状态在字段说明里可见。
            return (
              <div className="dsh-po-config__field" key={field.key}>
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  type="text"
                  value={current}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.value)}
                />
                <p className="dsh-po-config__hint" id={hintId}>
                  {translate(
                    templateState === 'loading'
                      ? 'config.templateLoading'
                      : 'config.templateUnavailable',
                  )}
                </p>
              </div>
            )
          }
          if (field.kind === 'number') {
            const min = field.min ?? 0
            const max = field.max ?? 0
            const raw = String(draft[field.key] ?? '')
            const parsed = Number(raw)
            // 滑块只接受范围内的值；草稿越界或为空时滑块停在最近的边界，
            // 但不改写草稿——越界仍由 `parseDraft` 统一拒绝保存。
            const sliderValue =
              Number.isFinite(parsed) && raw !== '' ? Math.min(Math.max(parsed, min), max) : min
            return (
              <div className="dsh-po-config__field" key={field.key}>
                <label htmlFor={id}>{label}</label>
                <div className="dsh-po-config__number">
                  <input
                    id={`${id}-slider`}
                    className="dsh-po-config__slider"
                    type="range"
                    aria-label={label}
                    min={min}
                    max={max}
                    step={1}
                    value={sliderValue}
                    disabled={disabled}
                    onChange={(event) => update(field.key, event.target.value)}
                  />
                  <input
                    id={id}
                    className="dsh-po-config__number-input"
                    type="number"
                    value={raw}
                    min={min}
                    max={max}
                    step={1}
                    disabled={disabled}
                    aria-describedby={hintId}
                    onChange={(event) => update(field.key, event.target.value)}
                  />
                </div>
                <p className="dsh-po-config__hint" id={hintId}>
                  {hint}
                </p>
              </div>
            )
          }
        })}
      </div>
      <div className="dsh-po-config__actions">
        <button
          className="dsh-po-config__save"
          data-dsh-po-config-save=""
          type="button"
          disabled={disabled}
          onClick={() => void save()}
        >
          {translate(status === 'saving' ? 'config.saving' : 'config.save')}
        </button>
        {status === 'saved' && <span role="status">{translate('config.saved')}</span>}
        {status === 'failed' && <span role="status">{translate('config.failed')}</span>}
        {error !== undefined && (
          <span role="status" className="dsh-po-config__error">
            {error}
          </span>
        )}
      </div>
    </section>
  )
}
