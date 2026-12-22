import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildConfigOps,
  configFromValues,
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
  it('只投影三个表单字段，旧 modelOverride 与 stream 不进入草稿', () => {
    const legacy = {
      ...config(),
      modelOverride: 'deepseek-official/deepseek-chat',
      stream: false,
    } as unknown as PromptOptimizerConfig
    const draft = draftFromConfig(legacy)
    assert.deepEqual(Object.keys(draft).sort(), FIELDS.map((field) => field.key).sort())
    assert.deepEqual(Object.keys(draft).sort(), [
      'defaultTemplateId',
      'maxInputChars',
      'templateDir',
    ])
    assert.equal('modelOverride' in draft, false)
    assert.equal('stream' in draft, false)
    assert.equal(draft.maxInputChars, '20000')
  })
})

describe('configFromValues', () => {
  it('只输出三个配置字段，旧 stream 与 modelOverride 不进入归一化结果', () => {
    const legacy = {
      ...config(),
      modelOverride: 'deepseek-official/deepseek-chat',
      stream: false,
    } as unknown as PromptOptimizerConfig
    const normalized = configFromValues(legacy, {
      defaultTemplateId: 'user-pro',
      templateDir: '~/.dsh/prompt-optimizer/templates',
      maxInputChars: 31_000,
      stream: false,
      modelOverride: 'deepseek-official/deepseek-chat',
    })
    assert.deepEqual(normalized, {
      defaultTemplateId: 'user-pro',
      templateDir: '~/.dsh/prompt-optimizer/templates',
      maxInputChars: 31_000,
    })
    assert.equal('modelOverride' in normalized, false)
    assert.equal('stream' in normalized, false)
  })
})

describe('parseDraft', () => {
  it('接受合法草稿并转成宿主值', () => {
    const result = parseDraft(draftFromConfig(config()))
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.maxInputChars, 20000)
    assert.equal('modelOverride' in result.value, false)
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

  it('草稿里多带的旧 modelOverride 不进入解析结果', () => {
    const result = parseDraft({
      ...draftFromConfig(config()),
      modelOverride: 'deepseek-official/deepseek-chat',
    })
    assert.equal(result.ok, true)
    if (result.ok) assert.equal('modelOverride' in result.value, false)
  })

  it('草稿里多带的旧 stream 不进入解析结果', () => {
    const result = parseDraft({
      ...draftFromConfig(config()),
      stream: false,
    } as unknown as Parameters<typeof parseDraft>[0])
    assert.equal(result.ok, true)
    if (result.ok) assert.equal('stream' in result.value, false)
  })

  it('数字输入清空报 required，不再静默变成 0', () => {
    const result = parseDraft({ ...draftFromConfig(config()), maxInputChars: '' })
    assert.equal(result.ok, false)
    if (result.ok) return
    assert.deepEqual(result.issue, { key: 'config.required', field: 'maxInputChars' })
  })

  it('必填文本 trim 后为空报 required', () => {
    for (const field of ['defaultTemplateId'] as const) {
      const result = parseDraft({ ...draftFromConfig(config()), [field]: '   ' })
      assert.equal(result.ok, false)
      if (result.ok) continue
      assert.deepEqual(result.issue, { key: 'config.required', field })
    }
  })
})

describe('buildConfigOps', () => {
  it('只提交有差异的字段', () => {
    const current = config()
    const next = { ...current, maxInputChars: 21_000 }
    const ops = buildConfigOps(current, next)
    assert.deepEqual(ops, [{ op: 'set', path: ['maxInputChars'], value: 21_000 }])
  })

  it('旧 modelOverride 与 stream 不产生 set 或 unset', () => {
    const current = {
      ...config(),
      modelOverride: 'deepseek-official/deepseek-chat',
      stream: false,
    }
    assert.deepEqual(buildConfigOps(current, { ...config(), modelOverride: null }), [])
    const parsed = parseDraft(draftFromConfig(config()))
    assert.equal(parsed.ok, true)
    if (parsed.ok) assert.deepEqual(buildConfigOps(current, parsed.value), [])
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
    assert.equal(draftsEqual(draft, { ...draft, templateDir: '~/other' }), false)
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
    const draft = { ...draftFromConfig(current), maxInputChars: '30000' }
    const plan = planConfigSave(draft, current)
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    assert.deepEqual(plan.ops, [{ op: 'set', path: ['maxInputChars'], value: 30_000 }])
    assert.equal(plan.value.maxInputChars, 30_000)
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

  it('旧 modelOverride 留在宿主值或草稿中都不影响保存计划', () => {
    const legacy = {
      ...config(),
      modelOverride: 'deepseek-official/deepseek-chat',
    } as unknown as PromptOptimizerConfig
    const plan = planConfigSave(
      { ...draftFromConfig(legacy), modelOverride: 'deepseek-chat', maxInputChars: '30000' },
      legacy,
    )
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    assert.deepEqual(plan.ops, [{ op: 'set', path: ['maxInputChars'], value: 30_000 }])
    assert.equal('modelOverride' in plan.value, false)
  })

  it('旧 stream 留在宿主值或草稿中都不影响保存计划', () => {
    const legacy = { ...config(), stream: false } as unknown as PromptOptimizerConfig
    const plan = planConfigSave(
      {
        ...draftFromConfig(legacy),
        stream: false,
        maxInputChars: '30000',
      } as unknown as Parameters<typeof planConfigSave>[0],
      legacy,
    )
    assert.equal(plan.ok, true)
    if (!plan.ok) return
    assert.deepEqual(plan.ops, [{ op: 'set', path: ['maxInputChars'], value: 30_000 }])
    assert.equal('stream' in plan.value, false)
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
    assert.deepEqual(
      decideSync(previous, draftFromConfig(previous), config({ templateDir: '~/other' })),
      {
        action: 'sync',
        reason: 'draft-untouched',
      },
    )
  })

  it('本地有改动且宿主另写他值时保留草稿', () => {
    const previous = config()
    const draft = { ...draftFromConfig(previous), maxInputChars: '30000' }
    assert.deepEqual(decideSync(previous, draft, config({ templateDir: '~/other' })), {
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
    assert.deepEqual(decideSync(previous, draft, config({ templateDir: '~/other' })), {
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
