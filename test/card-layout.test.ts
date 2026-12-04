/**
 * 卡片定位的纯函数测试。
 *
 * 这些边界原先只在一次性 headless 脚本里被间接观察到；现在把
 * `computeCardLayout(anchorRect, viewport)` 抽成纯函数，直接在 Node 里回归。
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { computeCardLayout } from '../src/client/card-layout.ts'

const WIDE = { width: 1280, height: 900 } as const

describe('computeCardLayout 上下翻转', () => {
  it('上方空间充足时向上展开并贴住输入区', () => {
    const layout = computeCardLayout({ left: 100, top: 500, bottom: 540 }, WIDE)
    assert.deepEqual(layout, { left: 100, width: 480, bottom: 408, maxHeight: 484 })
  })

  it('上方不足 240px 时翻到输入区下方', () => {
    const layout = computeCardLayout({ left: 100, top: 200, bottom: 240 }, WIDE)
    assert.deepEqual(layout, { left: 100, width: 480, top: 248, maxHeight: 540 })
  })

  it('恰好 240px 时仍向上展开（边界取等号）', () => {
    const layout = computeCardLayout({ left: 100, top: 256, bottom: 300 }, WIDE)
    assert.equal(layout.bottom, 900 - 256 + 8)
    assert.equal(layout.top, undefined)
    assert.equal(layout.maxHeight, 240)
  })
})

describe('computeCardLayout 水平 clamp', () => {
  it('锚点超出左边界时贴住 8px', () => {
    const layout = computeCardLayout({ left: -100, top: 500, bottom: 540 }, WIDE)
    assert.equal(layout.left, 8)
  })

  it('锚点超出右边界时回退到视口内', () => {
    const layout = computeCardLayout({ left: 2000, top: 500, bottom: 540 }, WIDE)
    assert.equal(layout.left, 1280 - 480 - 8)
  })

  it('窄屏宽度取视口宽度减 32，且右侧仍留 8px', () => {
    const layout = computeCardLayout({ left: 500, top: 400, bottom: 440 }, { width: 360, height: 640 })
    assert.equal(layout.width, 328)
    assert.equal(layout.left, 360 - 328 - 8)
  })
})

describe('computeCardLayout maxHeight 边界', () => {
  it('上方空间不足时按下方剩余空间收缩', () => {
    const layout = computeCardLayout({ left: 0, top: 200, bottom: 240 }, { width: 1280, height: 500 })
    // top=248，剩余 500-248-8=244，小于 500*0.6=300。
    assert.equal(layout.top, 248)
    assert.equal(layout.maxHeight, 244)
  })

  it('上限不超过 560px', () => {
    const layout = computeCardLayout({ left: 0, top: 1500, bottom: 1540 }, { width: 1280, height: 2000 })
    assert.equal(layout.maxHeight, 560)
  })

  it('空间极小时保底 120px', () => {
    const layout = computeCardLayout({ left: 0, top: 100, bottom: 140 }, { width: 1280, height: 200 })
    assert.equal(layout.top, 148)
    assert.equal(layout.maxHeight, 120)
  })
})
