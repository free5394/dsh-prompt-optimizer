import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildConfigOps,
  decideSync,
  draftFromConfig,
  draftsEqual,
  FIELDS,
  isDraftDirty,
  parseDraft,
  planConfigSave,
} from '../src/client/config-ops.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'

function config(overrides: Partial<PromptOptimizerConfig> = {}): PromptOptimizerConfig {
  return { ...CONFIG_DEFAULTS, ...overrides }
}

describe('draftFromConfig', () => {
  it('只投影表单字段，null 模型显示为空串', () => {
    const draft = draftFromConfig(config({ modelOverride: null }))
    assert.deepEqual(Object.keys(draft).sort(), FIELDS.map((field) => field.key).sort())
    assert.equal(draft.modelOverride, '')
    assert.equal(draft.stream, true)
    assert.equal(draft.maxInputChars, '20000')
  })

  it('开关字段存布尔，其余存字符串', () => {
    const draft = draftFromConfig(config({ stream: true }))
    assert.equal(draft.stream, true)
    assert.equal(typeof draft.defaultTemplateId, 'string')
  })
})

describe('parseDraft', () => {
  it('接受合法草稿并转成宿主值', () => {
    const result = parseDraft(
      draftFromConfig(config({ modelOverride: 'deepseek-official/deepseek-chat' })),
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.modelOverride, 'deepseek-official/deepseek-chat')
    assert.equal(result.value.maxInputChars, 20000)
  })

  it('接受模型段内含斜杠的 provider/model', () => {
    const result = parseDraft(
      draftFromConfig(config({ modelOverride: 'magpie/auto/deepseek-v4.1-flash' })),
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.modelOverride, 'magpie/auto/deepseek-v4.1-flash')
  })

  it('模型留空表示清除，产出 null', () => {
    const result = parseDraft(draftFromConfig(config({ modelOverride: 'a/b' })))
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.modelOverride, 'a/b')
    const cleared = parseDraft({
      ...draftFromConfig(config({ modelOverride: 'a/b' })),
      modelOverride: '',
    })
    assert.equal(cleared.ok, true)
    if (!cleared.ok) return
    assert.equal(cleared.value.modelOverride, null)
  })

  it('推理等级留空表示跟随模型默认，产出 null', () => {
    const parsed = parseDraft(
      draftFromConfig(
        config({ modelOverride: 'deepseek-official/deepseek-reasoner', reasoningEffort: 'high' }),
      ),
    )
    assert.equal(parsed.ok, true)
    if (!parsed.ok) return
    assert.equal(parsed.value.reasoningEffort, 'high')
    const cleared = parseDraft({
      ...draftFromConfig(config({ reasoningEffort: 'high' })),
      reasoningEffort: '  ',
    })
    assert.equal(cleared.ok, true)
    if (!cleared.ok) return
    assert.equal(cleared.value.reasoningEffort, null)
  })

  it('数字越界报 invalidNumber 并带上字段与范围', () => {
    const result = parseDraft({ ...draftFromConfig(config()), maxInputChars: '200001' })
    assert.equal(result.ok, false)
    if (result.ok) return
    assert.equal(result.issue.key, 'config.invalidNumber')
    if (result.issue.key !== 'config.invalidNumber') return
    assert.equal(result.issue.field, 'maxInputChars')
    assert.equal(result.issue.min, 1000)
    assert.equal(result.issue.max, 200_000)
  })

  it('非整数数字报 invalidNumber', () => {
    const result = parseDraft({ ...draftFromConfig(config()), maxInputChars: '1000.5' })
    assert.equal(result.ok, false)
  })

  it('已移除的 countdownSeconds 不再进入草稿或解析结果', () => {
    const draft = draftFromConfig(config())
    assert.equal('countdownSeconds' in draft, false, '草稿不应再包含 countdownSeconds')
    const result = parseDraft({ ...draft, countdownSeconds: '60' })
    assert.equal(result.ok, true, '旧配置残留不阻止解析')
    if (result.ok) assert.equal('countdownSeconds' in result.value, false, '解析结果不含该字段')
  })

  it('模型格式非法报 invalidModel', () => {
    const result = parseDraft({ ...draftFromConfig(config()), modelOverride: 'deepseek-chat' })
    assert.equal(result.ok, false)
    if (result.ok) return
    assert.equal(result.issue.key, 'config.invalidModel')
  })

  it('数字输入清空报 required，不再静默变成 0', () => {
    const result = parseDraft({ ...draftFromConfig(config()), maxInputChars: '' })
    assert.equal(result.ok, false)
    if (result.ok) return
    assert.deepEqual(result.issue, { key: 'config.required', field: 'maxInputChars' })
  })

  it('必填文本 trim 后为空报 required；模型留空仍表示清除', () => {
    for (const field of ['defaultTemplateId'] as const) {
      const result = parseDraft({ ...draftFromConfig(config()), [field]: '   ' })
      assert.equal(result.ok, false)
      if (result.ok) continue
      assert.deepEqual(result.issue, { key: 'config.required', field })
    }
    const cleared = parseDraft({
      ...draftFromConfig(config({ modelOverride: 'a/b' })),
      modelOverride: '  ',
    })
    assert.equal(cleared.ok, true)
    if (!cleared.ok) return
    assert.equal(cleared.value.modelOverride, null)
  })
})

describe('buildConfigOps', () => {
  it('只提交有差异的字段', () => {
    const current = config()
    const next = { ...current, stream: false }
    const ops = buildConfigOps(current, next)
    assert.deepEqual(ops, [{ op: 'set', path: ['stream'], value: false }])
  })

  it('字段缺省为 undefined 时不清除 modelOverride', () => {
    // schemastery 在字段缺省时 .get() 返回 undefined，旧实现与 null 直接比较会多发 unset。
    const current = { ...config(), modelOverride: undefined }
    const ops = buildConfigOps(current, { ...config(), modelOverride: null })
    assert.deepEqual(ops, [])
  })

  it('确有模型时清空才发 unset', () => {
    const current = config({ modelOverride: 'deepseek-official/deepseek-chat' })
    const ops = buildConfigOps(current, { ...current, modelOverride: null })
    assert.deepEqual(ops, [{ op: 'unset', path: ['modelOverride'] }])
  })

  it('推理等级从有到无时发 unset，缺省 undefined 时不发', () => {
    const current = config({ reasoningEffort: 'high' })
    assert.deepEqual(buildConfigOps(current, { ...current, reasoningEffort: null }), [
      { op: 'unset', path: ['reasoningEffort'] },
    ])
    const missing = { ...config(), reasoningEffort: undefined }
    assert.deepEqual(buildConfigOps(missing, { ...config(), reasoningEffort: null }), [])
  })

  it('值与当前一致时不产生操作', () => {
    const current = config()
    assert.deepEqual(buildConfigOps(current, { ...current }), [])
  })
})

describe('draftsEqual / isDraftDirty', () => {
  it('相同草稿判等，改动一个字段即不等', () => {
    const draft = draftFromConfig(config())
    assert.equal(draftsEqual(draft, { ...draft }), true)
    assert.equal(draftsEqual(draft, { ...draft, stream: false }), false)
  })

  it('任一侧缺失时只有同为缺失才算等价', () => {
    const draft = draftFromConfig(config())
    assert.equal(draftsEqual(undefined, undefined), true)
    assert.equal(draftsEqual(draft, undefined), false)
  })

  it('与宿主值比较得出 dirty', () => {
    const value = config()
    assert.equal(isDraftDirty(draftFromConfig(value), value), false)
    assert.equal(isDraftDirty({ ...draftFromConfig(value), maxInputChars: '30000' }, value), true)
    assert.equal(isDraftDirty(undefined, value), false)
  })
})

describe('planConfigSave', () => {
  it('合法草稿只返回差异字段对应的写操作', () => {
    const current = config()
    const draft = { ...draftFromConfig(current), stream: false }
    const plan = planConfigSave(draft, current)
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    assert.deepEqual(plan.ops, [{ op: 'set', path: ['stream'], value: false }])
    assert.equal(plan.value.stream, false)
  })

  it('草稿与宿主一致时 ops 为空', () => {
    const current = config()
    const plan = planConfigSave(draftFromConfig(current), current)
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    assert.deepEqual(plan.ops, [])
  })

  it('校验失败时不产生任何写操作，调用方没有可提交内容', () => {
    const plan = planConfigSave({ ...draftFromConfig(config()), maxInputChars: '200001' }, config())
    assert.equal(plan.ok, false)
    if (plan.ok) return
    assert.equal(plan.issue.key, 'config.invalidNumber')
    // 校验失败的计划里没有 ops 字段；按契约消费计划的提交函数不会调用 mutate。
    assert.equal('ops' in plan, false)
    const submitted: unknown[] = []
    const submit = (candidate: ReturnType<typeof planConfigSave>): void => {
      if (candidate.ok) submitted.push(candidate.ops)
    }
    submit(plan)
    assert.deepEqual(submitted, [])
  })

  it('非法模型同样不提交', () => {
    const plan = planConfigSave(
      { ...draftFromConfig(config()), modelOverride: 'deepseek-chat' },
      config(),
    )
    assert.equal(plan.ok, false)
    if (plan.ok) return
    assert.equal(plan.issue.key, 'config.invalidModel')
  })

  it('清空长度上限时不产生写操作，不会被保存成 0', () => {
    const plan = planConfigSave({ ...draftFromConfig(config()), maxInputChars: '' }, config())
    assert.equal(plan.ok, false)
    if (plan.ok) return
    assert.deepEqual(plan.issue, { key: 'config.required', field: 'maxInputChars' })
    assert.equal('ops' in plan, false)
  })
})

describe('decideSync', () => {
  it('没有草稿时同步', () => {
    assert.deepEqual(decideSync(undefined, undefined, config()), {
      action: 'sync',
      reason: 'no-draft',
    })
  })

  it('本地无改动时同步到宿主值', () => {
    const previous = config()
    assert.deepEqual(decideSync(previous, draftFromConfig(previous), config({ stream: false })), {
      action: 'sync',
      reason: 'draft-untouched',
    })
  })

  it('本地有改动且宿主另写他值时保留草稿', () => {
    const previous = config()
    const draft = { ...draftFromConfig(previous), maxInputChars: '30000' }
    assert.deepEqual(decideSync(previous, draft, config({ stream: false })), {
      action: 'keep',
      reason: 'local-edits',
    })
  })

  it('宿主回推的正是自己提交的值时同步', () => {
    const previous = config()
    const draft = { ...draftFromConfig(previous), maxInputChars: '30000' }
    const incoming = config({ maxInputChars: 30000 })
    const submitted = parseDraft(draft)
    assert.equal(submitted.ok, true)
    if (!submitted.ok) return
    assert.deepEqual(decideSync(previous, draft, incoming, submitted.value), {
      action: 'sync',
      reason: 'own-write',
    })
  })

  it('宿主值与草稿一致时同步', () => {
    const previous = config()
    const draft = { ...draftFromConfig(previous), maxInputChars: '30000' }
    assert.deepEqual(decideSync(previous, draft, config({ maxInputChars: 30000 })), {
      action: 'sync',
      reason: 'host-equals-draft',
    })
  })

  it('连续两次宿主变更时仍按本地编辑保留草稿', () => {
    const previous = config()
    const draft = { ...draftFromConfig(previous), maxInputChars: '30000' }
    assert.deepEqual(decideSync(previous, draft, config({ stream: false })), {
      action: 'keep',
      reason: 'local-edits',
    })
    // keep 分支不推进基准：第二次宿主变更仍以草稿最初对齐的值为 previous。
    assert.deepEqual(decideSync(previous, draft, config({ defaultTemplateId: 'other' })), {
      action: 'keep',
      reason: 'local-edits',
    })
  })
})
