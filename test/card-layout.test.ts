/**
 * 卡片几何计算：视口宽度、横向夹取、上下翻转与最小高度。
 *
 * 这些边界（窄视口、贴右边缘、上方不足）在真实界面上很难逐个触发，
 * 但一旦算错，卡片会跑出视口或被输入区盖住。
 */

import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

import { JSDOM } from 'jsdom'

import { computeLayout } from '../src/client/card-layout.ts'

const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', {
  url: 'http://127.0.0.1/',
})

Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
})

function setViewport(width: number, height: number): void {
  Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true })
  Object.defineProperty(dom.window, 'innerHeight', { value: height, configurable: true })
}

interface Rect {
  left: number
  top: number
  bottom: number
}

function makeAnchor(rect: Rect, withComposer = false): HTMLElement {
  const host = document.createElement('div')
  const composer = document.createElement('div')
  if (withComposer) composer.setAttribute('data-composer-card', '')
  const anchor = document.createElement('div')
  composer.append(anchor)
  host.append(composer)
  document.body.append(host)
  const stub = (element: HTMLElement, box: Rect): void => {
    element.getBoundingClientRect = () =>
      ({
        left: box.left,
        top: box.top,
        bottom: box.bottom,
        right: box.left,
        width: 0,
        height: box.bottom - box.top,
        x: box.left,
        y: box.top,
        toJSON: () => ({}),
      }) as DOMRect
  }
  stub(anchor, rect)
  stub(composer, withComposer ? { left: 500, top: 500, bottom: 560 } : rect)
  return anchor
}

beforeEach(() => {
  document.body.innerHTML = ''
})

after(() => {
  document.body.innerHTML = ''
})

test('宽视口按 480 定宽，并向上展开', () => {
  setViewport(1200, 800)
  const layout = computeLayout(makeAnchor({ left: 100, top: 400, bottom: 440 }))
  assert.equal(layout.width, 480)
  assert.equal(layout.left, 100)
  assert.equal(layout.bottom, 408, 'bottom 应等于视口高减去锚点顶部再加间距')
  assert.equal(layout.maxHeight, 384, '上方空间 384 小于 480 上限时应取 384')
})

test('窄视口收窄到视口减 32', () => {
  setViewport(400, 800)
  const layout = computeLayout(makeAnchor({ left: 100, top: 400, bottom: 440 }))
  assert.equal(layout.width, 368)
})

test('贴右边缘时向左夹取，右边留 8px', () => {
  setViewport(1200, 800)
  const layout = computeLayout(makeAnchor({ left: 1150, top: 400, bottom: 440 }))
  assert.equal(layout.left, 712, '左边界上限是视口宽减卡片宽再减 8')
})

test('锚点在视口左侧外时夹到 8', () => {
  setViewport(1200, 800)
  const layout = computeLayout(makeAnchor({ left: -50, top: 400, bottom: 440 }))
  assert.equal(layout.left, 8)
})

test('上方不足 240px 时翻到输入区下方', () => {
  setViewport(1200, 800)
  const layout = computeLayout(makeAnchor({ left: 100, top: 100, bottom: 140 }))
  assert.equal(layout.top, 148, 'top 应等于锚点底部加间距')
  assert.equal(layout.bottom, undefined)
  assert.equal(layout.maxHeight, 480, '下方空间充足时取 480 上限')
})

test('下方也很窄时保底 120px', () => {
  setViewport(1200, 300)
  const layout = computeLayout(makeAnchor({ left: 100, top: 100, bottom: 140 }))
  assert.equal(layout.maxHeight, 144, '300 - 148 - 8 = 144')
  setViewport(1200, 200)
  const tight = computeLayout(makeAnchor({ left: 100, top: 100, bottom: 140 }))
  assert.equal(tight.maxHeight, 120, '算出来不足 120 时保底 120')
})

test('存在 composer 祖先时以祖先矩形定位', () => {
  setViewport(1200, 800)
  const layout = computeLayout(makeAnchor({ left: 10, top: 10, bottom: 50 }, true))
  assert.equal(layout.left, 500, '应使用祖先的 left')
  assert.equal(layout.bottom, 308, '应使用祖先的 top：800 - 500 + 8')
})
