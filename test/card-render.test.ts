/**
 * 组件冒烟：在 jsdom 里渲染 Card 的三种相位（空草稿、就绪、请求失败）。
 * 只验证「渲染出正确结构」，交互细节由界面探针覆盖。
 */

import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

import { JSDOM } from 'jsdom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { Card } from '../src/client/Card.tsx'
import type { InputState, Translate } from '../src/client/types.ts'

const dom = new JSDOM(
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
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/** 原样返回键名，断言只看结构与 data 属性，不看文案。 */
const t: Translate = (key) => key

const templatesBody = {
  version: '0.1.0',
  templates: [
    {
      id: 'user-basic',
      name: { zh: '基础', en: 'Basic' },
      mode: 'user',
      description: { zh: '基础模板', en: 'Basic template' },
      builtin: true,
      version: '1.0.0',
      variables: ['originalPrompt', 'direction'],
    },
  ],
  errors: [],
  templateDirExists: true,
}

const originalFetch = globalThis.fetch
const roots: Root[] = []

beforeEach(() => {
  document.body.innerHTML = '<div data-composer-card></div>'
})

after(() => {
  globalThis.fetch = originalFetch
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = '<div data-composer-card></div>'
})

function stubFetch(handler: () => Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.endsWith('/templates')) {
      return new Response(JSON.stringify(templatesBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return handler()
  }) as typeof fetch
}

function findButton(label: string) {
  return [...document.querySelectorAll('button')].find((button) => button.textContent === label)
}

async function mount(draft: string) {
  const anchor = document.querySelector<HTMLElement>('[data-composer-card]')
  if (anchor === null) throw new Error('缺少 data-composer-card 锚点')
  const state: InputState = { draft, draftRev: 1, phase: 'plain' }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const useInput = <S>(selector: (value: InputState) => S): S => selector(state)
  await act(async () => {
    root.render(
      createElement(Card, {
        anchor,
        useInput,
        inputActions: { setDraft: () => undefined, submit: () => undefined },
        t,
        initialDraft: draft,
        initialRev: 1,
        initialTemplateId: 'user-basic',
        maxInputChars: 20_000,
        streaming: true,
        countdownSeconds: 0,
        autoStart: false,
        onClose: () => undefined,
      }),
    )
  })
}

test('空草稿渲染空态且不出开始按钮', async () => {
  stubFetch(() => Promise.resolve(new Response('{}', { status: 200 })))
  await mount('')
  assert.ok(document.querySelector('[data-dsh-po-card]') !== null, '应渲染卡片')
  assert.ok(document.querySelector('.dsh-po-empty') !== null, '应渲染空态')
  assert.equal(findButton('action.start'), undefined)
})

test('就绪渲染原文预览并启用开始按钮', async () => {
  stubFetch(() => Promise.resolve(new Response('{}', { status: 200 })))
  await mount('把这句话改得更礼貌')
  assert.ok(document.body.textContent?.includes('state.ready') === true, '应显示就绪提示')
  assert.ok(document.body.textContent?.includes('state.empty') === false, '不应显示空草稿提示')
  const start = findButton('action.start')
  assert.ok(start !== undefined, '应有开始按钮')
  assert.equal(start?.disabled, false)
})

test('请求失败后渲染错误文案与重试按钮', async () => {
  stubFetch(() => Promise.reject(new Error('网络断了')))
  await mount('把这句话改得更礼貌')
  const start = findButton('action.start')
  assert.ok(start !== undefined, '应有开始按钮')
  await act(async () => {
    start?.click()
  })
  assert.ok(document.querySelector('.dsh-po-empty[role="alert"]') !== null, '应渲染错误块')
  assert.ok(document.querySelector('.dsh-po-error-text') !== null, '应渲染错误文案')
  assert.ok(findButton('action.retry') !== undefined, '应有重试按钮')
})
