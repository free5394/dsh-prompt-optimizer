/**
 * 配置表单的纯逻辑：草稿投影、校验、写操作构造与宿主同步判定。
 *
 * 这些函数不碰 React、不碰宿主句柄，便于在 CI 里回归；`ConfigForm` 只负责
 * 把它们接到 state 与事件上。
 */

import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../shared/config.ts'

/** 一个字段的渲染方式与校验范围。 */
export interface FieldSpec {
  readonly key: keyof PromptOptimizerConfig
  /**
   * `template` 走模板下拉，取不到清单时降级为文本框；`model` 与 `effort`
   * 是设置页同排一格的模型 + 推理等级组合，`effort` 不单独渲染。
   */
  readonly kind: 'text' | 'number' | 'toggle' | 'template' | 'model' | 'effort'
  readonly min?: number
  readonly max?: number
}

/**
 * 表单渲染的字段；顺序同时决定渲染顺序与写操作顺序。
 *
 * 顺序与 `docs/spec/06-ui.md` §11 的 6 项设置一致。
 */
export const FIELDS: readonly FieldSpec[] = [
  { key: 'defaultTemplateId', kind: 'template' },
  { key: 'templateDir', kind: 'text' },
  { key: 'maxInputChars', kind: 'number', min: 1000, max: 200_000 },
  { key: 'stream', kind: 'toggle' },
  { key: 'modelOverride', kind: 'model' },
  { key: 'reasoningEffort', kind: 'effort' },
]

/** 草稿：文本字段存字符串，开关存布尔。 */
export type Draft = Record<string, string | boolean>

/** 一条配置写操作，形状与宿主 `mutate` 的入参一致。 */
export interface ConfigOp {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

/** 校验失败的描述；文案键与参数由调用方翻译，纯逻辑不碰 locale。 */
export type ValidationIssue =
  | { readonly key: 'config.required'; readonly field: keyof PromptOptimizerConfig }
  | {
      readonly key: 'config.invalidNumber'
      readonly field: keyof PromptOptimizerConfig
      readonly min: number
      readonly max: number
    }
  | { readonly key: 'config.invalidModel' }

/** 草稿校验结果。 */
export type ParseResult =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly issue: ValidationIssue }

/** 宿主值到草稿的同步决策。 */
export type SyncDecision =
  | {
      readonly action: 'sync'
      readonly reason: 'no-draft' | 'draft-untouched' | 'own-write' | 'host-equals-draft'
    }
  | { readonly action: 'keep'; readonly reason: 'local-edits' }

const MODEL_PATTERN = /^[^\s/]+\/\S+$/

/** 把宿主配置投影成表单草稿。 */
export function draftFromConfig(value: PromptOptimizerConfig): Draft {
  const draft: Draft = {}
  for (const field of FIELDS) {
    const current = value[field.key]
    draft[field.key] = field.kind === 'toggle' ? current === true : (current ?? '').toString()
  }
  return draft
}

/**
 * 把「完整字段值」投影成配置对象。
 *
 * `parseDraft` 输出的是弱类型记录，这里逐字段取值并回落基准值，替代把整份
 * 快照断言成 `PromptOptimizerConfig`——字段新增或类型变化时由编译器提醒。
 */
export function configFromValues(
  base: PromptOptimizerConfig | undefined,
  values: Record<string, unknown>,
): PromptOptimizerConfig {
  const fallback = base ?? CONFIG_DEFAULTS
  const text = (key: 'defaultTemplateId' | 'templateDir'): string => {
    const raw = values[key]
    return typeof raw === 'string' ? raw : fallback[key]
  }
  const count = (): number => {
    const raw = values.maxInputChars
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback.maxInputChars
  }
  const model = values.modelOverride
  let normalizedModel = fallback.modelOverride
  if (model === null) normalizedModel = null
  else if (typeof model === 'string') normalizedModel = model
  const effort = values.reasoningEffort
  let normalizedEffort = fallback.reasoningEffort
  if (effort === null) normalizedEffort = null
  else if (typeof effort === 'string') normalizedEffort = effort
  return {
    // 没进表单的字段沿用宿主值或默认值，避免一次保存把它们悄悄重置成默认。
    ...fallback,
    defaultTemplateId: text('defaultTemplateId'),
    templateDir: text('templateDir'),
    maxInputChars: count(),
    stream: typeof values.stream === 'boolean' ? values.stream : fallback.stream,
    modelOverride: normalizedModel,
    reasoningEffort: normalizedEffort,
  }
}

/**
 * 校验草稿并转成待写入的值；`modelOverride` 的空串表示「清除」。
 *
 * 空输入一律拒绝：数字字段的 `Number('')` 是 `0`，清空长度上限会被静默保存成 0；
 * 必填文本（`defaultTemplateId`）trim 后为空也没有意义。
 */
export function parseDraft(draft: Draft): ParseResult {
  const value: Record<string, unknown> = {}
  for (const field of FIELDS) {
    const raw = draft[field.key]
    if (field.kind === 'toggle') {
      value[field.key] = raw === true
      continue
    }
    const text = String(raw ?? '').trim()
    if (field.key === 'modelOverride') {
      if (text !== '' && !MODEL_PATTERN.test(text))
        return { ok: false, issue: { key: 'config.invalidModel' } }
      value[field.key] = text === '' ? null : text
      continue
    }
    if (field.key === 'reasoningEffort') {
      // 空串表示跟随模型默认等级；非空时由服务端 `resolveModelInfo` 校验。
      value[field.key] = text === '' ? null : text
      continue
    }
    if (text === '') return { ok: false, issue: { key: 'config.required', field: field.key } }
    if (field.kind === 'number') {
      const parsed = Number(text)
      const min = field.min ?? Number.MIN_SAFE_INTEGER
      const max = field.max ?? Number.MAX_SAFE_INTEGER
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        return {
          ok: false,
          issue: {
            key: 'config.invalidNumber',
            field: field.key,
            min: field.min ?? 0,
            max: field.max ?? 0,
          },
        }
      }
      value[field.key] = parsed
      continue
    }
    value[field.key] = text
  }
  return { ok: true, value }
}

/**
 * 只把有差异的字段转成写操作。
 *
 * `modelOverride` 与 `reasoningEffort` 的清除判断走 `?? null` 归一化：宿主 schemastery 字段缺省时
 * `.get()` 返回 `undefined` 而不是 `null`，直接与 `null` 比较会恒真并每次多发
 * 一条空 `unset`。归一化口径与 `src/server/probes.ts` 的 `configEvidence` 一致。
 */
export function buildConfigOps(current: unknown, next: Record<string, unknown>): ConfigOp[] {
  const ops: ConfigOp[] = []
  const base = (current ?? {}) as Record<string, unknown>
  for (const field of FIELDS) {
    const value = next[field.key]
    if ((field.key === 'modelOverride' || field.key === 'reasoningEffort') && value === null) {
      if ((base[field.key] ?? null) !== null) ops.push({ op: 'unset', path: [field.key] })
      continue
    }
    if (JSON.stringify(value) !== JSON.stringify(base[field.key])) {
      ops.push({ op: 'set', path: [field.key], value })
    }
  }
  return ops
}

/** 一次保存的完整计划：要么校验失败、没有任何写操作，要么带着待提交的 ops。 */
export type SavePlan =
  | {
      readonly ok: true
      readonly value: Record<string, unknown>
      readonly ops: readonly ConfigOp[]
    }
  | { readonly ok: false; readonly issue: ValidationIssue }

/**
 * 把草稿变成一次保存计划。
 *
 * 校验失败时不构造任何写操作，调用方拿不到可提交内容，自然不会调用
 * `form.mutate`；这是「非法输入不落库」在纯逻辑层的保证。
 */
export function planConfigSave(draft: Draft, current: unknown): SavePlan {
  const parsed = parseDraft(draft)
  if (!parsed.ok) return parsed
  return { ok: true, value: parsed.value, ops: buildConfigOps(current, parsed.value) }
}

/** 两份草稿在表单字段上是否等价；任一侧缺失时只有同为缺失才算等价。 */
export function draftsEqual(left: Draft | undefined, right: Draft | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return FIELDS.every((field) => left[field.key] === right[field.key])
}

/** 草稿相对宿主值是否有未保存修改；无法比较时按「无修改」处理。 */
export function isDraftDirty(
  draft: Draft | undefined,
  value: PromptOptimizerConfig | undefined,
): boolean {
  if (draft === undefined || value === undefined) return false
  return !draftsEqual(draft, draftFromConfig(value))
}

/**
 * 决定宿主值到达后是覆盖草稿还是保留本地编辑。
 *
 * @param previous - 草稿上次同步时对应的宿主值。
 * @param draft - 当前草稿。
 * @param incoming - 新到达的宿主值。
 * @param submitted - 本次保存提交的值；命中说明这次变化由自己写入引起。
 */
export function decideSync(
  previous: PromptOptimizerConfig | undefined,
  draft: Draft | undefined,
  incoming: PromptOptimizerConfig,
  submitted?: Record<string, unknown>,
): SyncDecision {
  if (draft === undefined) return { action: 'sync', reason: 'no-draft' }
  if (!isDraftDirty(draft, previous)) return { action: 'sync', reason: 'draft-untouched' }
  if (submitted !== undefined && buildConfigOps(incoming, submitted).length === 0) {
    return { action: 'sync', reason: 'own-write' }
  }
  if (!isDraftDirty(draft, incoming)) return { action: 'sync', reason: 'host-equals-draft' }
  return { action: 'keep', reason: 'local-edits' }
}
