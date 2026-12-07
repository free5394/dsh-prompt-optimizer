/**
 * jsdom 全局环境，供测试用 `--import ./test/jsdom.ts` 预加载。
 *
 * 为什么必须预加载、不能靠测试文件里的 import 顺序：`react-dom` 在**模块求值那一刻**
 * 就判定 `canUseDOM`（`typeof window !== 'undefined' && typeof document !== 'undefined'`），
 * 判定失败会退回 IE9 的 `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用
 * jsdom 不提供的 `attachEvent` / `detachEvent`，每次输入都往 stderr 刷 `TypeError`。
 *
 * 靠 import 声明顺序也能让它先跑，但那是隐式契约：顺序被打乱后测试**仍然全绿**，
 * 只是噪音回来，而 `verify` 只跑 dot reporter 会把噪音吞掉——退化不可见。
 * 预加载在测试文件之前无条件执行，顺序问题就不存在了。
 */

import { JSDOM } from 'jsdom'

export const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', {
  url: 'http://127.0.0.1/',
})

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
