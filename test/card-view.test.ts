/**
 * 卡片派生视图单测：给定 `CardState` 与本地界面状态，`viewOf` 输出什么。
 *
 * 这一层不渲染 DOM，覆盖 `test/card-render.test.ts` 到不了的分支组合
 * （相位 × 有无历史 × 本地选中 × 方向长短）。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { DIRECTION_COUNTER_VISIBLE_AT, MAX_DIRECTION_CHARS } from '../src/shared/api.ts'
import type { TemplateSummary } from '../src/shared/api.ts'
import { createCardState, reduceCard, type CardState } from '../src/shared/card.ts'
import {
  ITERATE_TEMPLATE_ID,
  historyEntries,
  resolveIterateTemplate,
  viewOf,
  type CardViewUi,
} from '../src/client/card/card-view.ts'

const SNAPSHOT = { text: '帮我写一封邮件', rev: 3 }
const CONFIG = { templateId: 'user-basic', mode: 'user' as const }

const USER_BASIC: TemplateSummary = {
  id: 'user-basic',
  name: { zh: '基础', en: 'Basic' },
  description: { zh: '', en: '' },
  mode: 'user',
  builtin: true,
  version: '1.0.0',
  variables: [],
}

const ITERATE_GENERAL: TemplateSummary = {
  id: ITERATE_TEMPLATE_ID,
  name: { zh: '通用迭代模板', en: 'General iterate' },
  description: { zh: '', en: '' },
  mode: 'iterate',
  builtin: true,
  version: '1.0.0',
  variables: [],
}

/** 用户目录里的同名 iterate 模板：不是内置，本期不进选项。 */
const USER_ITERATE: TemplateSummary = {
  ...ITERATE_GENERAL,
  builtin: false,
}

const TEMPLATES = [USER_BASIC, ITERATE_GENERAL, USER_ITERATE]

const REQUEST = {
  prompt: SNAPSHOT.text,
  mode: 'user' as const,
  templateId: USER_BASIC.id,
  stream: true,
}

const UI: CardViewUi = {
  iterateDirection: '',
  historySelection: {},
  now: 0,
}

function ready(templates: readonly TemplateSummary[] = TEMPLATES): CardState {
  return reduceCard(createCardState(SNAPSHOT, CONFIG), { type: 'templates', templates })
}

/** 跑完一次新建组，落到 DONE 且有一组一版本。 */
function doneOnce(): CardState {
  const started = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1_000 })
  return reduceCard(started, { type: 'done', text: '第一版', at: 2_000 })
}

function started(): CardState {
  return reduceCard(ready(), { type: 'start', request: REQUEST, at: 1_000 })
}

function withUi(patch: Partial<CardViewUi>): CardViewUi {
  return { ...UI, ...patch }
}

describe('resolveIterateTemplate', () => {
  it('只认内置 iterate-general，用户目录的同名模板不算', () => {
    assert.equal(resolveIterateTemplate(TEMPLATES)?.builtin, true)
    assert.equal(resolveIterateTemplate([USER_BASIC, USER_ITERATE]), undefined)
    assert.equal(resolveIterateTemplate([]), undefined)
  })
})

describe('viewOf', () => {
  it('READY：无组无版本，生成中为假，结果区为空串', () => {
    const view = viewOf(ready(), UI)
    assert.equal(view.group, undefined)
    assert.equal(view.version, undefined)
    assert.equal(view.groupNumber, 0)
    assert.equal(view.history.length, 0)
    assert.equal(view.generating, false)
    assert.equal(view.regionsLocked, false)
    assert.equal(view.preview, '')
  })

  it('RUNNING（新建组）：使用待建组号，结果区显示流缓冲', () => {
    const running = reduceCard(started(), { type: 'delta', text: '半截' })
    const view = viewOf(running, UI)
    assert.equal(view.running, true)
    assert.equal(view.generating, true)
    assert.equal(view.regionsLocked, true)
    assert.equal(view.runningGroupNumber, 1)
    assert.equal(view.preview, '半截')
  })

  it('结果框可见性：RUNNING（新建组）首段前不显示，首段到达立即显示并带临时 v1', () => {
    const before = viewOf(started(), UI)
    assert.equal(before.streaming, true)
    assert.equal(before.resultVisible, false)
    assert.equal(before.streamingVersion, undefined)
    assert.equal(before.chipVersions.length, 0)
    assert.equal(before.chipSelectedId, '')

    const after = viewOf(reduceCard(started(), { type: 'delta', text: '半截' }), UI)
    assert.equal(after.resultVisible, true)
    assert.equal(after.preview, '半截')
    assert.equal(after.streamingVersion?.id, 'stream-preview')
    assert.equal(after.streamingVersion?.version, 1)
    assert.equal(after.streamingVersion?.kind, 'initial')
    assert.equal(after.streamingVersion?.text, '半截')
    assert.equal(after.chipVersions.length, 1)
    assert.equal(after.chipSelectedId, 'stream-preview')
  })

  it('继续优化等待时保持上一版；首段到达立即临时 v2，完成后无残留', () => {
    const done = doneOnce()
    const iterating = reduceCard(done, { type: 'iterate', request: REQUEST, at: 3_000 })
    const before = viewOf(iterating, UI)
    assert.equal(before.preview, '第一版')
    assert.equal(before.resultVisible, true)
    assert.equal(before.streamingVersion, undefined)
    assert.equal(before.chipVersions.length, 1)

    const streaming = reduceCard(iterating, { type: 'delta', text: '半截' })
    const mid = viewOf(streaming, UI)
    assert.equal(mid.preview, '半截')
    assert.equal(mid.streamingVersion?.version, 2)
    assert.equal(mid.streamingVersion?.kind, 'iterate')
    assert.equal(mid.streamingVersion?.baseVersionId, done.groups[0]?.versions[0]?.id)
    assert.equal(mid.chipVersions.length, 2)
    assert.equal(mid.chipSelectedId, 'stream-preview')

    const after = viewOf(reduceCard(streaming, { type: 'done', text: '第二版', at: 4_000 }), UI)
    assert.equal(after.streamingVersion, undefined)
    assert.equal(after.chipVersions.length, 2)
    assert.equal(after.chipSelectedId, after.version?.id)
    assert.equal(after.preview, '第二版')
  })

  it('非流式：onDelta 的全文不产生临时版本，done 后才显示', () => {
    const nonStream = { ...REQUEST, stream: false }
    let state = reduceCard(ready(), { type: 'start', request: nonStream, at: 1_000 })
    let view = viewOf(state, UI)
    assert.equal(view.streaming, false)
    assert.equal(view.resultVisible, false)
    state = reduceCard(state, { type: 'delta', text: '完整结果' })
    view = viewOf(state, UI)
    assert.equal(view.resultVisible, false)
    assert.equal(view.streamingVersion, undefined)
    state = reduceCard(state, { type: 'done', text: '完整结果', at: 2_000 })
    view = viewOf(state, UI)
    assert.equal(view.resultVisible, true)
    assert.equal(view.streamingVersion, undefined)
    assert.equal(view.chipVersions.length, 1)
    assert.equal(view.preview, '完整结果')
  })

  it('非流式继续优化：等待与收到全文时都没有临时版本', () => {
    const nonStream = { ...REQUEST, stream: false }
    let state = reduceCard(doneOnce(), { type: 'iterate', request: nonStream, at: 3_000 })
    assert.equal(viewOf(state, UI).streamingVersion, undefined)
    assert.equal(viewOf(state, UI).preview, '第一版')
    state = reduceCard(state, { type: 'delta', text: '第二版' })
    assert.equal(viewOf(state, UI).streamingVersion, undefined)
    assert.equal(viewOf(state, UI).chipVersions.length, 1)
    state = reduceCard(state, { type: 'done', text: '第二版', at: 4_000 })
    assert.equal(viewOf(state, UI).chipVersions.length, 2)
  })

  it('STOPPING 首段前不显示结果框，首段后沿用流缓冲', () => {
    const before = viewOf(reduceCard(started(), { type: 'stop' }), UI)
    assert.equal(before.resultVisible, false)
    const after = viewOf(
      reduceCard(reduceCard(started(), { type: 'delta', text: '半截' }), { type: 'stop' }),
      UI,
    )
    assert.equal(after.resultVisible, true)
    assert.equal(after.streamingVersion?.text, '半截')
  })

  it('STOPPING：沿用同一结果视图（结果区仍显示流缓冲）', () => {
    const stopping = reduceCard(reduceCard(started(), { type: 'delta', text: '半截' }), {
      type: 'stop',
    })
    const view = viewOf(stopping, UI)
    assert.equal(view.running, false)
    assert.equal(view.generating, true)
    assert.equal(view.regionsLocked, true)
    assert.equal(view.preview, '半截')
  })

  it('RUNNING（iterate）：标题用当前组号，不跳到下一组', () => {
    const done = doneOnce()
    const iterating = reduceCard(done, { type: 'iterate', request: REQUEST, at: 3_000 })
    const view = viewOf(iterating, UI)
    assert.equal(view.runningGroupNumber, 1)
    assert.equal(view.groupNumber, 1)
  })

  it('DONE：结果区显示选中版本，组号从 1 起，未生成中即不锁定', () => {
    const done = doneOnce()
    const view = viewOf(done, UI)
    assert.equal(view.groupNumber, 1)
    assert.equal(view.version?.text, '第一版')
    assert.equal(view.preview, '第一版')
    assert.equal(view.generating, false)
    assert.equal(view.regionsLocked, false)
  })

  it('历史：当前组之外按创建时间倒序，组号取 groups 里的序号', () => {
    const first = doneOnce()
    const second = reduceCard(reduceCard(first, { type: 'start', request: REQUEST, at: 10_000 }), {
      type: 'done',
      text: '第二版',
      at: 11_000,
    })
    const view = viewOf(second, UI)
    assert.equal(view.history.length, 1)
    assert.equal(view.history[0]?.ordinal, 1)
    assert.equal(view.history[0]?.selectedId, view.history[0]?.group.versions[0]?.id)

    // 把第二组恢复为当前，第四……第一组进历史，仍按时间倒序只有一组。
    const restored = reduceCard(second, {
      type: 'restoreGroup',
      groupId: view.history[0]!.group.id,
    })
    const restoredView = viewOf(restored, UI)
    assert.equal(restoredView.history.length, 1)
    assert.equal(restoredView.history[0]?.ordinal, 2)
  })

  it('历史：本地选中优先于组自身的选中版本', () => {
    const first = doneOnce()
    const second = reduceCard(reduceCard(first, { type: 'start', request: REQUEST, at: 10_000 }), {
      type: 'done',
      text: '第二版',
      at: 11_000,
    })
    const historyGroupId = viewOf(second, UI).history[0]!.group.id
    const view = viewOf(second, withUi({ historySelection: { [historyGroupId]: '不存在的版本' } }))
    assert.equal(view.history[0]?.selectedId, '不存在的版本')
  })

  it('versionBaseNumber：按当前组找基准版本号，找不到或为空返回 undefined', () => {
    const first = doneOnce()
    const iterated = reduceCard(
      reduceCard(first, { type: 'iterate', request: REQUEST, at: 3_000 }),
      { type: 'done', text: '第二版', at: 4_000 },
    )
    const view = viewOf(iterated, UI)
    const v1 = view.group?.versions[0]
    assert.equal(view.versionBaseNumber(v1?.id ?? null), 1)
    assert.equal(view.versionBaseNumber(null), undefined)
    assert.equal(view.versionBaseNumber('不在组里'), undefined)
  })

  it('继续优化：模板存在且方向非空、不超限时才能提交', () => {
    const done = doneOnce()
    assert.equal(viewOf(done, UI).canConfirmIterate, false)
    assert.equal(
      viewOf(done, withUi({ iterateDirection: '   ' })).canConfirmIterate,
      false,
      '仅空白视同为空',
    )
    assert.equal(viewOf(done, withUi({ iterateDirection: '更简洁一些' })).canConfirmIterate, true)
    const tooLong = 'x'.repeat(MAX_DIRECTION_CHARS + 1)
    assert.equal(viewOf(done, withUi({ iterateDirection: tooLong })).canConfirmIterate, false)
    assert.equal(
      viewOf(done, withUi({ iterateDirection: 'x'.repeat(MAX_DIRECTION_CHARS) })).canConfirmIterate,
      true,
    )
    assert.ok(DIRECTION_COUNTER_VISIBLE_AT < MAX_DIRECTION_CHARS)
  })

  it('继续优化：清单里没有内置迭代模板时不能提交，下拉值回落内置 id', () => {
    const done = reduceCard(
      reduceCard(ready([USER_BASIC]), { type: 'start', request: REQUEST, at: 1_000 }),
      { type: 'done', text: '第一版', at: 2_000 },
    )
    const view = viewOf(done, withUi({ iterateDirection: '更简洁一些' }))
    assert.equal(view.iterateTemplate, undefined)
    assert.equal(view.iterateTemplateValue, ITERATE_TEMPLATE_ID)
    assert.equal(view.canConfirmIterate, false)
  })

  it('「已替换」只在 2 秒内为真', () => {
    const done = reduceCard(doneOnce(), { type: 'replaced', at: 5_000 })
    assert.equal(viewOf(done, withUi({ now: 5_000 })).replaced, true)
    assert.equal(viewOf(done, withUi({ now: 6_999 })).replaced, true)
    assert.equal(viewOf(done, withUi({ now: 7_000 })).replaced, false)
  })
})

describe('historyEntries', () => {
  it('没有当前组时全部进历史；没有组时为空', () => {
    const empty = ready()
    assert.deepEqual(historyEntries(empty, {}), [])

    const done = doneOnce()
    const closedActive = { ...done, activeGroupId: undefined }
    assert.equal(historyEntries(closedActive, {}).length, 1)
  })
})
