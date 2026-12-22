/**
 * `createResultActions` 单测：动作顺序、层级、回显标签与「写回失败不回显」。
 *
 * 剪贴板由 `navigator.clipboard` 桩驱动；本文件只关心纯构造逻辑，
 * 整卡行为仍由 `test/card-render.test.ts` 覆盖。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import type { ResultAction } from '../src/client/ResultActions.tsx'
import { createResultActions } from '../src/client/card/result-actions.ts'

const originalClipboard = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

afterEach(() => {
  if (originalClipboard === undefined) Reflect.deleteProperty(globalThis, 'navigator')
  else Object.defineProperty(globalThis, 'navigator', originalClipboard)
})

/** 装一个记录写入的剪贴板桩。 */
function stubClipboard(write: (text: string) => Promise<void> = async () => undefined): string[] {
  const writes: string[] = []
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        writeText: (text: string) => {
          writes.push(text)
          return write(text)
        },
      },
    },
    configurable: true,
  })
  return writes
}

const LABELS = {
  copiedLabel: '已复制',
  copyLabel: '复制',
  replacedLabel: '已替换',
  replaceLabel: '替换',
}

/** 默认选项：可替换、无回显、什么都成功。 */
function options(overrides: Partial<Parameters<typeof createResultActions>[1]> = {}) {
  return {
    onCopied: () => undefined,
    isFlashing: () => false,
    writeBack: () => true,
    canReplace: true,
    ...LABELS,
    ...overrides,
  }
}

describe('createResultActions', () => {
  it('顺序固定为复制 → 替换，层级沿用既有语义', () => {
    const actions = createResultActions('结果', options())
    assert.deepEqual(
      actions.map((action) => action.kind),
      ['copy', 'replace'],
    )
    assert.deepEqual(
      actions.map((action) => action.variant),
      ['secondary', 'secondary'],
      '复制与替换都是次按钮，主按钮留给「继续优化」',
    )
    assert.deepEqual(
      actions.map((action) => action.variant).filter((variant) => variant === 'primary'),
      [],
      '结果动作行里没有主按钮',
    )
  })

  it('不支持写回时只有复制，且仍是次按钮', () => {
    const actions = createResultActions('结果', options({ canReplace: false }))
    assert.deepEqual(
      actions.map((action) => action.kind),
      ['copy'],
    )
    assert.equal(actions[0]?.variant, 'secondary')
  })

  it('回显 id 命中时显示已复制 / 已替换', () => {
    const actions = createResultActions(
      '结果',
      options({
        copyFlashId: 'copy',
        replaceFlashId: 'replace',
        isFlashing: (id) => id === 'copy' || id === 'replace',
      }),
    )
    assert.equal(actions[0]?.label, '已复制')
    assert.equal(actions[1]?.label, '已替换')
  })

  it('回显 id 未命中时显示原始文案', () => {
    const actions = createResultActions(
      '结果',
      options({ copyFlashId: 'copy', replaceFlashId: 'r' }),
    )
    assert.equal(actions[0]?.label, '复制')
    assert.equal(actions[1]?.label, '替换')
  })

  it('没有回显 id 时即使 isFlashing 恒真也不显示已复制', () => {
    const actions = createResultActions('结果', options({ isFlashing: () => true }))
    assert.equal(actions[0]?.label, '复制')
    assert.equal(actions[1]?.label, '替换')
  })

  it('复制写入给定文本，成功后按 id 触发回显', async () => {
    const writes = stubClipboard()
    const flashed: string[] = []
    const actions = createResultActions(
      '优化后的提示词',
      options({ copyFlashId: 'copy', onCopied: (id) => flashed.push(id) }),
    )
    actions[0]?.onClick()
    await Promise.resolve()
    assert.deepEqual(writes, ['优化后的提示词'])
    assert.deepEqual(flashed, ['copy'])
  })

  it('复制失败静默：不触发回显', async () => {
    const writes = stubClipboard(() => Promise.reject(new Error('deny')))
    const flashed: string[] = []
    const actions = createResultActions(
      '结果',
      options({ copyFlashId: 'copy', onCopied: (id) => flashed.push(id) }),
    )
    actions[0]?.onClick()
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(writes, ['结果'])
    assert.deepEqual(flashed, [])
  })

  it('写回失败时不触发已替换回显', () => {
    const flashed: string[] = []
    const actions = createResultActions(
      '结果',
      options({
        replaceFlashId: 'replace',
        writeBack: () => false,
        onCopied: (id) => flashed.push(id),
      }),
    )
    actions[1]?.onClick()
    assert.deepEqual(flashed, [])
  })

  it('写回成功时触发已替换回显，且把整段文本交给写回', () => {
    const written: string[] = []
    const flashed: string[] = []
    const actions = createResultActions(
      '整段结果',
      options({
        replaceFlashId: 'replace',
        writeBack: (text) => {
          written.push(text)
          return true
        },
        onCopied: (id) => flashed.push(id),
      }),
    )
    actions[1]?.onClick()
    assert.deepEqual(written, ['整段结果'])
    assert.deepEqual(flashed, ['replace'])
  })

  it('文本缺失时复制与替换都不做任何事', () => {
    const writes = stubClipboard()
    const written: string[] = []
    const actions = createResultActions(
      undefined,
      options({
        copyFlashId: 'copy',
        replaceFlashId: 'replace',
        writeBack: (text) => {
          written.push(text)
          return true
        },
      }),
    )
    actions[0]?.onClick()
    actions[1]?.onClick()
    assert.deepEqual(writes, [])
    assert.deepEqual(written, [])
  })

  it('没有剪贴板能力时复制静默跳过', () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true })
    const flashed: string[] = []
    const actions = createResultActions(
      '结果',
      options({ copyFlashId: 'copy', onCopied: (id) => flashed.push(id) }),
    )
    assert.equal(actions[0]?.onClick(), undefined)
    assert.deepEqual(flashed, [])
  })

  it('返回的 action 类型与 ResultActions 契约一致', () => {
    const actions: ResultAction[] = createResultActions('结果', options())
    for (const action of actions) {
      assert.equal(typeof action.label, 'string')
      assert.equal(typeof action.onClick, 'function')
    }
  })
})
