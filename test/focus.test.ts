/**
 * `trapTabFocus` 焦点循环单测（NFR-06）。
 */

import './jsdom.ts'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { trapTabFocus } from '../src/client/card/focus.ts'

describe('trapTabFocus', () => {
  it('在首尾之间回绕，中间元素不拦截', () => {
    const first = document.createElement('button')
    const middle = document.createElement('button')
    const last = document.createElement('button')
    document.body.append(first, middle, last)
    try {
      const list = [first, middle, last]

      first.focus()
      const shiftTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        cancelable: true,
      })
      trapTabFocus(shiftTab, list)
      assert.equal(shiftTab.defaultPrevented, true)
      assert.equal(document.activeElement, last)

      last.focus()
      const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: false, cancelable: true })
      trapTabFocus(tab, list)
      assert.equal(tab.defaultPrevented, true)
      assert.equal(document.activeElement, first)

      middle.focus()
      const midTab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: false, cancelable: true })
      trapTabFocus(midTab, list)
      assert.equal(midTab.defaultPrevented, false)
      assert.equal(document.activeElement, middle)
    } finally {
      first.remove()
      middle.remove()
      last.remove()
    }
  })

  it('空列表时安全忽略', () => {
    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
    assert.doesNotThrow(() => trapTabFocus(event, []))
    assert.equal(event.defaultPrevented, false)
  })
})
