/**
 * 插件配置表单：宿主设置服务的通用配置页。
 *
 * 宿主 `plugins.bundle.config` 槽位不会根据 schemastery `Config` 自动渲染，
 * 因此插件自己注册一个七字段表单，读写 `ctx.configForms` 暴露的命名空间。
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import type { ConfigFormHandle, LocalizedSlotProps } from './types.ts'

/** 一个字段的渲染方式与校验范围。 */
interface FieldSpec {
  readonly key: keyof PromptOptimizerConfig
  readonly kind: 'text' | 'number' | 'toggle'
  readonly min?: number
  readonly max?: number
}

const FIELDS: readonly FieldSpec[] = [
  { key: 'defaultTemplateId', kind: 'text' },
  { key: 'templateDir', kind: 'text' },
  { key: 'maxInputChars', kind: 'number', min: 1000, max: 200_000 },
  { key: 'stream', kind: 'toggle' },
  { key: 'modelOverride', kind: 'text' },
  { key: 'countdownSeconds', kind: 'number', min: 0, max: 60 },
  { key: 'autoStart', kind: 'toggle' },
]

const UNAVAILABLE_SNAPSHOT = {
  status: 'unavailable' as const,
  value: undefined,
  base: undefined,
  user: undefined,
  revision: undefined,
  writable: false,
}

const noopSubscribe = (): (() => void) => () => {}
const getUnavailableSnapshot = () => UNAVAILABLE_SNAPSHOT
export interface ConfigFormProps extends LocalizedSlotProps {
  readonly form?: ConfigFormHandle<PromptOptimizerConfig>
}

type Draft = Record<string, string | boolean>

function initialDraft(value: PromptOptimizerConfig): Draft {
  const draft: Draft = {}
  for (const field of FIELDS) {
    const current = value[field.key]
    draft[field.key] = field.kind === 'toggle' ? current === true : (current ?? '').toString()
  }
  return draft
}

/**
 * 渲染七个配置字段并整体保存。
 * @param props - 宿主配置表单句柄与翻译函数。
 * @returns 插件详情页中的配置区。
 */
export function ConfigForm({ form, t }: ConfigFormProps) {
  const translate = t ?? ((key: string) => key)
  const store = useMemo(() => {
    if (form === undefined) return undefined
    return {
      subscribe: (listener: () => void) => form.subscribe(listener),
      getSnapshot: () => form.getSnapshot(),
    }
  }, [form])
  const snapshot = useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? getUnavailableSnapshot,
  )
  const [draft, setDraft] = useState<Draft | undefined>(undefined)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (snapshot.value === undefined) return
    setDraft(initialDraft(snapshot.value))
    setStatus('idle')
    setError(undefined)
  }, [snapshot.revision, snapshot.value])

  if (form === undefined) return null
  if (snapshot.status === 'loading' || draft === undefined) {
    return <p className="dsh-po-config__status">{translate('config.loading')}</p>
  }
  if (snapshot.status === 'unavailable') {
    return <p className="dsh-po-config__status">{translate('config.unavailable')}</p>
  }

  const disabled = !snapshot.writable || status === 'saving'

  const update = (key: string, value: string | boolean): void => {
    setDraft((previous) => previous === undefined ? previous : { ...previous, [key]: value })
    setStatus('idle')
    setError(undefined)
  }

  const save = async (): Promise<void> => {
    const next: Record<string, unknown> = {}
    for (const field of FIELDS) {
      const raw = draft[field.key]
      if (field.kind === 'toggle') {
        next[field.key] = raw === true
        continue
      }
      const text = String(raw ?? '').trim()
      if (field.kind === 'number') {
        const parsed = Number(text)
        if (!Number.isInteger(parsed) || parsed < (field.min ?? Number.MIN_SAFE_INTEGER) || parsed > (field.max ?? Number.MAX_SAFE_INTEGER)) {
          setError(translate('config.invalidNumber', {
            field: translate(`config.field.${field.key}`),
            min: field.min ?? 0,
            max: field.max ?? 0,
          }))
          return
        }
        next[field.key] = parsed
      } else if (field.key === 'modelOverride') {
        if (text !== '' && !/^[^\s/]+\/[^\s/]+$/.test(text)) {
          setError(translate('config.invalidModel'))
          return
        }
        next[field.key] = text === '' ? null : text
      } else {
        next[field.key] = text
      }
    }
    const ops: { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[] = []
    const current = snapshot.value as unknown as Record<string, unknown>
    for (const field of FIELDS) {
      const value = next[field.key]
      if (field.key === 'modelOverride' && value === null) {
        if (current[field.key] !== null) ops.push({ op: 'unset', path: [field.key] })
        continue
      }
      if (JSON.stringify(value) !== JSON.stringify(current[field.key])) {
        ops.push({ op: 'set', path: [field.key], value })
      }
    }
    if (ops.length === 0) {
      setStatus('saved')
      return
    }
    setStatus('saving')
    setError(undefined)
    try {
      const accepted = await form.mutate(ops, snapshot.revision)
      setStatus(accepted ? 'saved' : 'failed')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <section className="dsh-po-config" aria-label={translate('config.title')}>
      <h3 className="dsh-po-config__title">{translate('config.title')}</h3>
      <p className="dsh-po-config__intro">{translate('config.intro')}</p>
      {!snapshot.writable && <p className="dsh-po-config__status">{translate('config.readonly')}</p>}
      <div className="dsh-po-config__grid">
        {FIELDS.map((field) => {
          const id = `dsh-po-config-${field.key}`
          const label = translate(`config.field.${field.key}`)
          const hint = translate(`config.hint.${field.key}`)
          if (field.kind === 'toggle') {
            return (
              <div className="dsh-po-config__field dsh-po-config__field--toggle" key={field.key}>
                <label htmlFor={id}>{label}</label>
                <input
                  id={id}
                  type="checkbox"
                  checked={draft[field.key] === true}
                  disabled={disabled}
                  onChange={(event) => update(field.key, event.target.checked)}
                />
                <span className="dsh-po-config__hint">{hint}</span>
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
                onChange={(event) => update(field.key, event.target.value)}
              />
              <span className="dsh-po-config__hint">{hint}</span>
            </div>
          )
        })}
      </div>
      <div className="dsh-po-config__actions">
        <button type="button" className="dsh-po-config__save" disabled={disabled} onClick={() => void save()}>
          {status === 'saving' ? translate('config.saving') : translate('config.save')}
        </button>
        {status === 'saved' && <span role="status">{translate('config.saved')}</span>}
        {status === 'failed' && <span role="status">{translate('config.failed')}</span>}
        {error !== undefined && <span role="status" className="dsh-po-config__error">{error}</span>}
      </div>
    </section>
  )
}
