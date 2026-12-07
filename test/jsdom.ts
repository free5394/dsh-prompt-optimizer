/**
 * jsdom 全局环境：**必须在 `react-dom` 之前被求值**。
 *
 * `react-dom` 在模块求值时就判定 `canUseDOM`（`typeof window !== 'undefined' && typeof document !== 'undefined'`），
 * 判定失败会退回 IE9 的 `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用
 * jsdom 不提供的 `attachEvent` / `detachEvent`，每次输入都在 stderr 刷 `TypeError`。
 * 只要让 DOM 全局先就位，React 就走原生 `input` 事件路径，噪音消失且行为更接近真实宿主。
 *
 * 用法：在测试文件里把 `import { dom } from './jsdom.ts'` 写在 `react-dom` 的 import 之前
 * ——ESM 按 import 声明顺序求值，前者先跑，全局就在 `react-dom` 判定前装好了。
 */

import { JSDOM } from 'jsdom'

export const dom = new JSDOM(
  '<!doctype html><html lang="zh-CN"><body><div data-composer-card></div></body></html>',
  { url: 'http://127.0.0.1/' },
)

Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  Event: dom.window.Event,
})
