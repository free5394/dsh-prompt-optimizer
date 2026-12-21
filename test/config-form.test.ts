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

import {
  ConfigForm,
  type ModelListProvider,
  type TemplateListProvider,
} from '../src/client/ConfigForm.tsx'
import { fallbackTranslate } from '../src/client/locale.ts'
import type { ConfigFormHandle, ConfigFormSnapshot } from '../src/client/types.ts'
import type { ModelsResponse, SessionModel, TemplateSummary } from '../src/shared/api.ts'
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

/** 固定模型清单：按 provider 分组，reasoner 带两个推理等级，chat 没有等级。 */
const MODELS: ModelsResponse = {
  providers: [
    {
      id: 'deepseek-official',
      name: 'DeepSeek',
      models: [
        {
          id: 'deepseek-chat',
          name: 'DeepSeek Chat',
          reasoning: { efforts: [] },
        },
        {
          id: 'deepseek-reasoner',
          name: 'DeepSeek Reasoner',
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
            ],
            defaultEffort: 'high',
          },
        },
      ],
    },
    {
      id: 'magpie',
      name: 'Magpie',
      models: [{ id: 'auto', name: 'Auto', reasoning: { efforts: [] } }],
    },
  ],
  failures: [],
}

interface MountOptions {
  readonly templates?: TemplateListProvider
  readonly models?: ModelListProvider
  readonly currentModel?: () => SessionModel | undefined
}

async function mount(form: FakeForm, options: MountOptions = {}) {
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
        models: options.models ?? (async () => MODELS),
        currentModel: options.currentModel,
      }),
    )
  })
  // 清单是异步取的，等它落到 ready 后再断言下拉形态。
  await act(async () => {
    await Promise.resolve()
  })
  return container
}

/** 建一个默认的 FakeForm 并挂载，返回两者（原来手写的两步先 FakeForm 再 mount）。 */
async function mountForm(): Promise<{ form: FakeForm; container: HTMLElement }> {
  const form = new FakeForm()
  const container = await mount(form)
  return { form, container }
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
    value: { ...BASE, maxInputChars: 25_000 },
  })
  const container = await mount(form)
  const keys = [
    'defaultTemplateId',
    'templateDir',
    'maxInputChars',
    'stream',
    'modelOverride',
    'reasoningEffort',
  ]
  for (const key of keys) {
    assert.ok(container.querySelector(`#dsh-po-config-${key}`) !== null, `缺少字段 ${key}`)
  }
  assert.equal(
    container.querySelector('#dsh-po-config-countdownSeconds'),
    null,
    '倒计时字段已移除，不应再渲染',
  )
  assert.equal(
    container.querySelectorAll('.dsh-po-config__field').length,
    6,
    '设置页只渲染 6 个字段',
  )
  assert.equal(input(container, 'maxInputChars').value, '25000')
  assert.equal(input(container, 'maxInputChars').getAttribute('min'), '1000')
  assert.equal(input(container, 'maxInputChars').getAttribute('max'), '200000')
  assert.equal(container.querySelector('#dsh-po-config-autoStart'), null, '不应再渲染自动开始开关')
})

test('默认模板是下拉，按 user→system 分组且 iterate 不进选项', async () => {
  const { container } = await mountForm()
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

test('数字字段只渲染数字输入框（无滑块），键入更新草稿', async () => {
  const { container } = await mountForm()
  const number = input(container, 'maxInputChars')
  assert.equal(number.type, 'number', '只剩数字输入框')
  assert.equal(number.getAttribute('min'), '1000')
  assert.equal(number.getAttribute('max'), '200000')
  assert.equal(number.getAttribute('step'), '1')
  assert.equal(
    number.closest('.dsh-po-config__field')?.querySelector('input[type="range"]'),
    null,
    '数字字段不应再有滑块',
  )
  assert.equal(number.value, String(BASE.maxInputChars), '显示当前草稿值')

  await act(async () => type(container, 'maxInputChars', '7000'))
  assert.equal(input(container, 'maxInputChars').value, '7000', '键入更新草稿')
})

test('草稿越界时数字框保留原输入，保存仍被拒', async () => {
  const { form, container } = await mountForm()
  await act(async () => type(container, 'maxInputChars', '5'))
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
  const { form, container } = await mountForm()
  await act(async () => type(container, 'maxInputChars', '5'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0, '非法输入不应发出写操作')
  const message = container.querySelector('.dsh-po-config__error')?.textContent ?? ''
  assert.ok(message.includes('1000'), `提示应带下界，实际：${message}`)
  assert.ok(message.includes('200000'), `提示应带上界，实际：${message}`)
})

test('数字清空时按必填拒绝', async () => {
  const { form, container } = await mountForm()
  await act(async () => type(container, 'maxInputChars', ''))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0)
  const message = container.querySelector('.dsh-po-config__error')?.textContent ?? ''
  assert.ok(message.includes(fallbackTranslate('config.field.maxInputChars')))
})

test('模型写法不合法时拒绝保存', async () => {
  const form = new FakeForm()
  const container = await mount(form, {
    models: async () => ({ providers: [], failures: [] }),
  })
  await act(async () => type(container, 'modelOverride', 'no-slash'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 0)
  assert.equal(
    container.querySelector('.dsh-po-config__error')?.textContent,
    fallbackTranslate('config.invalidModel'),
  )
})

test('模型下拉首项跟随主会话默认并显示当前模型，等级置灰', async () => {
  const form = new FakeForm()
  const container = await mount(form, {
    currentModel: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
  })
  const model = select(container, 'modelOverride')
  assert.equal(model.value, '', '默认选中跟随主会话默认')
  assert.equal(
    model.querySelector('option')?.textContent,
    '跟随主会话默认（当前：deepseek-official/deepseek-chat）',
  )
  const groups = [...model.querySelectorAll('optgroup')]
  assert.deepEqual(
    groups.map((group) => group.getAttribute('label')),
    ['DeepSeek', 'Magpie'],
    '按 provider 分组',
  )
  assert.deepEqual(
    [...model.querySelectorAll('option')].map((option) => option.value),
    ['', 'deepseek-official/deepseek-chat', 'deepseek-official/deepseek-reasoner', 'magpie/auto'],
    '选项值统一为 provider/model',
  )
  const effort = select(container, 'reasoningEffort')
  assert.equal(effort.disabled, true, '未指定具体模型时等级置灰')
  assert.equal(effort.value, '')
  assert.equal(effort.querySelector('option')?.textContent, '模型默认')
})

test('模型与等级同排一格，等级紧跟模型', async () => {
  const { container } = await mountForm()
  const row = container.querySelector('.dsh-po-config__model-row')
  assert.ok(row !== null, '模型与等级应同在一个模型行容器里')
  assert.equal(row.querySelectorAll('.dsh-po-config__field').length, 2, '模型行包含模型与等级两格')
  const controls = [...row.querySelectorAll('select')].map((element) => element.id)
  assert.deepEqual(
    controls,
    ['dsh-po-config-modelOverride', 'dsh-po-config-reasoningEffort'],
    '等级控件紧随模型控件',
  )
})

test('选模型与等级后保存 provider/model 与 reasoningEffort', async () => {
  const { form, container } = await mountForm()
  const model = select(container, 'modelOverride')
  await act(async () => {
    Simulate.change(model, { target: { value: 'deepseek-official/deepseek-reasoner' } } as never)
  })
  const effort = select(container, 'reasoningEffort')
  assert.equal(effort.disabled, false, '选中带等级的模型后等级可选')
  assert.deepEqual(
    [...effort.querySelectorAll('option')].map((option) => option.value),
    ['', 'low', 'high'],
    '等级选项来自该模型 reasoning.efforts',
  )
  await act(async () => {
    Simulate.change(effort, { target: { value: 'high' } } as never)
  })
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.deepEqual(form.calls[0]?.ops, [
    { op: 'set', path: ['modelOverride'], value: 'deepseek-official/deepseek-reasoner' },
    { op: 'set', path: ['reasoningEffort'], value: 'high' },
  ])
})

test('切回跟随主会话默认后清空等级并禁用等级控件', async () => {
  const form = new FakeForm({
    value: {
      ...BASE,
      modelOverride: 'deepseek-official/deepseek-reasoner',
      reasoningEffort: 'high',
    },
  })
  const container = await mount(form)
  const model = select(container, 'modelOverride')
  assert.equal(model.value, 'deepseek-official/deepseek-reasoner')
  assert.equal(select(container, 'reasoningEffort').value, 'high')
  await act(async () => {
    Simulate.change(model, { target: { value: '' } } as never)
  })
  const effort = select(container, 'reasoningEffort')
  assert.equal(effort.disabled, true)
  assert.equal(effort.value, '')
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.deepEqual(form.calls[0]?.ops, [
    { op: 'unset', path: ['modelOverride'] },
    { op: 'unset', path: ['reasoningEffort'] },
  ])
})

test('切到没有等级的模型时清掉原等级并提示不可用', async () => {
  const form = new FakeForm({
    value: {
      ...BASE,
      modelOverride: 'deepseek-official/deepseek-reasoner',
      reasoningEffort: 'high',
    },
  })
  const container = await mount(form)
  const model = select(container, 'modelOverride')
  await act(async () => {
    Simulate.change(model, { target: { value: 'deepseek-official/deepseek-chat' } } as never)
  })
  const effort = select(container, 'reasoningEffort')
  assert.equal(effort.disabled, true, '该模型没有等级时置灰')
  assert.equal(effort.value, '', '新模型不支持的等级应被清掉')
  assert.ok(
    container.textContent?.includes(fallbackTranslate('config.effort.unavailable')) === true,
    '字段说明提示该模型没有可选等级',
  )
})

test('模型清单加载中显示禁用下拉', async () => {
  const form = new FakeForm()
  const container = await mount(form, { models: () => new Promise<ModelsResponse>(() => {}) })
  const model = container.querySelector<HTMLSelectElement>('#dsh-po-config-modelOverride')
  assert.ok(model !== null && model.tagName === 'SELECT', '加载中应是下拉而不是文本框')
  assert.equal(model.disabled, true)
  assert.equal(model.querySelector('option')?.textContent, '正在加载模型清单…')
  // 加载态同样给两个控件：只渲染一个会让表单在加载完成前后跳版（06-ui §7）。
  const effort = container.querySelector<HTMLSelectElement>('#dsh-po-config-reasoningEffort')
  assert.ok(effort !== null && effort.tagName === 'SELECT', '加载中等级也应是下拉')
  assert.equal(effort.disabled, true)
  assert.equal(effort.querySelector('option')?.textContent, '正在加载模型清单…')
})

test('模型清单为空时降级文本框并隐藏等级控件', async () => {
  const form = new FakeForm()
  const container = await mount(form, {
    models: async () => ({ providers: [], failures: [{ id: 'listProviders', message: '无' }] }),
  })
  const model = input(container, 'modelOverride')
  assert.equal(model.disabled, false)
  assert.ok(
    container.textContent?.includes(fallbackTranslate('config.modelUnavailable')) === true,
    '降级说明可见',
  )
  assert.equal(container.querySelector('#dsh-po-config-reasoningEffort'), null, '降级时隐藏等级')
})

test('没有改动时不发写操作但提示已保存', async () => {
  const { form, container } = await mountForm()
  await click(saveButton(container))
  assert.equal(form.calls.length, 0, '无差异不应调用 mutate')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === true)
})

test('只提交有差异的字段，成功后就地更新草稿', async () => {
  const { form, container } = await mountForm()
  await act(async () => type(container, 'maxInputChars', '12000'))
  await click(saveButton(container))
  assert.equal(form.calls.length, 1)
  assert.deepEqual(form.calls[0]?.ops, [{ op: 'set', path: ['maxInputChars'], value: 12_000 }])
  assert.equal(form.calls[0]?.revision, 1, '应带当前 revision 做乐观锁')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.saved')) === true)

  // 宿主回推自己写入的值：不应判成冲突。
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, maxInputChars: 12_000 } })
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
  const { form, container } = await mountForm()
  await act(async () => type(container, 'maxInputChars', '12000'))
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, maxInputChars: 3000 } })
  })
  assert.equal(input(container, 'maxInputChars').value, '12000', '本地编辑应保留')
  assert.ok(
    container.textContent?.includes(fallbackTranslate('config.conflict')) === true,
    '应提示冲突',
  )
})

test('本地无修改时跟随宿主新值', async () => {
  const { form, container } = await mountForm()
  await act(async () => {
    form.push({ revision: 2, value: { ...BASE, maxInputChars: 30_000 } })
  })
  assert.equal(input(container, 'maxInputChars').value, '30000')
  assert.ok(container.textContent?.includes(fallbackTranslate('config.conflict')) === false)
})
