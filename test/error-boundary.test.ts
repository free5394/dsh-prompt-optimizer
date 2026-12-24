/**
 * `ErrorBoundary` 渲染兜底单测（FR-29 / NFR-08 / AC-30 / AC-38）。
 */

import './jsdom.ts'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, it } from 'node:test'

import { ErrorBoundary } from '../src/client/ErrorBoundary.tsx'

function Thrower(): never {
  throw new Error('boom')
}

describe('ErrorBoundary', () => {
  it('子组件抛错时降级渲染一行错误文案，不致容器空白', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const savedError = console.error
    const savedAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    console.error = () => {}
    try {
      act(() => {
        root.render(
          createElement(ErrorBoundary, {
            t: (key: string) => key,
            // oxlint-disable-next-line react/no-children-prop -- React 19 下 createElement 要求显式传必填 children
            children: createElement(Thrower),
          }),
        )
      })
      const alert = container.querySelector('[role="alert"]')
      assert.equal(alert?.textContent, 'error.boundary')
    } finally {
      console.error = savedError
      act(() => root.unmount())
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = savedAct
      container.remove()
    }
  })

  it('子组件正常时原样渲染内容', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const savedAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    try {
      act(() => {
        root.render(
          createElement(ErrorBoundary, {
            t: (key: string) => key,
            // oxlint-disable-next-line react/no-children-prop -- React 19 下 createElement 要求显式传必填 children
            children: createElement('span', { id: 'ok' }, 'normal'),
          }),
        )
      })
      assert.equal(container.querySelector('#ok')?.textContent, 'normal')
      assert.equal(container.querySelector('[role="alert"]'), null)
    } finally {
      act(() => root.unmount())
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = savedAct
      container.remove()
    }
  })
})
