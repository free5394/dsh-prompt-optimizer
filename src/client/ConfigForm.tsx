import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { PromptOptimizerConfig } from '../shared/config.ts'
import {
  configFromValues,
  decideSync,
  draftFromConfig,
  FIELDS,
  planConfigSave,
  type Draft,
  type ValidationIssue,
} from './config-ops.ts'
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

export interface ConfigFormProps extends LocalizedSlotProps {
  readonly form?: ConfigFormHandle<PromptOptimizerConfig>
}

export function ConfigForm({ form, t }: ConfigFormProps) {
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
          return (
            <div className="dsh-po-config__field" key={field.key}>
              <label htmlFor={id}>{label}</label>
              <input
                id={id}
                type={field.kind === 'number' ? 'number' : 'text'}
                value={String(draft[field.key] ?? '')}
                min={field.min}
                max={field.max}
                disabled={disabled}
                aria-describedby={hintId}
                onChange={(event) => update(field.key, event.target.value)}
              />
              <p className="dsh-po-config__hint" id={hintId}>
                {hint}
              </p>
            </div>
          )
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
