/**
 * 设置表单的行为测试：在 jsdom 里挂载 `ConfigForm`，用假句柄驱动宿主快照。
 *
 * 覆盖的都是「改坏了会静默出错」的路径：非法输入不落库、无差异不发写操作、
 * 保存失败有提示、本地未保存编辑不被宿主快照冲掉、只读时不可编辑。
 * 文案走中文词典，断言看真实句子，顺带验证参数插值没丢。
 */

import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

// DOM 全局通常已由 `--import ./test/jsdom.ts` 预加载（此时这行是 no-op）；
// 保留它是为了直接 `node --test test/config-form.test.ts` 时也能拿到 DOM。
import './jsdom.ts'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'

import { ConfigForm, type TemplateListProvider } from '../src/client/ConfigForm.tsx'
import { fallbackTranslate } from '../src/client/locale.ts'
import type { ConfigFormHandle, ConfigFormSnapshot } from '../src/client/types.ts'
import type { TemplateSummary } from '../src/shared/api.ts'
import { CONFIG_DEFAULTS, type PromptOptimizerConfig } from '../src/shared/config.ts'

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

/** 固定模板清单：设置页下拉按 mode 分组，与卡片下拉同序（06-ui §9/§11）。 */
function tpl(
  id: string,
  zh: string,
  en: string,
  mode: TemplateSummary['mode'],
  builtin: boolean,
): TemplateSummary {
  return {
    id,
    name: { zh, en },
    description: { zh: '', en: '' },
    mode,
    builtin,
    version: '1.0.0',
    variables: [],
  }
}

const TEMPLATES: readonly TemplateSummary[] = [
  tpl('user-basic', '基础优化', 'Basic', 'user', true),
  tpl('user-custom', '自定义模板', 'Custom', 'user', false),
  tpl('system-json', '结构化输出', 'Structured', 'system', true),
  tpl('iterate-general', '通用迭代', 'Iterate', 'iterate', true),
]

async function mount(form: FakeForm, options: { readonly templates?: TemplateListProvider } = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(
      createElement(ConfigForm, {
        form,
        t: fallbackTranslate,
        templates: options.templates ?? (async () => TEMPLATES),
      }),
    )
  })
  // 清单是异步取的，等它落到 ready 后再断言下拉形态。
  await act(async () => {
    await Promise.resolve()
  })
  return container
}

function field(container: HTMLElement, key: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`#dsh-po-config-${key}`)
  if (element === null) throw new Error(`找不到字段 ${key}`)
  return element
}

// jsdom 的构造器不一定挂在 globalThis 上，按标签名判定比 `instanceof` 稳。
function input(container: HTMLElement, key: string): HTMLInputElement {
  const element = field(container, key)
  if (element.tagName !== 'INPUT') throw new Error(`字段 ${key} 不是输入框`)
  return element as HTMLInputElement
}

function select(container: HTMLElement, key: string): HTMLSelectElement {
  const element = field(container, key)
  if (element.tagName !== 'SELECT') throw new Error(`字段 ${key} 不是下拉`)
  return element as HTMLSelectElement
}

/** 数字字段的滑块；`#dsh-po-config-<key>` 给的是数字输入框，滑块只带类名。 */
function slider(container: HTMLElement, key: string): HTMLInputElement {
  const wrapper = field(container, key).closest('.dsh-po-config__number')
  const element = wrapper?.querySelector<HTMLInputElement>('input[type="range"]')
  if (element === null || element === undefined) throw new Error(`字段 ${key} 没有滑块`)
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

test('就绪时渲染全部 6 个字段并带当前值', async () => {
  const form = new FakeForm({
    value: { ...BASE, countdownSeconds: 9 },
  })
  const container = await mount(form)
  const keys = [
    'defaultTemplateId',
    'templateDir',
    'maxInputChars',
    'stream',
    'modelOverride',
    'countdownSeconds',
  ]
  for (const key of keys) {
    assert.ok(container.querySelector(`#dsh-po-config-${key}`) !== null, `缺少字段 ${key}`)
  }
  assert.equal(input(container, 'countdownSeconds').value, '9')
  assert.equal(input(container, 'maxInputChars').getAttribute('min'), '1000')
  assert.equal(input(container, 'maxInputChars').getAttribute('max'), '200000')
  assert.equal(container.querySelector('#dsh-po-config-autoStart'), null, '不应再渲染自动开始开关')
})

test('默认模板是下拉，按 user→system 分组且 iterate 不进选项', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  const element = select(container, 'defaultTemplateId')
  assert.equal(element.value, BASE.defaultTemplateId, '默认值取配置')

  const groups = [...element.querySelectorAll('optgroup')]
  assert.deepEqual(
    groups.map((group) => group.getAttribute('label')),
    [fallbackTranslate('template.group.user'), fallbackTranslate('template.group.system')],
    '分组顺序固定 user → system',
  )
  const ids = [...element.querySelectorAll('option')].map((option) => option.value)
  assert.deepEqual(
    ids,
    ['user-basic', 'user-custom', 'system-json'],
    '组内内置在前，iterate 不进选项',
  )
})

test('默认模板当前值不在清单内时补一个同值临时选项', async () => {
  const form = new FakeForm({ value: { ...BASE, defaultTemplateId: 'user-deleted' } })
  const container = await mount(form)
  const element = select(container, 'defaultTemplateId')
  assert.equal(element.value, 'user-deleted', '不静默丢值')
  assert.equal(element.querySelectorAll('option')[0]?.value, 'user-deleted', '临时项在最前')
})

test('清单为空时默认模板降级为文本输入并说明原因', async () => {
  const form = new FakeForm()
  const container = await mount(form, { templates: async () => [] })
  const element = input(container, 'defaultTemplateId')
  assert.equal(element.type, 'text', '降级为文本框')
  assert.equal(element.value, BASE.defaultTemplateId)
  const hint = container.querySelector('#dsh-po-config-defaultTemplateId-hint')?.textContent
  assert.equal(hint, fallbackTranslate('config.templateUnavailable'))
})

test('清单请求失败时同样降级为文本输入且仍可保存', async () => {
  const form = new FakeForm()
  const container = await mount(form, {
    templates: async () => {
      throw new Error('接口挂了')
    },
  })
  const element = input(container, 'defaultTemplateId')
  assert.equal(element.type, 'text')
  await act(async () => type(container, 'defaultTemplateId', 'user-custom'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 1, '降级后仍能保存')
  assert.deepEqual(form.calls[0]?.ops, [
    { op: 'set', path: ['defaultTemplateId'], value: 'user-custom' },
  ])
})

test('数字字段渲染滑块与数字输入框，两者共用同一草稿值', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  const range = slider(container, 'countdownSeconds')
  assert.equal(range.getAttribute('min'), '0')
  assert.equal(range.getAttribute('max'), '60')
  assert.equal(range.getAttribute('step'), '1')
  assert.equal(range.value, String(BASE.countdownSeconds))

  // 拖滑块 → 数字框同步
  await act(async () => {
    Simulate.change(range, { target: { value: '42' } } as never)
  })
  assert.equal(input(container, 'countdownSeconds').value, '42', '滑块改数字框')
  // 改数字框 → 滑块同步
  await act(async () => type(container, 'countdownSeconds', '7'))
  assert.equal(slider(container, 'countdownSeconds').value, '7', '数字框改滑块')
})

test('草稿越界时滑块钳到边界但不改写草稿，保存仍被拒', async () => {
  const form = new FakeForm()
  const container = await mount(form)
  await act(async () => type(container, 'maxInputChars', '5'))
  assert.equal(slider(container, 'maxInputChars').value, '1000', '滑块钳到下界')
  assert.equal(input(container, 'maxInputChars').value, '5', '草稿保留原输入')
  await click(saveButton(container))
  assert.equal(form.calls.length, 0, '越界不落库')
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
  await act(async () => input(container, 'stream').click())
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.ok(container.textContent?.includes(fallbackTranslate('config.failed')) === true)
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === false)
})

test('mutate 抛异常时同样提示失败', async () => {
  const form = new FakeForm()
  form.result = new Error('宿主断了')
  const container = await mount(form)
  await act(async () => input(container, 'stream').click())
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
