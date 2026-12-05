/**
 * 设置表单的行为测试：在 jsdom 里挂载 `ConfigForm`，用假句柄驱动宿主快照。
 *
 * 覆盖的都是「改坏了会静默出错」的路径：非法输入不落库、无差异不发写操作、
 * 保存失败有提示、本地未保存编辑不被宿主快照冲掉、只读时不可编辑。
 * 文案走中文词典，断言看真实句子，顺带验证参数插值没丢。
 */

import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

import { JSDOM } from 'jsdom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'

import { ConfigForm } from '../src/client/ConfigForm.tsx'
import { fallbackTranslate } from '../src/client/locale.ts'
import type { ConfigFormHandle, ConfigFormSnapshot } from '../src/client/types.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'

const dom = new JSDOM('<!doctype html><html lang="zh-CN"><body></body></html>', {
  url: 'http://127.0.0.1/',
})

Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
})
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const BASE: PromptOptimizerConfig = { ...CONFIG_DEFAULTS }

/** 可被测试推动的假宿主句柄。 */
class FakeForm implements ConfigFormHandle<PromptOptimizerConfig> {
  private snapshot: ConfigFormSnapshot<PromptOptimizerConfig>
  private listeners = new Set<() => void>()
  readonly calls: { ops: readonly unknown[]; revision: number | undefined }[] = []
  result: boolean | Error = true

  constructor(overrides: Partial<ConfigFormSnapshot<PromptOptimizerConfig>> = {}) {
    this.snapshot = {
      status: 'ready',
      value: { ...BASE },
      base: { ...BASE },
      user: undefined,
      revision: 1,
      writable: true,
      ...overrides,
    }
  }

  getSnapshot(): ConfigFormSnapshot<PromptOptimizerConfig> {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async mutate(
    ops: readonly { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[],
    revision?: number,
  ): Promise<boolean> {
    this.calls.push({ ops, revision })
    if (this.result instanceof Error) throw this.result
    return this.result
  }

  /** 模拟宿主回推新快照。 */
  push(patch: Partial<ConfigFormSnapshot<PromptOptimizerConfig>>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }
}

const roots: Root[] = []

beforeEach(() => {
  document.body.innerHTML = '<div id="host"></div>'
})

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = '<div id="host"></div>'
})

after(() => {
  document.body.innerHTML = ''
})

async function mount(form: FakeForm) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ConfigForm, { form, t: fallbackTranslate }))
  })
  return container
}

function input(container: HTMLElement, key: string): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>(`#dsh-po-config-${key}`)
  if (element === null) throw new Error(`找不到字段 ${key}`)
  return element
}

function saveButton(container: HTMLElement): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>('.dsh-po-config__save')
  if (button === null) throw new Error('找不到保存按钮')
  return button
}

/**
 * React 受控输入要用 `Simulate.change` 驱动。
 *
 * 手写「原生 setter + dispatch input」在 jsdom 里不触发 React 18 的 `onChange`：
 * React 的值追踪器在派发前已经把节点值当成当前值，判定为「没变」并吞掉事件。
 */
function type(container: HTMLElement, key: string, value: string): void {
  Simulate.change(input(container, key), { target: { value } } as never)
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click()
  })
}

test('宿主不可用时显示不可用提示', async () => {
  const form = new FakeForm({ status: 'unavailable', value: undefined, writable: false })
  const container = await mount(form)
  assert.equal(container.textContent, fallbackTranslate('config.unavailable'), '应只显示不可用提示')
})

test('加载中显示加载提示', async () => {
  const form = new FakeForm({ status: 'loading', value: undefined })
  const container = await mount(form)
  assert.equal(container.textContent, fallbackTranslate('config.loading'))
})

test('就绪时渲染全部 7 个字段并带当前值', async () => {
  const form = new FakeForm({
    value: { ...BASE, countdownSeconds: 9, autoStart: false },
  })
  const container = await mount(form)
  const keys = [
    'defaultTemplateId',
    'templateDir',
    'maxInputChars',
    'stream',
    'modelOverride',
    'countdownSeconds',
    'autoStart',
  ]
  for (const key of keys) {
    assert.ok(container.querySelector(`#dsh-po-config-${key}`) !== null, `缺少字段 ${key}`)
  }
  assert.equal(input(container, 'countdownSeconds').value, '9')
  assert.equal(input(container, 'autoStart').checked, false)
  assert.equal(input(container, 'maxInputChars').getAttribute('min'), '1000')
  assert.equal(input(container, 'maxInputChars').getAttribute('max'), '200000')
})

test('只读快照禁用全部输入与保存按钮', async () => {
  const form = new FakeForm({ writable: false })
  const container = await mount(form)
  assert.equal(input(container, 'maxInputChars').disabled, true)
  assert.equal(saveButton(container).disabled, true)
  assert.ok(container.textContent?.includes(fallbackTranslate('config.readonly')) === true)
})

test('数字越界时拒绝保存且不调用 mutate', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'maxInputChars', '5'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0, '非法输入不应发出写操作')
  const message = container.querySelector('.dsh-po-config__error')?.textContent ?? ''
  assert.ok(message.includes('1000'), `提示应带下界，实际：${message}`)
  assert.ok(message.includes('200000'), `提示应带上界，实际：${message}`)
})

test('数字清空时按必填拒绝', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'countdownSeconds', ''))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0)
  const message = container.querySelector('.dsh-po-config__error')?.textContent ?? ''
  assert.ok(message.includes(fallbackTranslate('config.field.countdownSeconds')))
})

test('模型写法不合法时拒绝保存', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'modelOverride', 'no-slash'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0)
  assert.equal(
    container.querySelector('.dsh-po-config__error')?.textContent,
    fallbackTranslate('config.invalidModel'),
  )
})

test('没有改动时不发写操作但提示已保存', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await click(saveButton(container))
  assert.equal(form.calls.length, 0, '无差异不应调用 mutate')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === true)
})

test('只提交有差异的字段，成功后就地更新草稿', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'countdownSeconds', '12'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.deepEqual(form.calls[0]?.ops, [{ op: 'set', path: ['countdownSeconds'], value: 12 }])
  assert.equal(form.calls[0]?.revision, 1, '应带当前 revision 做乐观锁')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === true)

  // 宿主回推自己写入的值：不应判成冲突。
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, countdownSeconds: 12 } })
  })
  assert.ok(
    container.textContent?.includes(fallbackTranslate('config.conflict')) === false,
    '自己写入引起的快照不应判冲突',
  )
})

test('mutate 返回 false 时提示保存失败', async () => {
  const form = new FakeForm()
  form.result = false
  const container = await mount(form)
  await act(async () => input(container, 'autoStart').click())
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.ok(container.textContent?.includes(fallbackTranslate('config.failed')) === true)
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === false)
})

test('mutate 抛异常时同样提示失败', async () => {
  const form = new FakeForm()
  form.result = new Error('宿主断了')
  const container = await mount(form)
  await act(async () => input(container, 'autoStart').click())
  await click(saveButton(container))
  assert.ok(container.textContent?.includes(fallbackTranslate('config.failed')) === true)
})

test('本地有未保存编辑时宿主新值不覆盖草稿，改为提示冲突', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'countdownSeconds', '20'))
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, countdownSeconds: 3 } })
  })
  assert.equal(input(container, 'countdownSeconds').value, '20', '本地编辑应保留')
  assert.ok(
    container.textContent?.includes(fallbackTranslate('config.conflict')) === true,
    '应提示冲突',
  )
})

test('本地无修改时跟随宿主新值', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, countdownSeconds: 30 } })
  })
  assert.equal(input(container, 'countdownSeconds').value, '30')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.conflict')) === false)
})
