import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'

import type {
  ModelInfo,
  ModelsResponse,
  ProviderModels,
  SessionModel,
  TemplateSummary,
} from '../shared/api.ts'
import type { PromptOptimizerConfig } from '../shared/config.ts'
import { fetchModels, fetchTemplates } from './api.ts'
import {
  configFromValues,
  decideSync,
  draftFromConfig,
  FIELDS,
  planConfigSave,
  type Draft,
  type ValidationIssue,
} from './config-ops.ts'
import { useSessionModel } from './EntryButton.tsx'
import { groupTemplates, templateName, uiLanguage } from './template-groups.ts'
import type { ConfigFormHandle, LocalizedSlotProps, UseProjectionHook } from './types.ts'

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

/** 模型清单提供者：默认走真实请求，测试注入固定清单覆盖三态。 */
export type ModelListProvider = () => Promise<ModelsResponse>

/** 默认提供者：`GET /dsh-prompt-optimizer/models`，与设置页共用同一接口。 */
const fetchModelList: ModelListProvider = () => fetchModels()

/** 下拉选项值统一用 `provider/model`，与 `modelOverride` 的保存格式一致。 */
function modelValue(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

/** 按 `provider/model` 在清单里找模型；找不到返回 undefined。 */
function findModel(providers: readonly ProviderModels[], value: string): ModelInfo | undefined {
  for (const provider of providers) {
    for (const model of provider.models) {
      if (modelValue(provider.id, model.id) === value) return model
    }
  }
  return undefined
}

export interface ConfigFormProps extends LocalizedSlotProps {
  readonly form?: ConfigFormHandle<PromptOptimizerConfig>
  /** 模板清单来源；缺省走真实请求。 */
  readonly templates?: TemplateListProvider
  /** 模型清单来源；缺省走真实请求。 */
  readonly models?: ModelListProvider
  /**
   * 当前主会话的模型选择，用于「跟随主会话默认（当前：…）」文案；缺省只显示
   * 通用文案。生产路径由槽位注入（与卡片透传 `sessionModel` 同一条投影）。
   */
  readonly currentModel?: () => SessionModel | undefined
  /**
   * 宿主全局默认模型投影（`agentDefaultModel.currentSelection()`）。
   *
   * 「跟随主会话默认」在没有会话选择时就落到它身上（`04-api.md` §4.1 解析段），
   * 因此文案与 saved 提示要显示同一个回落值，否则用户在设置页看到的是
   * 「跟随主会话默认」但实际请求用的是全局默认模型。
   */
  readonly defaultModel?: () => SessionModel | undefined
  /**
   * 宿主会话投影 hook；生产路径由槽位 props 直接传入。
   *
   * 设置页是「没有会话上下文」的槽位，宿主不通过 props 传投影，只能靠
   * `inject` 里拿到的 hook，因此这里收一个 hook 本体、在组件渲染期调用。
   */
  readonly useProjection?: UseProjectionHook
}

/** 把会话模型选择渲染成设置页文案里的 `provider/model 等级` 片段。 */
function formatSessionModel(selection: SessionModel | undefined): string | undefined {
  if (selection === undefined) return undefined
  const id = `${selection.provider}/${selection.model}`
  return selection.reasoningEffort === undefined ? id : `${id} ${selection.reasoningEffort}`
}

interface FieldShellProps {
  readonly field: string
  readonly id: string
  readonly label: string
  readonly hintId: string
  readonly hint: string
  /** `toggle` 是复选框行：标签排在控件之后。 */
  readonly toggle?: boolean
  readonly children: ReactNode
}

/** 字段外框：标签 + 控件 + 说明文案；五类字段共用同一套 DOM 结构。 */
function FieldShell({ field, id, label, hintId, hint, toggle, children }: FieldShellProps) {
  const className = toggle
    ? 'dsh-po-config__field dsh-po-config__field--toggle'
    : 'dsh-po-config__field'
  const labelNode = <label htmlFor={id}>{label}</label>
  return (
    <div className={className} key={field}>
      {toggle !== true && labelNode}
      {children}
      {toggle === true && labelNode}
      <p className="dsh-po-config__hint" id={hintId}>
        {hint}
      </p>
    </div>
  )
}

export function ConfigForm(props: ConfigFormProps) {
  const { form, t, templates, models, currentModel, defaultModel } = props
  // 会话模型投影必须在组件顶层无条件读取：hook 调用顺序不能随分支变化。
  const projectedSession = useSessionModel(props.useProjection)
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
  /** 模型清单：`undefined` 表示尚未拿到；`failed` 与空清单都降级为文本输入。 */
  const [modelList, setModelList] = useState<ModelsResponse | undefined>(undefined)
  const [modelState, setModelState] = useState<'loading' | 'ready' | 'failed'>('loading')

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

  // 模型清单只取一次；失败或没有任何模型时模型字段降级为文本输入、等级控件隐藏。
  useEffect(() => {
    let cancelled = false
    const load = models ?? fetchModelList
    setModelState('loading')
    void load().then(
      (response) => {
        if (cancelled) return
        const hasModels = response.providers.some((provider) => provider.models.length > 0)
        setModelList(response)
        setModelState(hasModels ? 'ready' : 'failed')
      },
      () => {
        if (cancelled) return
        setModelList(undefined)
        setModelState('failed')
      },
    )
    return () => {
      cancelled = true
    }
  }, [models])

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
  const providers = modelList?.providers ?? []
  /** 模型下拉可用条件：清单拿到且至少有一个模型；否则降级文本输入。 */
  const modelSelectable = modelState === 'ready' && providers.length > 0
  const selectedModel =
    modelSelectable && typeof draft.modelOverride === 'string'
      ? findModel(providers, draft.modelOverride)
      : undefined
  const effortOptions = selectedModel?.reasoning.efforts ?? []
  // 会话没有模型选择时（新会话）回落到宿主全局默认模型，与服务端解析同序。
  const sessionLabel = formatSessionModel(projectedSession ?? currentModel?.() ?? defaultModel?.())
  const followDefaultLabel =
    sessionLabel === undefined
      ? translate('config.model.followDefault')
      : translate('config.model.followDefaultCurrent', { current: sessionLabel })

  const describeIssue = (issue: ValidationIssue): string => {
    const field = 'field' in issue ? translate(`config.field.${issue.field}`) : ''
    switch (issue.key) {
      case 'config.required':
        return translate(issue.key, { field })
      case 'config.invalidNumber':
        return translate(issue.key, { field, min: issue.min, max: issue.max })
      default:
        return translate(issue.key)
    }
  }

  const update = (key: keyof PromptOptimizerConfig, value: string | boolean): void => {
    setDraft((previous) => (previous === undefined ? previous : { ...previous, [key]: value }))
    clearNoticeTimer()
    setStatus('idle')
    setError(undefined)
  }

  /** 切模型时清掉新模型不支持的等级，避免保存一个该模型没有的等级。 */
  const changeModel = (next: string): void => {
    const effort = String(draft.reasoningEffort ?? '')
    const info = next === '' ? undefined : findModel(providers, next)
    const keeps = info !== undefined && info.reasoning.efforts.some((item) => item.id === effort)
    update('modelOverride', next)
    if (!keeps) update('reasoningEffort', '')
  }

  const fail = () => {
    submitted.current = undefined
    setStatus('failed')
    scheduleNoticeClear()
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
      if (!accepted) return fail()
      const normalized = configFromValues(snapshot.value, value)
      submitted.current = undefined
      synced.current = normalized
      setDraft(draftFromConfig(normalized))
      setConflict(false)
      setStatus('saved')
      scheduleNoticeClear()
    } catch {
      fail()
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
          const shell = { field: field.key, id, label, hintId }
          if (field.kind === 'text') {
            return (
              <FieldShell key={field.key} {...shell} hint={hint}>
                <input
                  id={id}
                  type="text"
                  value={String(draft[field.key] ?? '')}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.value)}
                />
              </FieldShell>
            )
          }
          if (field.kind === 'toggle') {
            return (
              <FieldShell key={field.key} {...shell} hint={hint} toggle>
                <input
                  id={id}
                  type="checkbox"
                  checked={draft[field.key] === true}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.checked)}
                />
              </FieldShell>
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
                <FieldShell key={field.key} {...shell} hint={hint}>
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
                </FieldShell>
              )
            }
            // 降级：清单加载中/失败/为空时退回文本输入，降级状态在字段说明里可见。
            const unavailableHint = translate(
              templateState === 'loading' ? 'config.templateLoading' : 'config.templateUnavailable',
            )
            return (
              <FieldShell key={field.key} {...shell} hint={unavailableHint}>
                <input
                  id={id}
                  type="text"
                  value={current}
                  disabled={disabled}
                  aria-describedby={hintId}
                  onChange={(event) => update(field.key, event.target.value)}
                />
              </FieldShell>
            )
          }
          if (field.kind === 'model') {
            const current = String(draft.modelOverride ?? '')
            const effortId = 'dsh-po-config-reasoningEffort'
            const effortHintId = `${effortId}-hint`
            // 加载中：模型与等级两个下拉都渲染并禁用，等级随清单一起等待
            // （06-ui §11 要求「两个下拉禁用」，只留一个会让格子宽度跳动）。
            if (modelState === 'loading') {
              return (
                <div className="dsh-po-config__model-row" key={field.key}>
                  <FieldShell {...shell} hint={translate('config.model.loading')}>
                    <select
                      className="dsh-po-select"
                      id={id}
                      value=""
                      disabled
                      aria-describedby={hintId}
                    >
                      <option value="">{translate('config.model.loading')}</option>
                    </select>
                  </FieldShell>
                  <FieldShell
                    field="reasoningEffort"
                    id={effortId}
                    label={translate('config.field.reasoningEffort')}
                    hintId={effortHintId}
                    hint={translate('config.model.loading')}
                  >
                    <select
                      className="dsh-po-select"
                      id={effortId}
                      value=""
                      disabled
                      aria-describedby={effortHintId}
                    >
                      <option value="">{translate('config.model.loading')}</option>
                    </select>
                  </FieldShell>
                </div>
              )
            }
            // 降级：清单失败或为空时退回文本框，降级状态在字段说明里可见。
            if (!modelSelectable) {
              return (
                <div
                  className="dsh-po-config__model-row dsh-po-config__model-row--single"
                  key={field.key}
                >
                  <FieldShell {...shell} hint={translate('config.modelUnavailable')}>
                    <input
                      id={id}
                      type="text"
                      value={current}
                      disabled={disabled}
                      aria-describedby={hintId}
                      onChange={(event) => update(field.key, event.target.value)}
                    />
                  </FieldShell>
                </div>
              )
            }
            // 当前值不在清单里（模型被移除或清单降级后残留）时补一个同值临时项。
            const missing = current !== '' && selectedModel === undefined
            const effort = current === '' ? '' : String(draft.reasoningEffort ?? '')
            const effortDisabled = disabled || current === '' || effortOptions.length === 0
            const effortMissing =
              !effortDisabled && effort !== '' && !effortOptions.some((item) => item.id === effort)
            const effortHint =
              current !== '' && effortOptions.length === 0
                ? translate('config.effort.unavailable')
                : translate('config.hint.reasoningEffort')
            return (
              <div className="dsh-po-config__model-row" key={field.key}>
                <FieldShell {...shell} hint={hint}>
                  <select
                    className="dsh-po-select"
                    id={id}
                    value={current}
                    disabled={disabled}
                    aria-describedby={hintId}
                    onChange={(event) => changeModel(event.target.value)}
                  >
                    <option value="">{followDefaultLabel}</option>
                    {missing && <option value={current}>{current}</option>}
                    {providers.map((provider) => (
                      <optgroup key={provider.id} label={provider.name}>
                        {provider.models.map((model) => (
                          <option key={model.id} value={modelValue(provider.id, model.id)}>
                            {model.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </FieldShell>
                <FieldShell
                  field="reasoningEffort"
                  id={effortId}
                  label={translate('config.field.reasoningEffort')}
                  hintId={effortHintId}
                  hint={effortHint}
                >
                  <select
                    className="dsh-po-select"
                    id={effortId}
                    value={effort}
                    disabled={effortDisabled}
                    aria-describedby={effortHintId}
                    onChange={(event) => update('reasoningEffort', event.target.value)}
                  >
                    <option value="">{translate('config.effort.default')}</option>
                    {effortMissing && <option value={effort}>{effort}</option>}
                    {effortOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </FieldShell>
              </div>
            )
          }
          // 推理等级与模型同排一格，由 `model` 分支一起渲染。
          if (field.kind === 'effort') return null
          if (field.kind === 'number') {
            const min = field.min ?? 0
            const max = field.max ?? 0
            const raw = String(draft[field.key] ?? '')
            return (
              <FieldShell key={field.key} {...shell} hint={hint}>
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
              </FieldShell>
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
