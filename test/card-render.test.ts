/**
 * 组件冒烟：在 jsdom 里渲染 Card 的三种相位（空草稿、就绪、请求失败）。
 * 只验证「渲染出正确结构」，交互细节由界面探针覆盖。
 */

import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

import { JSDOM } from 'jsdom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'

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
    {
      id: 'iterate-general',
      name: { zh: '通用迭代', en: 'General iterate' },
      mode: 'iterate',
      description: { zh: '通用迭代模板', en: 'General iterate template' },
      builtin: true,
      version: '1.0.0',
      variables: ['optimizedPrompt', 'direction'],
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

/** 反复让出事件循环直到条件成立（最多 50 次），不依赖固定的微任务次数。 */
async function waitFor(predicate: () => boolean, label: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return
    await act(async () => {
      await Promise.resolve()
    })
  }
  throw new Error(`等待超时：${label}`)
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

test('完成后可打开继续优化模态框，方向为空时确认禁用', async () => {
  stubFetch(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          requestId: 'r',
          templateId: 'user-basic',
          mode: 'user',
          model: 'm',
          text: '优化结果',
          durationMs: 1,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  )
  await mount('把这句话改得更礼貌')
  // 等模板列表加载完成，确保 iterate 模板进入可选项。
  await waitFor(
    () => document.querySelector('select option[value="user-basic"]') !== null,
    '模板列表加载',
  )
  const start = findButton('action.start')
  assert.ok(start !== undefined, '应有开始按钮')
  await act(async () => {
    start?.click()
  })

  // 进入 DONE：出现继续优化按钮。
  await waitFor(() => findButton('action.continueOptimize') !== undefined, '继续优化按钮')
  const continueButton = findButton('action.continueOptimize')
  assert.ok(continueButton !== undefined, 'DONE 应有继续优化按钮')

  await act(async () => {
    continueButton?.click()
  })

  // 模态框与方向输入框出现。
  assert.ok(document.querySelector('.dsh-po-modal') !== null, '应渲染继续优化模态框')
  assert.ok(
    document.body.textContent?.includes('iterate.templateValue') === true,
    '单一 iterate 模板应显示静态行',
  )
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')

  // 方向为空时确认禁用。
  const confirm = findButton('iterate.confirm')
  assert.ok(confirm !== undefined, '应有开始继续优化按钮')
  assert.equal(confirm?.disabled, true, '方向为空时应禁用确认')

  // 填入方向后确认可用。
  const proto = Object.getPrototypeOf(textarea) as object
  const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  assert.ok(typeof valueSetter === 'function', '应能拿到 textarea value setter')
  await act(async () => {
    valueSetter.call(textarea, '压缩到 3 条')
    Simulate.change(textarea)
  })
  assert.equal(findButton('iterate.confirm')?.disabled, false, '填入方向后应可确认')

  // Esc 只关闭模态框，不关闭卡片、不丢弃版本（规格 06 §14）。
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(document.querySelector('.dsh-po-modal'), null, 'Esc 应关闭模态框')
  assert.ok(document.querySelector('[data-dsh-po-card]') !== null, 'Esc 不应关闭卡片')
  assert.ok(findButton('action.continueOptimize') !== undefined, '版本应保留')
})

test('模态框方向超过 450 字符时显示计数', async () => {
  stubFetch(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          requestId: 'r',
          templateId: 'user-basic',
          mode: 'user',
          model: 'm',
          text: '优化结果',
          durationMs: 1,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  )
  await mount('把这句话改得更礼貌')
  await waitFor(
    () => document.querySelector('select option[value="user-basic"]') !== null,
    '模板列表加载',
  )
  await act(async () => {
    findButton('action.start')?.click()
  })
  await waitFor(() => findButton('action.continueOptimize') !== undefined, '继续优化按钮')
  await act(async () => {
    findButton('action.continueOptimize')?.click()
  })

  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  const proto = Object.getPrototypeOf(textarea) as object
  const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  assert.ok(typeof valueSetter === 'function', '应能拿到 textarea value setter')

  // 阈值内（恰好 450 字符）不显示计数。
  await act(async () => {
    valueSetter.call(textarea, 'a'.repeat(450))
    Simulate.change(textarea)
  })
  assert.equal(document.querySelector('.dsh-po-counter'), null, '450 字符时不应显示计数')

  // 超过阈值显示「已输入 N/500」计数。
  await act(async () => {
    valueSetter.call(textarea, 'a'.repeat(460))
    Simulate.change(textarea)
  })
  const counter = document.querySelector('.dsh-po-counter')
  assert.ok(counter !== null, '超过 450 字符应显示计数')
  assert.ok(
    counter?.textContent?.includes('direction.counter') === true,
    '计数应使用 direction.counter 文案',
  )
})
