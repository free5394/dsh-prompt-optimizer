/**
 * 卡片状态机单测：六相位迁移与错误保留。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { TemplateSummary } from '../src/shared/api.ts'
import {
  activeGroupNumber,
  canStart,
  createCardState,
  draftChanged,
  pendingGroupNumber,
  pickDefaultTemplate,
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
  it('无论草稿是否为空都进入 ready（空草稿由入口拦截，不打开卡片）', () => {
    assert.equal(createCardState({ text: '  ', rev: 0 }, CONFIG).phase, 'ready')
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
    assert.equal(selectedVersion(state)?.edited, false)
    assert.equal(state.requestId, undefined)
  })

  it('无完整组时失败进入 error；已有历史组时不回滚、留在 error', () => {
    const failed = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'fail',
      code: 'E_MODEL_FAILED',
    })
    assert.equal(failed.phase, 'error')
    assert.equal(failed.errorCode, 'E_MODEL_FAILED')
    assert.equal(failed.groups.length, 0)

    let state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    const firstGroupId = state.activeGroupId
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'fail', code: 'E_INTERNAL' })
    assert.equal(state.phase, 'error')
    assert.equal(state.errorCode, 'E_INTERNAL')
    assert.equal(state.groups.length, 1)
    assert.equal(state.activeGroupId, undefined)
    assert.equal(state.groups[0]?.id, firstGroupId)
    assert.equal(selectedVersion(state), undefined)
    assert.equal(state.pendingRun, undefined)
  })

  it('本地预检失败不发请求也能进入 error', () => {
    const state = reduceCard(ready(), { type: 'reject', code: 'E_TOO_LONG' })
    assert.equal(state.phase, 'error')
    assert.equal(state.errorCode, 'E_TOO_LONG')
  })

  it('运行中 stop 先进 STOPPING，stopped 无历史回 ready、有历史也回 ready 且旧组留历史', () => {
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
    assert.equal(done.phase, 'running')
    done = reduceCard(done, { type: 'stop' })
    assert.equal(done.phase, 'stopping')
    done = reduceCard(done, { type: 'stopped' })
    assert.equal(done.phase, 'ready')
    assert.equal(done.groups.length, 1)
    assert.equal(done.activeGroupId, undefined)
    assert.equal(selectedVersion(done), undefined)
    assert.equal(done.stopped, undefined)
  })

  it('STOPPING 收到 fail 保持原状态（等待 stopped 落定，不转 ERROR 也不清 pendingRun）', () => {
    const stopping = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'stop',
    })
    assert.equal(stopping.phase, 'stopping')
    const failed = reduceCard(stopping, { type: 'fail', code: 'E_INTERNAL' })
    assert.equal(failed, stopping, 'STOPPING 下的 fail 必须原样返回')
    assert.equal(failed.phase, 'stopping')
    assert.equal(failed.errorCode, undefined)
    assert.equal(failed.pendingRun?.startedAt, 1)
  })

  it('只允许 ready / done / error 发起新请求，其余相位忽略 start', () => {
    assert.equal(canStart(ready()), true)
    const state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    assert.equal(canStart(state), false)
    assert.equal(
      reduceCard(state, { type: 'start', request: REQUEST, at: 2 }).pendingRun?.startedAt,
      1,
    )
    const stopping = reduceCard(state, { type: 'stop' })
    assert.equal(stopping.phase, 'stopping')
    assert.equal(
      reduceCard(stopping, { type: 'start', request: REQUEST, at: 3 }).pendingRun?.startedAt,
      1,
    )
    const closed = reduceCard(state, { type: 'close' })
    assert.equal(canStart(closed), false)
    assert.equal(reduceCard(closed, { type: 'start', request: REQUEST, at: 4 }).phase, 'closed')
  })

  it('stop 只在 running 生效，ready / done / error 保持不变', () => {
    assert.equal(reduceCard(ready(), { type: 'stop' }).phase, 'ready')
    const done = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果',
      at: 2,
    })
    assert.equal(reduceCard(done, { type: 'stop' }).phase, 'done')
    const error = reduceCard(ready(), { type: 'reject', code: 'E_TOO_LONG' })
    assert.equal(reduceCard(error, { type: 'stop' }).phase, 'error')
  })

  it('close 清空在途请求', () => {
    const state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'close',
    })
    assert.equal(state.phase, 'closed')
    assert.equal(state.pendingRun, undefined)
  })

  it('close 清空全部优化组、版本与历史（TC-65）', () => {
    let state = reduceCard(reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 }), {
      type: 'done',
      text: '结果 1',
      at: 2,
    })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    assert.equal(state.groups.length, 2)
    assert.ok(state.activeGroupId !== undefined)

    state = reduceCard(state, { type: 'close' })
    assert.equal(state.phase, 'closed')
    assert.equal(state.groups.length, 0)
    assert.equal(state.activeGroupId, undefined)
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

  /** doneWithGroup() 后接新建组（start at:3）的四行样板：返回 state 与 firstGroupId。 */
  function startNextGroup(): { state: CardState; firstGroupId: string } {
    let state = doneWithGroup()
    const firstGroupId = state.activeGroupId
    assert.ok(firstGroupId !== undefined)
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    return { state, firstGroupId }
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
  it('结果可就地编辑：edit 覆盖当前选中版本文本并标记 edited，不改相位与版本号', () => {
    let state = doneWithGroup()
    const before = selectedVersion(state)
    assert.equal(before?.edited, false)
    state = reduceCard(state, { type: 'edit', text: '结果 1（改）' })
    assert.equal(state.phase, 'done')
    assert.equal(selectedVersion(state)?.text, '结果 1（改）')
    assert.equal(selectedVersion(state)?.edited, true)
    assert.equal(selectedVersion(state)?.version, before?.version)
    assert.equal(activeGroupNumber(state), 1)
  })

  it('非 DONE 时 edit 被忽略', () => {
    const state = ready()
    assert.equal(reduceCard(state, { type: 'edit', text: 'x' }), state)
  })

  it('DONE 新建组：点击即折叠，完成后旧组留在历史', () => {
    const started = startNextGroup()
    let state = started.state
    assert.equal(state.phase, 'running')
    // 点击即归档：当前组置空，旧组留在 groups 里成为历史。
    assert.equal(state.activeGroupId, undefined)
    assert.equal(state.groups.length, 1)
    assert.equal(state.pendingRun?.kind, 'new-group')
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups.length, 2)
    assert.notEqual(state.activeGroupId, started.firstGroupId)
    assert.equal(selectedVersion(state)?.text, '结果 2')
    assert.equal(selectedVersion(state)?.version, 1)
    assert.equal(selectedVersion(state)?.kind, 'initial')
    // 旧组仍在，且保留其结果；新组落地后旧组成为历史组。
    assert.equal(versionAt(groupAt(state), 0).text, '结果 1')
    assert.equal(state.stopped, undefined)
  })

  it('新建组运行期停止：半截丢弃，旧组留在历史并落 READY', () => {
    const started = startNextGroup()
    let state = started.state
    state = reduceCard(state, { type: 'delta', text: '半截' })
    // 运行中就要断言：旧组已进历史、当前位为空，否则旧实现在 done 后恢复同样能过（零区分度）。
    assert.equal(state.phase, 'running')
    assert.equal(state.pendingRun?.kind, 'new-group')
    assert.equal(state.groups.length, 1)
    assert.equal(state.activeGroupId, undefined)
    assert.equal(versionAt(state.groups[0]!, 0).text, '结果 1')
    assert.equal(state.streamBuffer, '半截')
    state = reduceCard(state, { type: 'stop' })
    state = reduceCard(state, { type: 'stopped' })
    assert.equal(state.phase, 'ready')
    assert.equal(state.groups.length, 1)
    assert.equal(state.activeGroupId, undefined)
    assert.equal(state.streamBuffer, '')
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

  it('新建组失败：丢弃半截，旧组留在历史且不恢复为当前', () => {
    let state = doneWithGroup()
    const firstSelected = groupAt(state).selectedVersionId
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'fail', code: 'E_MODEL_FAILED' })
    assert.equal(state.phase, 'error')
    assert.equal(state.groups.length, 1)
    assert.equal(state.activeGroupId, undefined)
    assert.equal(groupAt(state).selectedVersionId, firstSelected)
    assert.equal(state.errorCode, 'E_MODEL_FAILED')
    assert.equal(state.pendingRun, undefined)
  })

  it('新建组失败后历史组可恢复为当前', () => {
    const started = startNextGroup()
    let state = started.state
    state = reduceCard(state, { type: 'fail', code: 'E_INTERNAL' })
    state = reduceCard(state, { type: 'restoreGroup', groupId: started.firstGroupId })
    assert.equal(state.phase, 'done')
    assert.equal(state.activeGroupId, started.firstGroupId)
    assert.equal(state.errorCode, undefined)
    assert.equal(selectedVersion(state)?.text, '结果 1')
  })

  it('新建组停止后历史组可恢复为当前', () => {
    const started = startNextGroup()
    let state = started.state
    state = reduceCard(state, { type: 'stop' })
    state = reduceCard(state, { type: 'stopped' })
    assert.equal(state.phase, 'ready')
    assert.equal(state.groups.length, 1)
    state = reduceCard(state, { type: 'restoreGroup', groupId: started.firstGroupId })
    assert.equal(state.phase, 'done')
    assert.equal(state.activeGroupId, started.firstGroupId)
    assert.equal(selectedVersion(state)?.text, '结果 1')
  })

  it('新建组失败不消耗组号，下一次成功仍是第 2 组', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'fail', code: 'E_INTERNAL' })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 4 })
    assert.equal(pendingGroupNumber(state), 2)
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 5 })
    assert.equal(state.groups.length, 2)
    assert.equal(activeGroupNumber(state), 2)
    assert.equal(selectedVersion(state)?.version, 1)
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

  it('停止落定后标记 stopped，新建组开始时清除', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    state = reduceCard(state, { type: 'stop' })
    state = reduceCard(state, { type: 'stopped' })
    assert.equal(state.phase, 'done')
    assert.equal(state.stopped, true)
    assert.equal(state.errorCode, undefined)
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 5 })
    assert.equal(state.stopped, undefined)
  })

  it('恢复为当前：切换 activeGroupId 且保留全部历史组', () => {
    const started = startNextGroup()
    let state = started.state
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    const secondGroupId = state.activeGroupId
    assert.notEqual(secondGroupId, started.firstGroupId)
    state = reduceCard(state, { type: 'restoreGroup', groupId: started.firstGroupId })
    assert.equal(state.activeGroupId, started.firstGroupId)
    assert.equal(state.groups.length, 2)
    assert.equal(state.groups[1]?.id, secondGroupId)
  })

  it('恢复为当前：可指定该组的历史版本', () => {
    let state = doneWithGroup()
    state = reduceCard(state, { type: 'iterate', request: ITERATE_REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: '结果 2', at: 4 })
    const firstGroupId = state.activeGroupId
    assert.ok(firstGroupId !== undefined)
    const firstV1 = versionAt(groupAt(state), 0).id
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 5 })
    state = reduceCard(state, { type: 'done', text: '结果 3', at: 6 })
    state = reduceCard(state, { type: 'restoreGroup', groupId: firstGroupId, versionId: firstV1 })
    assert.equal(state.activeGroupId, firstGroupId)
    assert.equal(state.groups[0]?.selectedVersionId, firstV1)
    assert.equal(selectedVersion(state)?.version, 1)
    assert.equal(state.groups.length, 2)
  })
})

describe('activeGroupNumber', () => {
  it('索引是 1 起的组序号，无当前组时为 0', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: 'v1', at: 2 })
    assert.equal(activeGroupNumber(state), 1)
    assert.equal(activeGroupNumber(createCardState(SNAPSHOT, CONFIG)), 0)
  })

  it('第二组完成后序号为 2', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: 'v1', at: 2 })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: 'v2', at: 4 })
    assert.equal(state.groups.length, 2)
    assert.equal(activeGroupNumber(state), 2)
  })
})

describe('pendingGroupNumber', () => {
  it('没有已完成组时指向第 1 组（生成中标题的组号）', () => {
    const state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    assert.equal(state.groups.length, 0)
    assert.equal(pendingGroupNumber(state), 1)
  })

  it('完成后与新组的 activeGroupNumber 一致', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: 'v1', at: 2 })
    assert.equal(pendingGroupNumber(state), 2)
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: 'v2', at: 4 })
    assert.equal(pendingGroupNumber(state), 3)
    assert.equal(activeGroupNumber(state), 2)
    assert.equal(pendingGroupNumber(state), activeGroupNumber(state) + 1)
  })

  it('运行期旧组已进历史，pendingGroupNumber 仍指向新组（需求 v1.3 §8.1）', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: 'v1', at: 2 })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    // 点击即折叠：旧组留在 groups 里成为历史，当前位已空。
    assert.equal(state.groups.length, 1)
    assert.equal(activeGroupNumber(state), 0)
    assert.equal(pendingGroupNumber(state), 2)
  })
})

describe('pickDefaultTemplate', () => {
  /** 造一条模板摘要；只关心 id 与 mode。 */
  function summary(id: string, mode: TemplateSummary['mode']): TemplateSummary {
    return {
      id,
      name: { zh: id, en: id },
      description: { zh: '', en: '' },
      mode,
      builtin: true,
      version: '1.0.0',
      variables: [],
    }
  }

  it('优先命中配置里的模板', () => {
    const list = [summary('user-basic', 'user'), summary('system-custom', 'system')]
    assert.equal(pickDefaultTemplate(list, 'system-custom'), 'system-custom')
  })

  it('配置指向 iterate 模板时回退 user-basic（03-data-model §2）', () => {
    const list = [
      summary('user-basic', 'user'),
      summary('iterate-general', 'iterate'),
      summary('system-basic', 'system'),
    ]
    assert.equal(pickDefaultTemplate(list, 'iterate-general'), 'user-basic')
  })

  it('配置缺失时回退 user-basic，再退首个 user 模式', () => {
    assert.equal(
      pickDefaultTemplate([summary('user-basic', 'user'), summary('x', 'system')], 'gone'),
      'user-basic',
    )
    assert.equal(
      pickDefaultTemplate([summary('system-basic', 'system'), summary('mine', 'user')], 'gone'),
      'mine',
    )
  })

  it('清单只有 iterate 模板时返回 undefined，避免默认落到 iterate', () => {
    assert.equal(
      pickDefaultTemplate([summary('iterate-general', 'iterate')], 'iterate-general'),
      undefined,
    )
  })

  it('空清单返回 undefined', () => {
    assert.equal(pickDefaultTemplate([], 'user-basic'), undefined)
  })
})

describe('draftChanged', () => {
  it('两侧都有 draftRev 时按版本号判定', () => {
    assert.equal(draftChanged(SNAPSHOT, { text: '别的文本', rev: 3 }), false)
    assert.equal(draftChanged(SNAPSHOT, { text: SNAPSHOT.text, rev: 4 }), true)
  })

  it('draftRev 缺失时退化为文本比对', () => {
    const snapshot = { text: '原文', rev: null }
    assert.equal(draftChanged(snapshot, { text: '原文', rev: null }), false)
    assert.equal(draftChanged(snapshot, { text: '原文 ', rev: null }), true)
  })

  it('空草稿的换行投影与空串等价', () => {
    const snapshot = { text: '', rev: null }
    assert.equal(draftChanged(snapshot, { text: '\n', rev: null }), false)
    assert.equal(draftChanged({ text: '\n', rev: null }, { text: '', rev: null }), false)
  })

  it('快照非空而草稿被清空时算已变化（E-16）', () => {
    assert.equal(draftChanged({ text: '原文', rev: 3 }, { text: '\n', rev: 3 }), true)
    assert.equal(draftChanged({ text: '原文', rev: 3 }, { text: '', rev: 3 }), true)
  })

  it('draftRev 缺失（undefined）时退化为文本比对', () => {
    const missing = undefined as unknown as number
    assert.equal(draftChanged({ text: '原文', rev: missing }, { text: '原文', rev: 9 }), false)
    assert.equal(draftChanged({ text: '原文', rev: missing }, { text: '原文 ', rev: 9 }), true)
  })
})

describe('空输出 done', () => {
  it('新建组空输出：不建组，回到 ready，无错误', () => {
    const started = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    const state = reduceCard(started, { type: 'done', text: '   ', at: 2 })
    assert.equal(state.phase, 'ready')
    assert.equal(state.groups.length, 0)
    assert.equal(state.streamBuffer, '')
    assert.equal(state.pendingRun, undefined)
    assert.equal(state.errorCode, undefined)
  })

  it('继续优化空输出：不追加版本，回到 done 并保留原选中版本', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: '第一版', at: 2 })
    const before = selectedVersion(state)?.id
    state = reduceCard(state, { type: 'iterate', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'done', text: '', at: 4 })
    assert.equal(state.phase, 'done')
    assert.equal(state.groups[0]?.versions.length, 1)
    assert.equal(state.groups[0]?.selectedVersionId, before)
    assert.equal(selectedVersion(state)?.text, '第一版')
  })
})

describe('STOPPING 迟到帧与关闭（TM-17 / TM-37 / TM-41）', () => {
  it('STOPPING 忽略迟到 done / delta / error 并保持 stopping', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'stop' })
    assert.equal(state.phase, 'stopping')

    const afterDone = reduceCard(state, { type: 'done', text: '迟到', at: 2 })
    assert.equal(afterDone.phase, 'stopping')
    assert.equal(afterDone.groups.length, 0)

    const afterDelta = reduceCard(state, { type: 'delta', text: '碎片' })
    assert.equal(afterDelta.phase, 'stopping')
    assert.equal(afterDelta.streamBuffer, '')

    const afterError = reduceCard(state, { type: 'fail', code: 'E_MODEL_FAILED' })
    assert.equal(afterError.phase, 'stopping')
    assert.equal(afterError.errorCode, undefined)
  })

  it('STOPPING 收到 close 时进入 closed 并丢弃全部优化组', () => {
    let state = reduceCard(ready(), { type: 'start', request: REQUEST, at: 1 })
    state = reduceCard(state, { type: 'done', text: '第一版', at: 2 })
    state = reduceCard(state, { type: 'start', request: REQUEST, at: 3 })
    state = reduceCard(state, { type: 'stop' })
    state = reduceCard(state, { type: 'close' })
    assert.equal(state.phase, 'closed')
    assert.equal(state.groups.length, 0)
    assert.equal(state.pendingRun, undefined)
  })
})
