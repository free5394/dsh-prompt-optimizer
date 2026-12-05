/**
 * 卡片状态机单测：六相位迁移与错误保留。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  canStart,
  countdownRemainingSeconds,
  createCardState,
  reduceCard,
  selectedVersion,
  type CardState,
} from '../src/shared/card.ts'

const SNAPSHOT = { text: '帮我写一封邮件', rev: 3 }
const CONFIG = { templateId: 'user-basic', mode: 'user' as const }

function ready(): CardState {
  return reduceCard(createCardState(SNAPSHOT, CONFIG), {
    type: 'templates',
    templates: [
      {
        id: 'user-basic',
        name: { zh: '基础', en: 'Basic' },
        description: { zh: '', en: '' },
        mode: 'user',
        builtin: true,
        version: '1.0.0',
        variables: [],
      },
    ],
  })
}

const REQUEST = {
  prompt: SNAPSHOT.text,
  mode: 'user' as const,
  templateId: 'user-basic',
  stream: true,
}

describe('createCardState', () => {
  it('空草稿进入 empty，非空进入 ready', () => {
    assert.equal(createCardState({ text: '  ', rev: 0 }, CONFIG).phase, 'empty')
    assert.equal(createCardState(SNAPSHOT, CONFIG).phase, 'ready')
  })
})

describe('reduceCard', () => {
  it('start 后进入 running 并记录 pending', () => {
    const state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    assert.equal(state.phase, 'running')
    assert.equal(state.pendingRun?.request.prompt, SNAPSHOT.text)
    assert.equal(canStart(state), false)
  })

  it('delta 只追加到 running 状态', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'delta', text: '你' })
    state = reduceCard(state, { type: 'delta', text: '好' })
    assert.equal(state.streamBuffer, '你好')
    assert.equal(reduceCard(ready(), { type: 'delta', text: 'x' }).streamBuffer, '')
  })

  it('done 用完整文本建组，结果覆盖流缓冲', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'accepted', requestId: 'req_1' })
    state = reduceCard(state, { type: 'delta', text: '半截' })
    state = reduceCard(state, { type: 'done', text: '完整结果', at: 2 })
    assert.equal(state.phase, 'done')
    assert.equal(state.streamBuffer, '')
    assert.equal(state.groups.length, 1)
    assert.equal(selectedVersion(state)?.text, '完整结果')
    assert.equal(state.requestId, undefined)
  })

  it('无完整组时失败进入 error，有完整组时留在 done', () => {
    const failed = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'fail',
      code: 'E_MODEL_FAILED',
    })
    assert.equal(failed.phase, 'error')
    assert.equal(failed.errorCode, 'E_MODEL_FAILED')

    let done = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    done = reduceCard(done, { type: 'start', request: REQUEST, at: 3 })
    done = reduceCard(done, { type: 'fail', code: 'E_INTERNAL' })
    assert.equal(done.phase, 'done')
    assert.equal(done.errorCode, 'E_INTERNAL')
    assert.equal(selectedVersion(done)?.text, '结果')
  })

  it('本地预检失败不发请求也能进入 error', () => {
    const state = reduceCard(ready(), { type: 'reject', code: 'E_TOO_LONG' })
    assert.equal(state.phase, 'error')
    assert.equal(state.errorCode, 'E_TOO_LONG')
  })

  it('运行中 stop 先进 STOPPING，stopped 无历史回 ready、有历史回 done', () => {
    let stopped = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'stop',
    })
    assert.equal(stopped.phase, 'stopping')
    stopped = reduceCard(stopped, { type: 'stopped' })
    assert.equal(stopped.phase, 'ready')
    assert.equal(stopped.pendingRun, undefined)
    assert.equal(stopped.streamBuffer, '')

    let done = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    done = reduceCard(done, { type: 'start', request: REQUEST, at: 3 })
    done = reduceCard(done, { type: 'stop' })
    assert.equal(done.phase, 'stopping')
    done = reduceCard(done, { type: 'stopped' })
    assert.equal(done.phase, 'done')
    assert.equal(selectedVersion(done)?.text, '结果')
  })

  it('armCountdown 仅在 ready 生效并记录截止时间', () => {
    const counting = reduceCard(ready(), { type: 'armCountdown', endsAt: 5000 })
    assert.equal(counting.phase, 'countdown')
    assert.equal(counting.countdownEndsAt, 5000)
    // 非 ready 时忽略。
    assert.equal(reduceCard(counting, { type: 'armCountdown', endsAt: 9000 }).countdownEndsAt, 5000)
  })

  it('倒计时中 start 直接进入 running 并清截止时间', () => {
    let state = reduceCard(ready(), { type: 'armCountdown', endsAt: 5000 })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 1 })
    assert.equal(state.phase, 'running')
    assert.equal(state.countdownEndsAt, undefined)
  })

  it('倒计时中 stop 取消回 ready 且不自动开始', () => {
    let state = reduceCard(ready(), { type: 'armCountdown', endsAt: 5000 })
    state = reduceCard(state, { type: 'stop' })
    assert.equal(state.phase, 'ready')
    assert.equal(state.countdownEndsAt, undefined)
  })

  it('countdownRemainingSeconds 按整秒向上取整且不为负', () => {
    assert.equal(countdownRemainingSeconds(5000, 2000), 3)
    assert.equal(countdownRemainingSeconds(5000, 2001), 3)
    assert.equal(countdownRemainingSeconds(5000, 5000), 0)
    assert.equal(countdownRemainingSeconds(5000, 9000), 0)
  })

  it('close 清空在途请求', () => {
    const state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'close',
    })
    assert.equal(state.phase, 'closed')
    assert.equal(state.pendingRun, undefined)
  })

  it('running 中收到 reject 时清空在途请求并进入 error', () => {
    const state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'reject',
      code: 'E_AUTH',
    })
    assert.equal(state.phase, 'error')
    assert.equal(state.errorCode, 'E_AUTH')
    assert.equal(state.pendingRun, undefined)
    assert.equal(state.streamBuffer, '')
  })

  it('done 之后的 delta 不再改变缓冲与相位', () => {
    let state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    state = reduceCard(state, { type: 'delta', text: '多余' })
    assert.equal(state.phase, 'done')
    assert.equal(state.streamBuffer, '')
    assert.equal(selectedVersion(state)?.text, '结果')
  })

  it('没有在途请求时 accepted 被忽略', () => {
    const state = reduceCard(ready(), { type: 'accepted', requestId: 'req_9' })
    assert.equal(state.requestId, undefined)
    assert.equal(state.phase, 'ready')
  })

  it('done 之后的 fail 被忽略', () => {
    let state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    state = reduceCard(state, { type: 'fail', code: 'E_INTERNAL' })
    assert.equal(state.phase, 'done')
    assert.equal(state.errorCode, undefined)
  })
})

describe('优化组与版本链', () => {
  const ITERATE_REQUEST = {
    prompt: '结果 1',
    mode: 'iterate' as const,
    templateId: 'iterate-general',
    direction: '压缩到 3 条',
    stream: true,
  }

  function doneWithGroup(): CardState {
    const started = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    return reduceCard(started, { type: 'done', text: '结果 1', at: 2 })
  }

  type Group = CardState['groups'][number]
  type Version = Group['versions'][number]

  function groupAt(state: CardState, index = 0): Group {
    const group = state.groups[index]
    assert.ok(group !== undefined, '缺少优化组')
    return group
  }

  function versionAt(group: Group, index: number): Version {
    const version = group.versions[index]
    assert.ok(version !== undefined, '缺少版本')
    return version
  }

  it('DONE 新建组：旧组保留，新组建 v1 成为当前组', () => {
    let state = doneWithGroup()
    const firstGroupId = state.activeGroupId
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    assert.equal(state.phase, 'running')
    // 新组进行中当前组置空，旧组由 rollback 指向。
    assert.equal(state.activeGroupId, undefined)
    assert.equal(state.pendingRun?.rollbackGroupId, firstGroupId)
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups.length, 2)
    assert.notEqual(state.activeGroupId, firstGroupId)
    assert.equal(selectedVersion(state)?.text, '结果 2')
    assert.equal(selectedVersion(state)?.version, 1)
    assert.equal(selectedVersion(state)?.kind, 'initial')
    // 旧组仍在，且保留其结果。
    assert.equal(versionAt(groupAt(state), 0).text, '结果 1')
  })

  it('继续优化：向当前组追加 vN+1 并选中，不新建组', () => {
    let state = doneWithGroup()
    const groupId = state.activeGroupId
    const baseVersionId = versionAt(groupAt(state), 0).id
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    assert.equal(state.phase, 'running')
    assert.equal(state.activeGroupId, groupId)
    assert.equal(state.pendingRun?.kind, 'iterate')
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups.length, 1)
    assert.equal(groupAt(state).versions.length, 2)
    assert.equal(selectedVersion(state)?.version, 2)
    assert.equal(selectedVersion(state)?.kind, 'iterate')
    assert.equal(selectedVersion(state)?.baseVersionId, baseVersionId)
    assert.equal(selectedVersion(state)?.text, '结果 2')
  })

  it('切换版本只改选中，不重发；非 DONE 时忽略', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    const v1 = versionAt(groupAt(state), 0).id
    const v2 = versionAt(groupAt(state), 1).id
    assert.equal(selectedVersion(state)?.id, v2)
    state = reduceCard(state, { type: 'version', versionId: v1 })
    assert.equal(selectedVersion(state)?.id, v1)
    assert.equal(selectedVersion(state)?.text, '结果 1')
    // 不存在的版本或非 DONE 相位返回原状态。
    const before = doneWithGroup()
    assert.equal(reduceCard(before, { type: 'version', versionId: 'nope' }), before)
  })

  it('新建组失败：丢弃半截，恢复旧当前组与选中版本并显示错误', () => {
    let state = doneWithGroup()
    const firstGroupId = state.activeGroupId
    const firstSelected = groupAt(state).selectedVersionId
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'fail', code: 'E_MODEL_FAILED' })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups.length, 1)
    assert.equal(state.activeGroupId, firstGroupId)
    assert.equal(groupAt(state).selectedVersionId, firstSelected)
    assert.equal(state.errorCode, 'E_MODEL_FAILED')
    assert.equal(state.pendingRun, undefined)
  })

  it('继续优化失败：组与已有版本保留，选中恢复为基准并显示错误', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    state = reduceCard(state, { type: 'fail', code: 'E_MODEL_FAILED' })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups.length, 1)
    assert.equal(groupAt(state).versions.length, 1)
    assert.equal(selectedVersion(state)?.text, '结果 1')
    assert.equal(state.errorCode, 'E_MODEL_FAILED')
  })

  it('继续优化停止：组与已有版本保留，选中恢复为基准，无错误横幅', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    state = reduceCard(state, { type: 'stop' })
    assert.equal(state.phase, 'stopping')
    state = reduceCard(state, { type: 'stopped' })
    assert.equal(state.phase, 'done')
    assert.equal(groupAt(state).versions.length, 1)
    assert.equal(selectedVersion(state)?.text, '结果 1')
    assert.equal(state.errorCode, undefined)
  })

  it('非 DONE 时 iterate 被忽略', () => {
    assert.equal(
      reduceCard(ready(), { type: 'iterate', request: ITERATE_REQUEST, at: 1 }).phase,
      'ready',
    )
  })
})
