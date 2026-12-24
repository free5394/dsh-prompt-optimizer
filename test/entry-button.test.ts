/**
 * `EntryButton` tooltip 延迟与禁用态抑制单测（FR-01 / FR-41 / TC-32）。
 */

import './jsdom.ts'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it } from 'node:test'

import { EntryButton } from '../src/client/EntryButton.tsx'
import type { InputActions, InputState, SnapshotSelectorHook } from '../src/client/types.ts'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

function makeUseInput(state: InputState): SnapshotSelectorHook<InputState> {
  return (selector) => selector(state)
}

const noopActions: InputActions = {
  setDraft: () => {},
  submit: () => {},
}

const t = (key: string): string => key

describe('EntryButton tooltip', () => {
  it('hover 后按 500 ms 延迟显示，触发前不渲染浮层', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const timers: { delay: number; callback: () => void }[] = []
    const savedSetTimeout = window.setTimeout
    const savedClearTimeout = window.clearTimeout
    window.setTimeout = ((fn: TimerHandler, delay?: number) => {
      const id = timers.length + 1
      timers.push({ delay: delay ?? 0, callback: fn as () => void })
      return id
    }) as typeof window.setTimeout
    window.clearTimeout = (() => {}) as typeof window.clearTimeout

    try {
      act(() => {
        root.render(
          createElement(EntryButton, {
            useInput: makeUseInput({ draft: 'hello', draftRev: 0, phase: 'plain' }),
            inputActions: noopActions,
            t,
          }),
        )
      })
      const button = container.querySelector('[data-dsh-po-entry]') as HTMLButtonElement | null
      assert.ok(button !== null)
      assert.equal(document.querySelector('[data-dsh-po-tooltip]'), null)

      act(() => {
        button.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }))
      })
      const entry = timers.find((item) => item.delay === 500)
      assert.ok(entry !== undefined, '应调度 500 ms tooltip 定时器')
      assert.equal(document.querySelector('[data-dsh-po-tooltip]'), null)

      act(() => {
        entry.callback()
      })
      const tip = document.querySelector('[data-dsh-po-tooltip]')
      assert.ok(tip !== null)
      assert.equal(tip.textContent, 'entry.tooltip')
    } finally {
      window.setTimeout = savedSetTimeout
      window.clearTimeout = savedClearTimeout
      act(() => root.unmount())
      container.remove()
    }
  })

  it('非 plain 阶段（禁用态）hover 与 focus 不调度 tooltip', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const delays: number[] = []
    const savedSetTimeout = window.setTimeout
    const savedClearTimeout = window.clearTimeout
    window.setTimeout = ((_fn: TimerHandler, delay?: number) => {
      delays.push(delay ?? 0)
      return delays.length
    }) as typeof window.setTimeout
    window.clearTimeout = (() => {}) as typeof window.clearTimeout

    try {
      act(() => {
        root.render(
          createElement(EntryButton, {
            useInput: makeUseInput({ draft: 'hello', draftRev: 0, phase: 'sending' }),
            inputActions: noopActions,
            t,
          }),
        )
      })
      const button = container.querySelector('[data-dsh-po-entry]') as HTMLButtonElement | null
      assert.ok(button !== null)
      assert.equal(button.disabled, true)

      act(() => {
        button.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }))
        button.dispatchEvent(new window.FocusEvent('focus'))
      })
      assert.equal(delays.includes(500), false)
      assert.equal(document.querySelector('[data-dsh-po-tooltip]'), null)
    } finally {
      window.setTimeout = savedSetTimeout
      window.clearTimeout = savedClearTimeout
      act(() => root.unmount())
      container.remove()
    }
  })
})
