/**
 * `Card` 运行超 8 秒仍未结束提示（NFR-02 / E-15）。
 */

import './jsdom.ts'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it } from 'node:test'

import { Card } from '../src/client/Card.tsx'
import type { InputActions, InputState, SnapshotSelectorHook } from '../src/client/types.ts'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const t = (key: string): string => key
const useInput: SnapshotSelectorHook<InputState> = (selector) =>
  selector({ draft: '写一个周报', draftRev: 0, phase: 'plain' })
const inputActions: InputActions = { setDraft: () => {}, submit: () => {} }

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve))
  })
}

describe('Card 8 秒仍在生成提示', () => {
  it('RUNNING 相位满 8000 ms 后状态位切换为 state.stillGenerating', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const anchor = document.createElement('button')
    document.body.appendChild(anchor)
    const root = createRoot(container)
    const timers: { delay: number; callback: () => void }[] = []
    const savedSetTimeout = window.setTimeout
    const savedClearTimeout = window.clearTimeout
    const savedFetch = globalThis.fetch

    window.setTimeout = ((fn: TimerHandler, delay?: number) => {
      const id = timers.length + 1
      timers.push({ delay: delay ?? 0, callback: fn as () => void })
      return id
    }) as typeof window.setTimeout
    window.clearTimeout = (() => {}) as typeof window.clearTimeout

    globalThis.fetch = (async (input: string | URL | Request) => {
      let url: string
      if (typeof input === 'string') {
        url = input
      } else if (input instanceof URL) {
        url = input.href
      } else {
        url = input.url
      }
      if (url.includes('/templates')) {
        return new Response(
          JSON.stringify({
            templates: [
              {
                id: 'user-basic',
                mode: 'user',
                name: { zh: '基础优化', en: 'Basic' },
                description: { zh: '说明', en: 'Desc' },
                source: 'builtin',
                version: '1',
                variables: ['originalPrompt'],
              },
            ],
            errors: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      // 挂起 /optimize 流，保持在 RUNNING 相位
      return new Response(
        new ReadableStream({
          start() {},
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      )
    }) as typeof globalThis.fetch

    try {
      act(() => {
        root.render(
          createElement(Card, {
            anchor,
            useInput,
            inputActions,
            t,
            initialDraft: '写一个周报',
            initialRev: 0,
            initialTemplateId: 'user-basic',
            maxInputChars: 20000,
            onClose: () => {},
          }),
        )
      })
      await flush()
      await flush()

      const statusBefore = document.querySelector('[data-dsh-po-status="running"]')
      assert.ok(statusBefore !== null, '应处于 running 相位并渲染状态位')
      assert.equal(statusBefore.textContent, 'state.waiting')

      const slowTimer = timers.find((item) => item.delay === 8000)
      assert.ok(slowTimer !== undefined, '应调度 8000 ms stillGenerating 定时器')

      act(() => {
        slowTimer.callback()
      })
      const statusAfter = document.querySelector('[data-dsh-po-status="running"]')
      assert.equal(statusAfter?.textContent, 'state.stillGenerating')
    } finally {
      window.setTimeout = savedSetTimeout
      window.clearTimeout = savedClearTimeout
      globalThis.fetch = savedFetch
      act(() => root.unmount())
      anchor.remove()
      container.remove()
    }
  })
})
