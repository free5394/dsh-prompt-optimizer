/**
 * `useFlash` 单测：各 id 独立计时、重复触发重新计时、卸载后不再回写。
 *
 * jsdom 的 `window.setTimeout` 走真实计时；用例把时长压到 20ms 级别，不依赖假时钟。
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

// DOM 全局由 jsdom 预加载；这里显式 import 兜住直接 `node --test` 的路径
// （react-dom 在模块求值那一刻判定 canUseDOM，顺序错了会静默退回 IE9 polyfill）。
import { dom } from './jsdom.ts'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useFlash, type Flash } from '../src/client/card/use-flash.ts'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const roots: Root[] = []

afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount()
  })
})

/** 渲染一个最小宿主，把最新的 Flash 暴露给用例。 */
interface ProbeHost {
  /** 最近一次渲染拿到的 Flash。 */
  readonly current: () => Flash
  readonly render: () => Promise<void>
}

function mount(durationMs: number): ProbeHost {
  let latest: Flash = { showing: new Set(), flash: () => undefined }
  const container = dom.window.document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)

  function Probe(): null {
    latest = useFlash(durationMs)
    return null
  }

  return {
    current: () => latest,
    render: () => act(async () => root.render(createElement(Probe))),
  }
}

const flush = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

describe('useFlash', () => {
  it('触发后立即出现在 showing 里，时长到了自动消失', async () => {
    const host = mount(20)
    await host.render()
    await act(async () => host.current().flash('a'))
    assert.equal(host.current().showing.has('a'), true)

    await act(async () => flush(30))
    assert.equal(host.current().showing.has('a'), false)
  })

  it('各 id 独立计时，互不覆盖', async () => {
    const host = mount(60)
    await host.render()
    await act(async () => host.current().flash('a'))
    await act(async () => host.current().flash('b'))
    assert.deepEqual([...host.current().showing].sort(), ['a', 'b'])
  })

  it('重复触发同一 id 重新计时', async () => {
    const host = mount(60)
    await host.render()
    await act(async () => host.current().flash('a'))
    await act(async () => flush(40))
    await act(async () => host.current().flash('a'))
    await act(async () => flush(40))
    assert.equal(host.current().showing.has('a'), true, '第二次触发后重新计满 60ms')
    await act(async () => flush(40))
    assert.equal(host.current().showing.has('a'), false)
  })

  it('exclusivePrefix：同前缀的旧回显被清掉，别的前缀不受影响', async () => {
    const host = mount(60)
    await host.render()
    await act(async () => host.current().flash('history-copied:g1', 'history-copied'))
    await act(async () => host.current().flash('copied'))
    await act(async () => host.current().flash('history-copied:g2', 'history-copied'))
    assert.equal(host.current().showing.has('history-copied:g1'), false, '旧组回显被清掉')
    assert.equal(host.current().showing.has('history-copied:g2'), true)
    assert.equal(host.current().showing.has('copied'), true, '不同前缀不受影响')
  })

  it('卸载后计时器被清掉，不再触发状态更新', async () => {
    const host = mount(20)
    await host.render()
    await act(async () => host.current().flash('a'))
    await act(async () => {
      for (const root of roots.splice(0)) root.unmount()
    })
    // 卸载后计时器若仍在跑，jsdom 会在已卸载 root 上 setState 并打印告警；
    // 这里再等一拍，断言只是「不抛异常」，告警由 React 自己打。
    await act(async () => flush(40))
    assert.equal(host.current().showing.has('a'), true, '卸载前的快照保持不变')
  })
})
