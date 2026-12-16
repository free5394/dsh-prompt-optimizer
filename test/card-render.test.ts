/**
 * 组件冒烟：在 jsdom 里渲染 Card，覆盖空态、倒计时、运行、失败与 DONE 的
 * 结构。只验证「渲染出正确结构」与关键交互，细节由界面探针覆盖。
 *
 * 打开卡片即进入优化流程（首次打开按 countdownSeconds 倒计时或立即开始），
 * 所以测试通过「首次打开自动建组」进入 DONE，而不是先点开始。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, beforeEach, test } from 'node:test'

// DOM 全局由 `--import ./test/jsdom.ts` 预加载，先于 react-dom 求值；
// 这里只取 dom 句柄，用来设置 confirm 与读 window。
import { dom } from './jsdom.ts'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Simulate } from 'react-dom/test-utils'

import { Card, type CardProps } from '../src/client/Card.tsx'
import { EntryButton } from '../src/client/EntryButton.tsx'
import { ResultActions } from '../src/client/ResultActions.tsx'
import { STYLES } from '../src/client/styles.ts'
import type {
  InputActions,
  InputState,
  SnapshotSelectorHook,
  Translate,
} from '../src/client/types.ts'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

/** 原样返回键名，断言只看结构与 data 属性，不看文案。 */
const t: Translate = (key) => key

/** 真实中文文案，用来校验带参数文案的插值（如 `result.currentGroup` 的 `{n}`）。 */
const zhMessages = JSON.parse(
  readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'),
) as Record<string, string>

/**
 * 取真实中文文案：词典读不到就断言失败，不回落键名。
 * 只断言键名只能证明「属性里存了键」，值被改歪照样绿；
 * 但这条只挡得住组件里硬编码文案的漂移——词典自身被改值时，
 * 渲染与期望读的是同一份值，断言仍会相等，那一半由 `check-locale-keys` 的 §7 对照负责。
 */
const zhText = (key: keyof typeof zhMessages): string => {
  const value = zhMessages[key]
  assert.ok(typeof value === 'string', `locale/zh.json 缺少 ${key}`)
  return value
}

const tZh: Translate = (key, params) => {
  const template = zhText(key) ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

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

function stubFetch(handler: (init?: RequestInit) => Promise<Response>) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    let url: string
    if (typeof input === 'string') url = input
    else if (input instanceof URL) url = input.href
    else url = input.url
    if (url.endsWith('/templates')) {
      return new Response(JSON.stringify(templatesBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return handler(init)
  }) as typeof fetch
}

function findButton(label: string) {
  return [...document.querySelectorAll('button')].find((button) => button.textContent === label)
}

/** 底部按钮区的按钮文案（按 DOM 顺序）。 */
function footerLabels(): string[] {
  const footer = document.querySelector('.dsh-po-card__footer')
  return footer === null
    ? []
    : [...footer.querySelectorAll('button')].map((button) => button.textContent ?? '')
}

/** AC-51：卡片底部任何状态都不出现【关闭】。 */
function assertNoFooterClose(label: string) {
  assert.equal(footerLabels().includes('action.close'), false, `${label}：底部不应出现关闭按钮`)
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

/** 覆盖 window.confirm，返回收到的提示文案。 */
function stubConfirm(answer: boolean): string[] {
  const calls: string[] = []
  dom.window.confirm = (message?: string) => {
    calls.push(message ?? '')
    return answer
  }
  return calls
}

/** 覆盖 navigator.clipboard，返回写入记录与还原函数。 */
function stubClipboard(): { readonly writes: string[]; readonly restore: () => void } {
  const writes: string[] = []
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        writeText: (text: string) => {
          writes.push(text)
          return Promise.resolve()
        },
      },
    },
    configurable: true,
  })
  return {
    writes,
    restore: () => {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'navigator')
      else Object.defineProperty(globalThis, 'navigator', descriptor)
    },
  }
}

interface MountOptions {
  /** 当前草稿版本号；与 initialRev 不同即代表打开后改动过。 */
  readonly draftRev?: number
  /** 留空表示宿主没有提供写回能力。 */
  readonly setDraft?: (text: string) => void
  /** 让 stub 像真实宿主一样：写回后同步草稿文本并递增版本号。 */
  readonly syncDraft?: boolean
  /** 覆盖翻译函数；默认用键名，传 tZh 可校验真实文案与插值。 */
  readonly t?: Translate
  /** 覆盖首次打开倒计时秒数；默认 0（立即开始）。 */
  readonly countdownSeconds?: number
  /** 关闭卡片时的回调；用于断言关闭路径被触发。 */
  readonly onClose?: () => void
}

async function mount(draft: string, extra: MountOptions = {}) {
  const anchor = document.querySelector<HTMLElement>('[data-composer-card]')
  if (anchor === null) throw new Error('缺少 data-composer-card 锚点')
  const live = { draft, draftRev: extra.draftRev ?? 1 }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const useInput = <S>(selector: (value: InputState) => S): S =>
    selector({ draft: live.draft, draftRev: live.draftRev, phase: 'plain' })
  const writeDraft = (text: string) => {
    extra.setDraft?.(text)
    if (extra.syncDraft === true) {
      live.draft = text
      live.draftRev += 1
    }
  }
  // 未传 setDraft 表示宿主有能力（测试里是 noop）；显式传 undefined 才是「无写回能力」。
  const hasWriteback = !('setDraft' in extra) || typeof extra.setDraft === 'function'
  const inputActions = {
    setDraft: hasWriteback ? writeDraft : undefined,
    submit: () => undefined,
  }
  await act(async () => {
    root.render(
      createElement(Card, {
        anchor,
        useInput,
        inputActions: inputActions as unknown as CardProps['inputActions'],
        t: extra.t ?? t,
        initialDraft: draft,
        initialRev: 1,
        initialTemplateId: 'user-basic',
        maxInputChars: 20_000,
        streaming: true,
        countdownSeconds: extra.countdownSeconds ?? 0,
        onClose: extra.onClose ?? (() => undefined),
      }),
    )
  })
}

/** 首次打开自动建组：等第一个优化组完成（出现「继续优化」按钮）。 */
async function waitDone(translate: Translate = t, label = '完成') {
  await waitFor(() => findButton(translate('action.continueOptimize')) !== undefined, label)
}

/**
 * 让卡片走到 DONE：非流式请求一次性返回结果。
 *
 * 内部会重装 fetch 桩（`stubFetch(...)`），调用前设好的自定义桩一律被覆盖——要验证失败或
 * 错误分支，自己 `stubFetch(...)` 再 `mount()`，别用这个函数。`waitDone()` 只认 DONE 的
 * 「继续优化」按钮，ERROR 态渲染的是 `action.start`，拿它等错误分支会超时。
 */
async function mountDone(draft: string, extra: MountOptions = {}, result = '优化后的提示词') {
  stubFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ requestId: 'req_1', text: result, durationMs: 12 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )
  await mount(draft, extra)
  await waitDone(extra.t ?? t)
}

/**
 * 当前结果区文本：DONE 默认「结果」视图是只读 `pre`，切「原文」后是 `textarea`，两者共用文本。
 */
function readResultText(): string {
  const node = document.querySelector<HTMLElement>('[data-dsh-po-result]')
  if (node === null) return ''
  return node.tagName === 'TEXTAREA'
    ? (node as HTMLTextAreaElement).value
    : (node.textContent ?? '')
}

/** 切到「原文」可编辑视图（t16 起默认「结果」只读），返回 textarea。 */
async function openDraftView(): Promise<HTMLTextAreaElement> {
  const tab = document.querySelector<HTMLButtonElement>('#dsh-po-result-tab-edit')
  assert.ok(tab !== null, '应有「原文」分段控件')
  await act(async () => tab.click())
  await waitFor(
    () => document.querySelector('textarea[data-dsh-po-result]') !== null,
    '原文可编辑态',
  )
  const area = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.ok(area !== null, '「原文」视图应为可编辑 textarea')
  return area
}

test('倒计时期间只有停止，停止后回到开始优化', async () => {
  stubFetch(() => new Promise<Response>(() => undefined))
  await mount('把这句话改得更礼貌', { countdownSeconds: 60 })
  await waitFor(() => document.querySelector('.dsh-po-countdown') !== null, '倒计时')
  assert.equal(findButton('action.start'), undefined, '倒计时中不应出现开始优化')
  assert.equal(findButton('action.startNow'), undefined, '不应再有立即开始')
  const stop = findButton('action.stop')
  assert.ok(stop !== undefined, '倒计时期底部应只有停止')
  await act(async () => {
    stop?.click()
  })
  await waitFor(() => findButton('action.start') !== undefined, '停止后出现开始优化')
  assert.ok(document.body.textContent?.includes('state.ready') === true, '应回到就绪提示')
})

test('倒计时在后台超时：回前台转可开始，不补发请求', async () => {
  const realNow = Date.now
  let offset = 0
  Date.now = () => realNow() + offset
  const requests: string[] = []
  try {
    stubFetch(() => {
      requests.push('optimize')
      return new Promise<Response>(() => undefined)
    })
    await mount('把这句话改得更礼貌', { countdownSeconds: 60 })
    await waitFor(() => document.querySelector('.dsh-po-countdown') !== null, '倒计时')
    // 后台节流（requirements §9.5.1）：回前台时已过截止时间，不补发请求，转 READY。
    offset = 61_000
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
    await act(async () => {
      document.dispatchEvent(new dom.window.Event('visibilitychange'))
    })
    await waitFor(() => findButton('action.start') !== undefined, '回前台转可开始')
    assert.equal(findButton('action.stop'), undefined, '不应继续倒计时')
    assert.ok(document.body.textContent?.includes('state.ready') === true, '应回到就绪提示')
    assert.equal(requests.length, 0, '后台超时不应补发请求')
  } finally {
    Date.now = realNow
    // 删掉自有 getter 后回落到 jsdom 原型的 'visible'，无需另存 descriptor 再回写。
    Reflect.deleteProperty(document, 'visibilityState')
  }
})

test('生成中标题带组号，来自真实中文文案', async () => {
  // 请求永不完成，卡片停在 RUNNING，用来校验 runningGroup 的 {n} 是否真的插值（06 §3：标题只含组号）。
  stubFetch(() => new Promise<Response>(() => undefined))
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitFor(() => document.querySelector('[data-dsh-po-opt-gname]') !== null, '生成中标题')
  const title = document.querySelector('[data-dsh-po-opt-gname]')
  assert.equal(
    title?.textContent?.trim(),
    tZh('result.currentGroup', { n: 1 }),
    `实际标题：${title?.textContent ?? ''}`,
  )
  // 运行期状态文案只在结果区下方那一处状态位里，标题不再带「生成中」。
  const statuses = document.querySelectorAll('[data-dsh-po-status="running"]')
  assert.equal(statuses.length, 1, '运行期状态位只有一处')
  assert.equal(statuses[0]?.textContent?.trim(), tZh('state.waiting'), '尚无内容时显示等待响应')
  assert.equal(findButton(tZh('action.start')), undefined, '运行中不应出现开始优化')
  assert.ok(findButton(tZh('action.stop')) !== undefined, '运行中应只有停止')
  // 运行期三区（06 §3/§4）：优化区有区域头「优化工作区」，默认展开并锁定（不改写折叠态，D1）。
  const optRegion = document.querySelector('[data-dsh-po-opt-region]')
  assert.ok(optRegion !== null, '运行期应渲染优化工作区')
  const optDetails = optRegion.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.ok(optDetails !== null, '运行期优化区应是 details 外壳')
  assert.equal(optDetails.open, true, '运行期 open 与 DONE 一致（默认展开，不强制翻转）')
  assert.equal(
    optDetails.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('result.optimizeRegion'),
    '运行期区域头为「优化工作区」',
  )
  assert.equal(
    optDetails.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期优化区 summary 锁定',
  )
  assert.equal(
    document.querySelector('details[data-dsh-po-original] summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期原始区 summary 锁定',
  )
  // 跨相位同构（R2）：运行期同样落在外层 compare 容器里，原始块只渲染一份。
  const compare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(compare !== null, '运行期应渲染跨相位共用的 compare 容器')
  assert.equal(
    compare.querySelectorAll('[data-dsh-po-original]').length,
    1,
    '运行期 compare 内只有一个原始块',
  )
  assert.equal(compare.contains(optRegion), true, '运行期优化区在 compare 容器内')
  assert.equal(
    optRegion.classList.contains('dsh-po-compare__result'),
    true,
    '运行期优化区带 dsh-po-compare__result 类名',
  )
  // 跨相位同构（R4/D5）：常驻底部信息行；运行期放状态位，不渲染动作行。
  const foot = optRegion.querySelector('[data-dsh-po-opt-foot]')
  assert.ok(foot !== null, '运行期应有常驻底部信息行 data-dsh-po-opt-foot')
  assert.ok(
    foot.querySelector('[data-dsh-po-status="running"]') !== null,
    '运行期状态位在底部信息行内',
  )
  assert.equal(
    foot.querySelector('[data-dsh-po-actions]'),
    null,
    '运行期底部信息行渲染状态位，不渲染动作行',
  )
  const optRegionButtons = [...optRegion.querySelectorAll('button')]
  assert.ok(optRegionButtons.length > 0, '运行期优化区应有分段按钮（防真空通过）')
  assert.equal(
    optRegionButtons.every((button) => button.disabled),
    true,
    '运行期优化区内的分段按钮全部禁用',
  )
  assert.equal(
    document.querySelectorAll('[data-dsh-po-opt-region] [data-dsh-po-action]').length,
    0,
    '运行期不渲染结果动作按钮',
  )
  // 锁定态点击摘要不改变展开态（jsdom 的 details toggle 是异步任务，等一拍再断言）。
  await act(async () => {
    optDetails.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  assert.equal(optDetails.open, true, '锁定态点击优化区摘要不收起')
  // 首组运行期尚无历史版本：历史区不渲染（「无历史不显示」的负向口径，06 §4）。
  assert.equal(document.querySelector('#dsh-po-history'), null, '首组运行期不显示历史区（无历史）')
})

test('请求失败后渲染错误文案与开始优化按钮', async () => {
  stubFetch(() => Promise.reject(new Error('网络断了')))
  await mount('把这句话改得更礼貌')
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  assert.ok(document.querySelector('.dsh-po-error-text') !== null, '应渲染错误文案')
  assert.ok(findButton('action.start') !== undefined, '应有开始优化按钮')
  assert.equal(findButton('action.retry'), undefined, '不再有重试按钮')
})

test('无主区「优化方向」输入；原始区默认折叠、可展开、只读', async () => {
  const draft = '第一行\n\n  缩进行\n末行'
  await mountDone(draft)
  assert.equal(document.querySelector('#dsh-po-direction'), null, '主区不应再有方向输入')
  const original = document.querySelector<HTMLDetailsElement>('details.dsh-po-original')
  assert.ok(original !== null, '原始区应是可折叠控件并常驻')
  assert.equal(original.open, false, '原始区默认折叠')
  const pre = original.querySelector('pre.dsh-po-preview--original')
  assert.equal(pre?.textContent, draft, '原始区应保留空白与换行、不截断')
  assert.equal(pre?.getAttribute('contenteditable'), null, '原始区只读')
  // jsdom 不级联样式表，单层滚动（t16）改为核对注入样式表的规则本身。
  assert.doesNotMatch(
    STYLES,
    /\.dsh-po-preview--original\s*\{[^}]*max-height:/,
    '原始区不再限高（单层滚动）',
  )
  assert.doesNotMatch(STYLES, /\.dsh-po-preview\s*\{[^}]*overflow:\s*auto/, '原始区不再内部滚动')
  await act(async () => {
    original.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(original.open, true, '点摘要后展开')
  assert.equal(pre?.textContent, draft, '展开后内容仍完整不截断')
})

test('新建组请求体不再携带 direction', async () => {
  const bodies: string[] = []
  stubFetch((init) => {
    bodies.push(String(init?.body ?? ''))
    return Promise.resolve(
      new Response(
        JSON.stringify({
          requestId: 'r1',
          text: '结果',
          templateId: 'user-basic',
          mode: 'user',
          durationMs: 1,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  await mount('把这句话改得更礼貌')
  await waitDone()
  const start = findButton('action.optimize')
  assert.ok(start !== undefined, '应有优化按钮')
  await act(async () => {
    start.click()
  })
  await waitFor(() => bodies.length >= 2, '第二次请求发出')
  const payload = JSON.parse(bodies[bodies.length - 1] ?? '{}') as { direction?: string }
  assert.equal(payload.direction, undefined, '新建组请求体不应带 direction')
})

test('完成后可打开继续优化模态框，方向为空时确认禁用', async () => {
  await mountDone('把这句话改得更礼貌')
  const continueButton = findButton('action.continueOptimize')
  assert.ok(continueButton !== undefined, 'DONE 应有继续优化按钮')
  await act(async () => {
    continueButton?.click()
  })

  // 模态框与方向输入框出现。
  assert.ok(document.querySelector('.dsh-po-modal') !== null, '应渲染继续优化模态框')
  // t27：正文只剩迭代模板 + 本次修改要求；四类被删文案/节点不再出现。
  const modal = document.querySelector('.dsh-po-modal')
  const modalText = modal?.textContent ?? ''
  for (const key of ['iterate.base', 'iterate.preview', 'iterate.help', 'iterate.required']) {
    assert.equal(modalText.includes(key), false, `弹层不应再渲染 ${key}`)
  }
  assert.equal(
    document.querySelector('.dsh-po-iterate-preview'),
    null,
    '不应再渲染「查看基于的版本」预览块',
  )
  // 迭代模板下拉是单项且不可改选：只有内置「通用迭代」来源，没有自定义分组。
  const selector = document.querySelector<HTMLSelectElement>('#dsh-po-iterate-template')
  assert.ok(selector !== null, '应有迭代模板选择器')
  const optionValues = [...selector.options].map((option) => option.value)
  assert.deepEqual(optionValues, ['iterate-general'], '迭代模板应只有内置通用迭代一项')
  assert.equal(selector.disabled, true, '单项迭代模板不应可改选')
  assert.ok(
    document.querySelector('.dsh-po-modal')?.textContent?.includes('iterate.noCustom') !== true,
    '不应再出现自定义迭代模板提示',
  )
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')

  // 方向为空时确认禁用。
  const confirm = findButton('iterate.submit')
  assert.ok(confirm !== undefined, '应有提交按钮')
  assert.equal(confirm?.disabled, true, '方向为空时应禁用提交')

  // 填入方向后确认可用。
  const proto = Object.getPrototypeOf(textarea) as object
  const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  assert.ok(typeof valueSetter === 'function', '应能拿到 textarea value setter')
  await act(async () => {
    valueSetter.call(textarea, '压缩到 3 条')
    Simulate.change(textarea)
  })
  assert.equal(findButton('iterate.submit')?.disabled, false, '填入方向后应可确认')

  // Esc 只关闭模态框，不关闭卡片、不丢弃版本（规格 06 §14）。
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(document.querySelector('.dsh-po-modal'), null, 'Esc 应关闭模态框')
  assert.ok(document.querySelector('[data-dsh-po-card]') !== null, 'Esc 不应关闭卡片')
  assert.ok(findButton('action.continueOptimize') !== undefined, '版本应保留')
})

test('继续优化设置界面底部只有提交，关闭走标题旁 X（等同取消、不改选中）', async () => {
  // 这一例断言渲染出来的真实中文文案（键在、值被改歪要转红），整条用例走 tZh。
  await mountDone('把这句话改得更礼貌', { t: tZh })
  await act(async () => {
    findButton(tZh('action.continueOptimize'))?.click()
  })

  const panel = document.querySelector<HTMLElement>('.dsh-po-modal__panel')
  assert.ok(panel !== null, '应渲染继续优化设置界面')
  // t27：占位提示为新文案；「基于 v{n}」「查看基于的版本」「帮助句」「空值错误行」不再出现。
  const direction = panel.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(direction !== null, '应保留本次修改要求 textarea')
  assert.equal(direction.placeholder, zhText('iterate.placeholder'), '占位提示应为新文案')
  assert.equal(panel.querySelector('.dsh-po-error-text'), null, '不再渲染空值错误行')
  const panelText = panel.textContent ?? ''
  assert.equal(panelText.includes('查看基于的版本'), false, '不再显示「查看基于的版本」')
  assert.equal(panelText.includes('说明希望这一版怎么改'), false, '不再显示帮助句')
  assert.equal(panelText.includes('基于 v'), false, '不再显示「基于 v{n}」')
  // 底部动作区只有一个按钮，且是【提交】；【取消】已退役（需求 §5.3.3）。
  const actions = panel.querySelector<HTMLElement>('.dsh-po-modal__actions')
  assert.ok(actions !== null, '应有底部动作区')
  const buttons = [...actions.querySelectorAll('button')]
  assert.deepEqual(
    buttons.map((button) => button.textContent),
    [zhText('iterate.submit')],
    '底部应只有提交按钮',
  )
  // 上一行的 deepEqual 已固定「底部只有提交」，这里再按退役键的原文案确认取消按钮没有复活。
  assert.equal(findButton('取消'), undefined, '不应再有取消按钮')

  // 标题旁的关闭 X 只关界面：卡片仍在、继续优化入口仍在、选中版本不变。
  const closeButton = panel.querySelector<HTMLButtonElement>(
    '.dsh-po-modal__title .dsh-po-card__close',
  )
  assert.ok(closeButton !== null, '标题旁应有关闭 X')
  assert.equal(
    closeButton.getAttribute('aria-label'),
    zhText('action.close'),
    '关闭 X 的可读名称应是真实文案',
  )
  // 关闭 X 不并入对话框名：aria-labelledby 指向的是纯文本标题节点。
  const titleNode = document.getElementById('dsh-po-iterate-title')
  assert.ok(titleNode !== null, 'aria-labelledby 应指向存在的标题节点')
  assert.equal(
    titleNode.textContent,
    zhText('iterate.title'),
    'aria-labelledby 指向的节点应只含标题文本',
  )
  await act(async () => {
    closeButton.click()
  })
  assert.equal(document.querySelector('.dsh-po-modal'), null, '关闭 X 应关闭设置界面')
  assert.ok(document.querySelector('[data-dsh-po-card]') !== null, '关闭 X 不应关闭卡片')
  assert.ok(findButton(tZh('action.continueOptimize')) !== undefined, '关闭 X 不应丢弃版本')
})

test('模态框方向超过 450 字符时显示计数', async () => {
  await mountDone('把这句话改得更礼貌')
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

  // 超过阈值显示计数。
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

test('DONE 信息层级：原始折叠在前、结果在后，无组标题与元信息行，无分隔线，无「当前选中版本」标签', async () => {
  await mountDone('把这句话改得更礼貌')
  const compare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(compare !== null, '应渲染对照区')
  const original = compare.querySelector('pre.dsh-po-preview--original')
  const resultPanel = compare.querySelector('[data-dsh-po-result]')
  assert.equal(original?.textContent, '把这句话改得更礼貌')
  assert.equal(resultPanel?.textContent, '优化后的提示词', '默认「结果」视图为只读纯文本')
  assert.equal(
    (original?.compareDocumentPosition(resultPanel ?? original) ?? 0) &
      Node.DOCUMENT_POSITION_FOLLOWING,
    Node.DOCUMENT_POSITION_FOLLOWING,
    '原始块应排在结果块之前（v3 定稿：原始折叠区位于优化区之上）',
  )
  assert.equal(
    compare.querySelector('[data-dsh-po-compare-divider]'),
    null,
    'DONE 主区不再有 compare 分隔线',
  )
  const result = await openDraftView()
  assert.equal(result.readOnly, false, '结果区可编辑')
  assert.equal(result.getAttribute('aria-label'), 'result.editLabel', '编辑区应有 aria-label')
  // R-08：DONE 不再渲染「本次优化 · 优化组 N」组标题行，也不再渲染单行元信息。
  assert.equal(compare.querySelector('[data-dsh-po-group-title]'), null, 'DONE 不应有组标题行')
  assert.equal(compare.querySelector('[data-dsh-po-meta]'), null, 'DONE 不应有单行元信息')
  const metaText = compare.textContent ?? ''
  assert.equal(metaText.includes('当前选中版本'), false, '不应有「当前选中版本」标签')
  assert.equal(metaText.includes('Selected version'), false, '不应有英文「Selected version」标签')
})

test('DONE 顶部模板条常显模板下拉，只服务下一次开始优化', async () => {
  await mountDone('把这句话改得更礼貌')
  const templateBar = document.querySelector('[data-dsh-po-template-bar]')
  assert.ok(templateBar !== null, '应有顶部模板条锚点')
  const select = document.querySelector('[data-dsh-po-template]')
  assert.ok(select !== null, '模板下拉应存在')
  assert.ok(templateBar?.contains(select) === true, '模板下拉应在顶部模板条内')
  // 底部运行栏不再承载模板下拉（#87 D3 → R1 上提）。
  const runbar = document.querySelector('[data-dsh-po-runbar]')
  assert.equal(runbar?.contains(select), false, '模板下拉不应在底部运行栏内')
  // 顶部模板条位于对照区（原始提示词）之前：常显于主体之上。
  const compare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(compare !== null, '应有对照区')
  assert.equal(
    (templateBar?.compareDocumentPosition(compare ?? templateBar) ?? 0) &
      Node.DOCUMENT_POSITION_FOLLOWING,
    Node.DOCUMENT_POSITION_FOLLOWING,
    '顶部模板条应位于对照区之前',
  )
  const hint = document.querySelector('[data-dsh-po-template-hint]')
  assert.ok(hint !== null, '顶部模板条应常显作用域副标')
  assert.equal(hint?.textContent, 'template.scopeHint', '副标应为作用域文案')
})

test('DONE 结果区「原文 / 结果」双视图：默认只读结果，切原文可编辑同文本', async () => {
  await mountDone('把这句话改得更礼貌')
  const readonly = document.querySelector<HTMLPreElement>('pre[data-dsh-po-result]')
  assert.ok(readonly !== null, '默认应渲染只读结果')
  assert.ok(readonly?.classList.contains('dsh-po-doc-md') === true, '默认视图应为 .doc-md')
  assert.equal(readonly?.textContent, '优化后的提示词')
  assert.equal(
    document.querySelector('textarea[data-dsh-po-result]'),
    null,
    '默认结果态不渲染可编辑 textarea',
  )
  const tabs = [...document.querySelectorAll('[role="tab"]')]
  assert.equal(tabs.length, 2, '应有「原文 / 结果」两个 tab')
  const editTab = tabs.find((b) => b.textContent === 'result.tabOriginal')
  const resultTab = tabs.find((b) => b.textContent === 'result.tabResult')
  assert.ok(editTab !== undefined, '应有「原文」tab')
  assert.ok(resultTab !== undefined, '应有「结果」tab')
  assert.equal(resultTab?.getAttribute('aria-selected'), 'true', '默认选中结果')
  await act(async () => {
    ;(editTab as HTMLElement).click()
  })
  await waitFor(
    () => document.querySelector('textarea[data-dsh-po-result]') !== null,
    '原文可编辑态',
  )
  const editable = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.ok(editable !== null, '原文态应为 textarea')
  assert.ok(editable?.classList.contains('dsh-po-src-edit') === true, '原文态用 .src-edit')
  assert.equal(editable?.value, '优化后的提示词', '与默认结果共用同一 version.text')
  await act(async () => {
    ;(resultTab as HTMLElement).click()
  })
  await waitFor(() => document.querySelector('pre[data-dsh-po-result]') !== null, '回到结果只读态')
  assert.equal(
    document.querySelector('textarea[data-dsh-po-result]'),
    null,
    '切回结果不渲染 textarea',
  )
  assert.equal(
    document.querySelector('pre[data-dsh-po-result]')?.textContent,
    '优化后的提示词',
    '视图切换不改变文本、不重发',
  )
})

test('DONE 的复制/替换/继续优化在优化区右下角，替换为主按钮', async () => {
  await mountDone('把这句话改得更礼貌')
  const resultRow = document.querySelector('[data-dsh-po-opt-region] [data-dsh-po-actions]')
  assert.ok(resultRow !== null, '结果区应有右下角动作行')
  const copy = findButton('action.copy')
  const replace = findButton('action.replace')
  const cont = findButton('action.continueOptimize')
  assert.ok(copy !== undefined, '应有复制按钮')
  assert.ok(replace !== undefined, '应有替换按钮')
  assert.ok(cont !== undefined, '应有继续优化按钮')
  assert.ok(resultRow?.contains(copy) === true, '复制应在结果动作行')
  assert.ok(resultRow?.contains(replace) === true, '替换应在结果动作行')
  assert.ok(resultRow?.contains(cont) === true, '继续优化应在结果动作行')
  const footer = document.querySelector('.dsh-po-card__footer')
  assert.equal(footer?.contains(copy), false, '复制不应在底部按钮区')
  assert.equal(footer?.contains(replace), false, '替换不应在底部按钮区')
  assert.ok(replace?.classList.contains('dsh-po-btn--primary') === true, '替换应为主按钮')
  assert.ok(copy?.classList.contains('dsh-po-btn--primary') === false, '复制应为次按钮')
})

test('倒计时与就绪态底部只有停止/开始，没有【关闭】', async () => {
  stubFetch(() => new Promise<Response>(() => undefined))
  await mount('把这句话改得更礼貌', { countdownSeconds: 60 })
  await waitFor(() => document.querySelector('.dsh-po-countdown') !== null, '倒计时')
  assert.deepEqual(footerLabels(), ['action.stop'], '倒计时底部只有停止')
  assertNoFooterClose('倒计时')
  await act(async () => {
    findButton('action.stop')?.click()
  })
  await waitFor(() => findButton('action.start') !== undefined, '停止后回到就绪')
  assert.deepEqual(footerLabels(), ['action.start'], '就绪底部只有开始优化')
  assertNoFooterClose('就绪')
})

test('运行态底部只有停止，没有【关闭】', async () => {
  stubFetch(() => new Promise<Response>(() => undefined))
  await mount('把这句话改得更礼貌')
  await waitFor(() => findButton('action.stop') !== undefined, '运行中')
  assert.deepEqual(footerLabels(), ['action.stop'], '运行底部只有停止')
  assertNoFooterClose('运行')
})

test('DONE 底部只有优化，没有【关闭】', async () => {
  await mountDone('把这句话改得更礼貌')
  assert.deepEqual(footerLabels(), ['action.optimize'], 'DONE 底部按钮')
  assertNoFooterClose('DONE')
  const footer = document.querySelector('.dsh-po-card__footer')
  const children = footer === null ? [] : [...footer.children]
  assert.deepEqual(
    children.map((node) => node.className),
    ['dsh-po-foot-model', 'dsh-po-runbar'],
    'DONE 底部应为单行：模型名 + 运行栏同一 flex 行（不换行）',
  )
  assert.ok((children[0]?.textContent ?? '').trim() !== '', 'DONE 底部应显示模型名')
  const runbar = footer?.querySelector('[data-dsh-po-runbar]')
  const optimize = findButton('action.optimize')
  assert.ok(optimize !== undefined, '应有优化按钮')
  assert.ok(runbar?.contains(optimize) === true, 'DONE 主按钮应在运行栏内（与模型名同一行）')
})

test('ERROR 底部只有开始优化，没有【关闭】', async () => {
  stubFetch(() => Promise.reject(new Error('网络断了')))
  await mount('把这句话改得更礼貌')
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  assert.deepEqual(footerLabels(), ['action.start'], 'ERROR 底部只有开始优化')
  assert.equal(document.querySelector('#dsh-po-history'), null, '首次失败不渲染历史区')
  assertNoFooterClose('ERROR')
})

test('本次结果与历史组共用结果操作组：动作种类与位置保持不变', async () => {
  await mountWithGroups(2, tZh)
  const kinds = (root: ParentNode): (string | null)[] =>
    [...root.querySelectorAll('[data-dsh-po-action]')].map((node) =>
      node.getAttribute('data-dsh-po-action'),
    )

  // 当前结果：复制/替换/继续优化都在结果右下角动作行，底部按钮区不再承载结果动作。
  const footer = document.querySelector('.dsh-po-card__footer')
  assert.ok(footer !== null, '应有底部按钮区')
  assert.deepEqual(kinds(footer), [], '底部不再承载复制/替换')
  const resultRow = document.querySelector('[data-dsh-po-opt-region] [data-dsh-po-actions]')
  assert.ok(resultRow !== null, '结果区应有动作行')
  assert.deepEqual(
    kinds(resultRow),
    ['copy', 'replace', 'continueOptimize'],
    '结果动作行承载三动作且顺序固定',
  )
  const historyStart = document.querySelector('details[data-dsh-po-history]')
  if (resultRow !== null && historyStart !== null) {
    assert.ok(
      Boolean(resultRow.compareDocumentPosition(historyStart) & Node.DOCUMENT_POSITION_FOLLOWING),
      '结果动作行应在历史区之上',
    )
  }

  // 历史组：复制与替换同在右下角动作行，不提供继续优化。
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  const entry = details.querySelector('.dsh-po-history')
  assert.ok(entry !== null, '应有历史组条目')
  assert.deepEqual(kinds(entry), ['copy', 'replace'], '历史组动作行是复制 → 替换')
  const historyRow = entry.querySelector('.dsh-po-actions--result')
  assert.ok(historyRow !== null, '历史组动作行应贴结果右下角')
  assert.ok(historyRow.contains(entry.querySelector('[data-dsh-po-action="copy"]')) === true)
})

test('结果操作组按复制、替换、继续优化的固定顺序渲染，层级类名与按钮句柄不变', async () => {
  // 分组本身要能承载三种动作：两个调用点各自只用其中一部分，这里直接验组的能力。
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  let continueButton: HTMLButtonElement | null = null
  await act(async () => {
    root.render(
      createElement(ResultActions, {
        actions: [
          { kind: 'copy', label: '复制', onClick: () => undefined, variant: 'secondary' },
          { kind: 'replace', label: '替换', onClick: () => undefined, variant: 'primary' },
          {
            kind: 'continueOptimize',
            label: '继续优化',
            onClick: () => undefined,
            variant: 'text',
            buttonRef: (node: HTMLButtonElement | null) => {
              continueButton = node
            },
          },
        ],
      }),
    )
  })

  const buttons = [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-po-action]')]
  assert.deepEqual(
    buttons.map((button) => button.getAttribute('data-dsh-po-action')),
    ['copy', 'replace', 'continueOptimize'],
    '顺序固定：复制 → 替换 → 继续优化',
  )
  assert.deepEqual(
    buttons.map((button) => button.className),
    ['dsh-po-btn', 'dsh-po-btn dsh-po-btn--primary', 'dsh-po-btn dsh-po-btn--text'],
    '层级映射沿用既有类名',
  )
  assert.equal(continueButton, buttons[2], '继续优化的按钮句柄透传给调用方')
})

test('复制写入当前选中版本全文并回显已复制', async () => {
  const clipboard = stubClipboard()
  try {
    await mountDone('把这句话改得更礼貌')
    await act(async () => {
      findButton('action.copy')?.click()
    })
    assert.deepEqual(clipboard.writes, ['优化后的提示词'], '复制内容应是当前选中版本全文')
    assert.ok(findButton('action.copied') !== undefined, '应回显已复制')
  } finally {
    clipboard.restore()
  }
})

test('历史组复制回显「已复制」并在 2 秒后恢复，同一时刻只回显被点组', async () => {
  const clipboard = stubClipboard()
  try {
    await mountWithGroups(3, tZh)
    const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
    assert.ok(details !== null, '应有历史区')
    await act(async () => {
      details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const entries = [...details.querySelectorAll<HTMLElement>('.dsh-po-history')]
    const first = entries[0]
    const second = entries[1]
    assert.ok(first !== undefined && second !== undefined, '历史应有 2 组')
    const firstText = first.querySelector('pre[data-dsh-po-result]')?.textContent ?? ''
    const secondText = second.querySelector('pre[data-dsh-po-result]')?.textContent ?? ''

    await act(async () => {
      findButtonIn(first, tZh('action.copy'))?.click()
    })
    assert.ok(findButtonIn(first, tZh('action.copied')) !== undefined, '被点组按钮文本应切为已复制')
    assert.ok(findButtonIn(second, tZh('action.copy')) !== undefined, '另一组仍是复制')
    assert.deepEqual(clipboard.writes, [firstText], '复制内容是所选组当前显示文本')

    await act(async () => {
      findButtonIn(second, tZh('action.copy'))?.click()
    })
    assert.ok(findButtonIn(second, tZh('action.copied')) !== undefined, '换组后新组回显')
    assert.ok(findButtonIn(first, tZh('action.copy')) !== undefined, '前一组立即恢复复制')

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100))
    })
    assert.ok(findButtonIn(second, tZh('action.copy')) !== undefined, '2 秒后恢复复制')
    assert.deepEqual(clipboard.writes, [firstText, secondText], '两组各复制各自当前显示文本')
  } finally {
    clipboard.restore()
  }
})

test('历史组复制失败时不回显已复制', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: () => Promise.reject(new Error('deny')) } },
    configurable: true,
  })
  try {
    await mountWithGroups(2, tZh)
    const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
    assert.ok(details !== null, '应有历史区')
    await act(async () => {
      details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    const entry = details.querySelector<HTMLElement>('.dsh-po-history')
    assert.ok(entry !== null, '应有历史组条目')
    await act(async () => {
      findButtonIn(entry, tZh('action.copy'))?.click()
    })
    assert.ok(findButtonIn(entry, tZh('action.copy')) !== undefined, '失败时按钮文案不变')
    assert.equal(findButtonIn(entry, tZh('action.copied')), undefined, '失败不回显已复制')
  } finally {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'navigator')
    else Object.defineProperty(globalThis, 'navigator', descriptor)
  }
})

test('焦点在结果区时 Ctrl+C 复制当前选中版本', async () => {
  const clipboard = stubClipboard()
  try {
    await mountDone('把这句话改得更礼貌')
    const result = await openDraftView()
    await act(async () => {
      result.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }))
    })
    assert.deepEqual(clipboard.writes, ['优化后的提示词'], '应复制当前选中版本全文')
    assert.ok(findButton('action.copied') !== undefined, '应回显已复制')
  } finally {
    clipboard.restore()
  }
})

test('草稿未变化时点替换直接写回并回显已替换', async () => {
  const written: string[] = []
  await mountDone('把这句话改得更礼貌', { setDraft: (text) => written.push(text) })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.deepEqual(written, ['优化后的提示词'], '应整段写回当前选中版本')
  assert.ok(findButton('action.replaced') !== undefined, '应回显已替换')
})

test('草稿已变化时先确认；取消则不写回并提示原因', async () => {
  const written: string[] = []
  const asked = stubConfirm(false)
  await mountDone('把这句话改得更礼貌', {
    draftRev: 2,
    setDraft: (text) => written.push(text),
  })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.equal(asked.length, 1, '应弹一次确认')
  assert.deepEqual(written, [], '取消后不写回')
  assert.ok(document.body.textContent?.includes('replace.notWritten') === true, '应说明未写回原因')
  assert.ok(findButton('action.copy') !== undefined, '结果仍可复制')
})

test('草稿已变化但确认后整段写回', async () => {
  const written: string[] = []
  stubConfirm(true)
  await mountDone('把这句话改得更礼貌', {
    draftRev: 2,
    setDraft: (text) => written.push(text),
  })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.deepEqual(written, ['优化后的提示词'])
  assert.ok(document.body.textContent?.includes('replace.notWritten') === false)
})

test('写回抛错时提示失败，按钮仍是替换', async () => {
  let calls = 0
  await mountDone('把这句话改得更礼貌', {
    setDraft: () => {
      calls += 1
      throw new Error('写入失败')
    },
  })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.equal(calls, 1)
  assert.ok(document.body.textContent?.includes('replace.failed') === true, '应提示替换未生效')
  assert.ok(findButton('action.replace') !== undefined, '不应回显已替换')
})

test('写回后再次点替换不会把自身引起的变化当成用户改动', async () => {
  const asked = stubConfirm(false)
  await mountDone('把这句话改得更礼貌', { setDraft: () => undefined, syncDraft: true })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  await act(async () => {
    findButton('action.replaced')?.click()
  })
  assert.equal(asked.length, 0, '替换自身递增的 draftRev 不应触发确认')
})

test('宿主不支持写回时隐藏替换并提示手动粘贴', async () => {
  await mountDone('把这句话改得更礼貌', { setDraft: undefined })
  assert.ok(document.body.textContent?.includes('replace.manualPaste') === true, '应提示手动粘贴')
  assert.ok(findButton('action.replace') === undefined, '不应渲染替换按钮')
  assert.ok(findButton('action.copy') !== undefined, '复制仍然可用')
})

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** 请求挂起，直到 AbortController 中止才拒绝，模拟「运行中」状态。 */
function hangingFetch(init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
  })
}

test('继续优化模态框 portal 到 body，Esc 后焦点回到触发按钮', async () => {
  await mountDone('把这句话改得更礼貌')
  const trigger = findButton('action.continueOptimize')
  assert.ok(trigger !== undefined)
  await act(async () => {
    trigger.click()
  })
  const modal = document.querySelector('.dsh-po-modal')
  assert.ok(modal !== null, '应渲染模态框')
  assert.equal(modal?.parentElement, document.body, '模态框应 portal 到 document.body')

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(document.querySelector('.dsh-po-modal'), null, 'Esc 应关闭模态框')
  assert.equal(document.activeElement, trigger, '焦点应回到继续优化触发按钮')
})

test('点击即折叠：运行期旧组进历史锁定区，完成后折叠并可恢复', async () => {
  // 第二组挂起：运行期断言「旧组已进历史、历史区有则显示但锁定」（06 §3/§4）；释放后断言折叠。
  let call = 0
  let release: (() => void) | undefined
  stubFetch((init) => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return new Promise<Response>((resolve, reject) => {
      release = () => resolve(jsonResponse({ requestId: 'r2', text: '结果 2', durationMs: 1 }))
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })
  })
  await mount('把这句话改得更礼貌')
  await waitDone()
  await act(async () => {
    findButton('action.optimize')?.click()
  })
  await waitFor(() => findButton('action.stop') !== undefined, '运行中出现停止按钮')
  // 运行期：旧组已进历史，当前位为空，结果区只显示流式占位。
  assert.equal(
    document.querySelector('pre[data-dsh-po-held-version]'),
    null,
    '运行期旧组不应留在当前位',
  )
  assert.equal(
    document.querySelector('[data-dsh-po-opt-region] pre[data-dsh-po-result]')?.textContent,
    '',
    '运行期结果区不重复状态文案',
  )
  // 06 §3：运行期状态文案只在结果区下方那一处状态位里。
  const runningStatus = document.querySelector('[data-dsh-po-status="running"]')
  assert.equal(runningStatus?.textContent?.trim(), 'state.waiting', '尚无内容时显示等待响应')
  // 06 §3/§4：运行期历史区存在但锁定——summary 带 aria-disabled，点击不展开。
  const runningHistory = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(runningHistory !== null, '运行期旧组应留在历史区')
  assert.equal(
    runningHistory.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期历史区 summary 锁定',
  )
  assert.equal(runningHistory.open, false, '运行期历史区保持折叠')

  // 让挂起的第二组返回，完成后历史区可展开；随后恢复旧组即为原用例场景。
  await act(async () => {
    release?.()
    await Promise.resolve()
  })
  await waitFor(() => document.querySelector('.dsh-po-history') !== null, '完成后历史区出现')
  assert.equal(readResultText(), '结果 2', '完成后当前位应是新组结果')
  assert.equal(
    document.querySelector('.dsh-po-history pre.dsh-po-preview')?.textContent,
    '结果 1',
    '完成后旧组应折进历史',
  )

  // 06 §4（t31）：版本条始终显示、倒序，单版本历史组也显示 v1。
  const historyChips = [
    ...document.querySelectorAll<HTMLButtonElement>('.dsh-po-history [role="group"] button'),
  ]
  assert.deepEqual(
    historyChips.map((button) => button.textContent),
    [t('version.label', { n: 1 })],
    '单版本历史组显示 v1 版本条',
  )
  const restore = findButton('history.restore')
  assert.ok(restore !== undefined, '应有恢复为当前')
  await act(async () => {
    restore?.click()
  })
  const result = await openDraftView()
  assert.equal(result?.value, '结果 1', '恢复后应展示旧组结果')
})

test('停止新组后回到空结果态，旧组留在历史且无回滚横幅', async () => {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return hangingFetch(init)
  })
  await mount('把这句话改得更礼貌')
  await waitDone()
  await act(async () => {
    findButton('action.optimize')?.click()
  })
  await waitFor(() => findButton('action.stop') !== undefined, '运行中出现停止按钮')
  await act(async () => {
    findButton('action.stop')?.click()
  })
  await waitFor(() => findButton('action.start') !== undefined, '停止后回到可开始优化态')
  assert.equal(document.querySelector('.dsh-po-banner'), null, '不应出现回滚横幅')
  assert.ok(document.body.textContent?.includes('state.ready') === true, '应为空结果态')

  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '旧组应留在历史')
  assert.equal(details.open, false, '历史区默认折叠')
  assert.equal(document.querySelectorAll('.dsh-po-history').length, 1, '历史区应有 1 组')

  const restore = findButton('history.restore')
  assert.ok(restore !== undefined, '空结果态仍可恢复为当前')
  await act(async () => {
    restore?.click()
  })
  const result = await openDraftView()
  assert.equal(result?.value, '结果 1', '恢复后应展示旧组结果')
})

test('继续优化停止后保留结果并显示已停止横幅', async () => {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return hangingFetch(init)
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)

  await act(async () => {
    findButton(tZh('action.continueOptimize'))?.click()
  })
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  const proto = Object.getPrototypeOf(textarea) as object
  const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  assert.ok(typeof valueSetter === 'function')
  await act(async () => {
    valueSetter.call(textarea, '压缩到 3 条')
    Simulate.change(textarea)
  })
  await act(async () => {
    findButton(tZh('iterate.submit'))?.click()
  })
  await waitFor(() => findButton(tZh('action.stop')) !== undefined, '运行中出现停止按钮')
  await act(async () => {
    findButton(tZh('action.stop'))?.click()
  })

  await waitFor(
    () => document.querySelector('.dsh-po-banner')?.textContent === tZh('state.stopped'),
    '应显示已停止横幅',
  )
  assert.equal(
    document.querySelector('.dsh-po-banner')?.getAttribute('role'),
    'status',
    '已停止横幅使用 status 语义',
  )
  const result = await openDraftView()
  assert.equal(result?.value, '结果 1', '停止继续优化后应保留原结果')
  assert.ok(findButton(tZh('action.continueOptimize')) !== undefined, '仍可继续优化')
})

test('运行期历史区显示但锁定：条目可见、chips 与恢复禁用、无 history.disabled 文案', async () => {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call <= 2)
      return Promise.resolve(
        jsonResponse({ requestId: `r${call}`, text: `结果 ${call}`, durationMs: 1 }),
      )
    return hangingFetch(init)
  })
  await mount('把这句话改得更礼貌', { t: tZh, setDraft: undefined })
  await waitDone(tZh)
  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(
    () => document.querySelectorAll('.dsh-po-history').length === 1,
    '第 2 组完成后出现历史区',
  )

  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  // 运行期（第 3 组挂起）历史区仍显示，但锁定折叠、条目操作禁用（06 §4）。
  await waitFor(
    () => document.querySelector<HTMLDetailsElement>('#dsh-po-history') !== null,
    '运行期仍显示历史区',
  )
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '运行期历史区应存在')
  assert.equal(details.open, false, '运行期历史区默认折叠')
  assert.ok(document.querySelectorAll('.dsh-po-history').length >= 1, '运行期历史区展示条目')
  const chips = [
    ...document.querySelectorAll<HTMLButtonElement>('.dsh-po-history [role="group"] button'),
  ]
  assert.ok(
    chips.length >= 1 && chips.every((button) => button.disabled),
    '运行期历史版本 chips 禁用',
  )
  const restore = findButton(tZh('history.restore'))
  assert.ok(restore !== undefined && restore.disabled, '运行期恢复按钮禁用')
  // 提示清理：整条 history.disabled（生成中不可切换历史版本）不再出现。
  assert.equal(
    document.body.textContent?.includes('生成中不可切换历史版本') === true,
    false,
    '运行期不再显示 history.disabled 文案',
  )
  // 宿主无写回能力时，手动粘贴提示也属于锁定内容：运行期历史区不得出现（06 §4）。
  assert.equal(
    document.body.textContent?.includes('当前宿主不支持写回输入框') === true,
    false,
    '运行期历史区不显示 replace.manualPaste 提示',
  )
  // 锁定态点击历史摘要不展开（jsdom 的 details toggle 是异步任务，等一拍再断言）。
  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  assert.equal(details.open, false, '锁定态点击历史摘要不展开')
})

test('新组失败后历史区仍可展开，底部为开始优化', async () => {
  let call = 0
  stubFetch(() => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return Promise.reject(new Error('网络断了'))
  })
  await mount('把这句话改得更礼貌')
  await waitDone()
  await act(async () => {
    findButton('action.optimize')?.click()
  })
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  assert.deepEqual(footerLabels(), ['action.start'], '失败后底部开始优化')

  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '历史区不应被错误态吞掉')
  assert.equal(details.open, false, '历史区默认折叠')
  assert.equal(document.querySelectorAll('.dsh-po-history').length, 1, '历史区应有 1 组')

  const restore = findButton('history.restore')
  assert.ok(restore !== undefined, '错误态仍可恢复为当前')
  await act(async () => {
    restore?.click()
  })
  const result = await openDraftView()
  assert.equal(result?.value, '结果 1', '恢复后应展示旧组结果')
})

test('继续优化运行期标题使用当前组号', async () => {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return hangingFetch(init)
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  await act(async () => {
    findButton(tZh('action.continueOptimize'))?.click()
  })
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  const proto = Object.getPrototypeOf(textarea) as object
  const valueSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  assert.ok(typeof valueSetter === 'function')
  await act(async () => {
    valueSetter.call(textarea, '压缩到 3 条')
    Simulate.change(textarea)
  })
  await act(async () => {
    findButton(tZh('iterate.submit'))?.click()
  })
  await waitFor(() => document.querySelector('[data-dsh-po-opt-gname]') !== null, '运行中标题')
  const title = document.querySelector('[data-dsh-po-opt-gname]')
  assert.equal(
    title?.textContent?.trim(),
    tZh('result.currentGroup', { n: 1 }),
    `实际标题：${title?.textContent ?? ''}`,
  )
})

test('继续优化运行中版本条保留但禁用，当前版本条有 aria-label', async () => {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call <= 2) {
      return Promise.resolve(
        jsonResponse({ requestId: `r${call}`, text: `结果 ${call}`, durationMs: 1 }),
      )
    }
    return hangingFetch(init)
  })
  await mount('把这句话改得更礼貌')
  await waitDone()

  const fillAndConfirm = async () => {
    await act(async () => {
      findButton('action.continueOptimize')?.click()
    })
    const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
    assert.ok(textarea !== null, '应有方向输入框')
    const proto = Object.getPrototypeOf(textarea) as object
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    assert.ok(typeof setter === 'function')
    await act(async () => {
      setter.call(textarea, '压缩')
      Simulate.change(textarea)
    })
    await act(async () => {
      findButton('iterate.submit')?.click()
    })
  }

  await fillAndConfirm()
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 版本条',
  )
  const bar = document.querySelector('.dsh-po-compare .dsh-po-versions')
  assert.equal(bar?.getAttribute('aria-label'), 'version.groupLabel', '当前版本条应有 aria-label')

  await fillAndConfirm()
  await waitFor(() => findButton('action.stop') !== undefined, '运行中')
  const chips = [...document.querySelectorAll<HTMLButtonElement>('.dsh-po-versions button')]
  assert.ok(chips.length >= 2, '运行中应保留版本条')
  assert.ok(
    chips.every((button) => button.disabled),
    '运行中版本条应禁用',
  )
})

/** 在给定根内按精确文案找按钮。 */
function findButtonIn(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((button) => button.textContent === label)
}

/** 让优化请求按调用次序返回「结果 1/2/3…」，返回累计请求计数读取器。 */
function stubSequentialResults() {
  let call = 0
  stubFetch(() => {
    call += 1
    return Promise.resolve(
      jsonResponse({ requestId: `r${call}`, text: `结果 ${call}`, durationMs: 1 }),
    )
  })
  return { callCount: () => call }
}

/** 首次打开自动完成第 1 组，再连续新建 count-1 个优化组（每组一个 v1）。 */
async function mountWithGroups(count: number, translate: Translate = t, onClose?: () => void) {
  const seq = stubSequentialResults()
  await mount('把这句话改得更礼貌', {
    t: translate,
    ...(onClose === undefined ? {} : { onClose }),
  })
  await waitDone(translate, '第 1 组完成')
  for (let index = 1; index < count; index += 1) {
    await act(async () => {
      findButton(translate('action.optimize'))?.click()
    })
    await waitFor(
      () => document.querySelectorAll('.dsh-po-history').length === index,
      `第 ${index + 1} 组完成`,
    )
  }
  return seq
}

test('历史区默认折叠，展开可见多组且顺序与标识正确', async () => {
  await mountWithGroups(3, tZh)
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  assert.equal(details.open, false, '默认折叠')

  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(details.open, true, '点摘要后展开')

  const entries = [...details.querySelectorAll('.dsh-po-history')]
  assert.equal(entries.length, 2, '当前第 3 组，历史应有 2 组')
  const labels = entries.map(
    (entry) => entry.querySelector('.dsh-po-group-title span')?.textContent,
  )
  assert.deepEqual(labels, ['优化组 2', '优化组 1'], '历史组按时间倒序，组号保持原编号')
  for (const entry of entries) {
    // 06 §4：版本条只在当前组版本数 ≥ 2 时渲染，单版本历史组不出现版本条。
    assert.equal(entry.querySelectorAll('[role="group"] button').length, 1, '单版本组显示 v1')
    assert.notEqual(entry.querySelector('[data-dsh-po-versions]'), null, '单版本组也渲染版本条')
  }

  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(details.open, false, '再次点摘要后收起')
})

test('t31 优化工作区三行结构与折叠：标题、行1组号+版本、行2结果在前、行3文档框', async () => {
  await mountDone('把这句话改得更礼貌', { t: tZh })
  const details = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.ok(details !== null, '优化工作区应是可折叠 details')
  assert.equal(details.open, true, '优化工作区默认展开')
  assert.equal(
    details.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('result.optimizeRegion'),
    '区域头标题为「优化工作区」',
  )
  // 行1：当前优化组 N + 紧邻版本号（单版本也显示 v1）
  const head = details.querySelector('[data-dsh-po-opt-head]')
  assert.ok(head !== null, '行1 容器应存在')
  assert.equal(
    head.querySelector('[data-dsh-po-opt-gname]')?.textContent?.trim(),
    tZh('result.currentGroup', { n: 1 }),
    '行1 显示「当前优化组 1」',
  )
  const chips = [...head.querySelectorAll<HTMLButtonElement>('[role="group"] button')]
  assert.deepEqual(
    chips.map((button) => button.textContent),
    ['v1'],
    '单版本也显示 v1',
  )
  // 行2：结果在前、原文在后
  const segButtons = [...details.querySelectorAll<HTMLButtonElement>('.dsh-po-segrow [role="tab"]')]
  assert.deepEqual(
    segButtons.map((button) => button.id),
    ['dsh-po-result-tab-result', 'dsh-po-result-tab-edit'],
    '行2 分段钮结果在前、原文在后',
  )
  // 行3：结果只读框 min-height 160
  const doc = details.querySelector<HTMLElement>('pre.dsh-po-doc-md')
  assert.ok(doc !== null, '行3 结果只读框应存在')
  assert.match(
    STYLES,
    /\.dsh-po-doc-md\s*\{[^}]*min-height:\s*160px/,
    '结果只读框 min-height 160px',
  )

  // 折叠后仅留区域头（标题仍在），内容隐藏。
  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(details.open, false, '可折叠收起')
  assert.equal(
    details.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('result.optimizeRegion'),
    '折叠后仍保留区域头标题',
  )
})

test('DONE 折叠优化区后点「优化」，运行期保持折叠不强制展开', async () => {
  let call = 0
  let release: (() => void) | undefined
  stubFetch(() => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return new Promise<Response>((resolve) => {
      release = () => resolve(jsonResponse({ requestId: 'r2', text: '结果 2', durationMs: 1 }))
    })
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  const before = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.ok(before !== null, '应存在优化区 details')
  await act(async () => {
    before.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(before.open, false, '先折叠优化区')

  // 进入运行期：折叠态保持，不强制展开（跨相位同构 R1/D1）。
  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const running = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.ok(running !== null, '运行期优化区 details 应存在')
  assert.equal(running.open, false, '运行期不改写折叠态：DONE 折叠后进入运行期仍为 false')
  assert.equal(
    running.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期优化区 summary 锁定',
  )

  // 完成回到 DONE 后仍保持折叠（两态 open 一致）。
  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  const after = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.equal(after?.open, false, '完成后优化区仍保持折叠')
})

test('跨相位同构：DONE 与运行期共用 compare 容器、底部信息行与单一原始块', async () => {
  let call = 0
  let release: (() => void) | undefined
  stubFetch(() => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return new Promise<Response>((resolve) => {
      release = () => resolve(jsonResponse({ requestId: 'r2', text: '结果 2', durationMs: 1 }))
    })
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)

  const doneCompare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(doneCompare !== null, 'DONE 应有 compare 容器')
  assert.equal(
    doneCompare.querySelectorAll('[data-dsh-po-original]').length,
    1,
    'DONE compare 内只有一个原始块',
  )
  const doneOptRegion = document.querySelector('[data-dsh-po-opt-region]')
  assert.ok(doneOptRegion !== null, 'DONE 应有优化工作区')
  assert.equal(doneCompare.contains(doneOptRegion), true, 'DONE 优化区在 compare 容器内')
  assert.equal(
    doneOptRegion.classList.contains('dsh-po-compare__result'),
    true,
    'DONE 优化区带 dsh-po-compare__result 类名',
  )
  const doneDetails = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-opt-details]')
  assert.equal(doneDetails?.open, true, 'DONE 优化区默认展开')
  const doneFoot = document.querySelector('[data-dsh-po-opt-foot]')
  assert.ok(doneFoot !== null, 'DONE 应有常驻底部信息行')
  assert.ok(
    doneFoot.querySelector('[data-dsh-po-actions]') !== null,
    'DONE 底部信息行内是结果动作行',
  )
  const doneActions = [
    ...doneFoot.querySelectorAll<HTMLButtonElement>('[data-dsh-po-actions] button'),
  ]
  assert.equal(doneActions.length, 3, 'DONE 结果动作行有三个按钮')
  assert.ok(
    doneActions.every((button) => !button.disabled),
    'DONE 动作按钮全部可用',
  )

  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const runningCompare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(runningCompare !== null, '运行期应有 compare 容器')
  assert.equal(
    runningCompare.querySelectorAll('[data-dsh-po-original]').length,
    1,
    '运行期 compare 内只有一个原始块',
  )
  const runningFoot = document.querySelector('[data-dsh-po-opt-foot]')
  assert.ok(runningFoot !== null, '运行期应有常驻底部信息行')
  assert.equal(
    runningFoot.querySelector('[data-dsh-po-actions]'),
    null,
    '运行期底部信息行只放状态位',
  )
  assert.ok(
    runningFoot.querySelector('[data-dsh-po-status="running"]') !== null,
    '运行期状态位在底部信息行',
  )
  const runningDetails = document.querySelector<HTMLDetailsElement>(
    'details[data-dsh-po-opt-details]',
  )
  assert.equal(runningDetails?.open, doneDetails?.open, '两态 opt details 的 open 属性相等')

  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  const settledDetails = document.querySelector<HTMLDetailsElement>(
    'details[data-dsh-po-opt-details]',
  )
  assert.equal(settledDetails?.open, doneDetails?.open, '完成后 open 仍与首次 DONE 一致')
})

test('DONE 展开原始区后进入运行期锁定仍展开，完成后保持展开', async () => {
  let call = 0
  let release: (() => void) | undefined
  stubFetch(() => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    // 第 2 次请求挂起，用 release 手动放行：先稳定停在运行期，再让本轮完成。
    return new Promise<Response>((resolve) => {
      release = () => resolve(jsonResponse({ requestId: 'r2', text: '结果 2', durationMs: 1 }))
    })
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)

  const before = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-original]')
  assert.ok(before !== null, '应存在原始区 details')
  assert.equal(before.open, false, '原始区默认折叠')
  await act(async () => {
    before.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(before.open, true, '手动展开原始区')

  // 进入运行期：原始区锁定，但保留用户展开态，不被强制折叠（06 §4）。
  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const running = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-original]')
  assert.ok(running !== null, '运行期原始区 details 应存在')
  assert.equal(running.open, true, '运行期原始区锁定但保持展开')
  assert.equal(
    running.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期原始区 summary 锁定',
  )

  // 完成后仍保持展开：换相位不重置用户开合（06 §4）。
  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  const after = document.querySelector<HTMLDetailsElement>('details[data-dsh-po-original]')
  assert.ok(after !== null, '完成后仍有原始区')
  assert.equal(after.open, true, '完成后原始区仍保持展开')
})

test('历史区展开后新建组，完成后保持展开（开合状态不重置）', async () => {
  await mountWithGroups(2, tZh)
  const before = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(before !== null, '应有历史区')
  await act(async () => {
    before.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  assert.equal(before.open, true, '先展开历史区')

  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(
    () => document.querySelectorAll('.dsh-po-history').length === 2,
    '第 3 组完成，历史 2 组',
  )
  const after = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(after !== null, '新组完成后仍有历史区')
  assert.equal(after.open, true, '换相位与再次优化不重置历史区开合，仍保持展开')
})

/**
 * 让优化组 1 带 v1、v2 后新建组 2，从而出现历史区，返回已展开的历史区。
 *
 * 供历史组相关用例复用：历史区展开后第一段 `.dsh-po-history` 即优化组 1（时间倒序）。
 */
async function mountWithHistoryGroup(
  options: MountOptions = {},
): Promise<{ readonly details: HTMLDetailsElement; readonly entry: HTMLElement }> {
  await mount('把这句话改得更礼貌', { t: tZh, ...options })
  await waitDone(tZh, '组 1 v1 完成')
  // 组 1 的 v2：继续优化追加。
  await act(async () => {
    findButton(tZh('action.continueOptimize'))?.click()
  })
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(textarea), 'value')?.set
  assert.ok(typeof setter === 'function')
  await act(async () => {
    setter.call(textarea, '更短一些')
    Simulate.change(textarea)
  })
  await act(async () => {
    findButton(tZh('iterate.submit'))?.click()
  })
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    '组 1 v2 完成',
  )
  // 组 2 的 v1：把组 1 挤入历史。
  await act(async () => {
    findButton(tZh('action.optimize'))?.click()
  })
  await waitFor(() => document.querySelector('#dsh-po-history') !== null, '历史区出现')

  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const entry = details.querySelector<HTMLElement>('.dsh-po-history')
  assert.ok(entry !== null, '应有历史组条目')
  return { details, entry }
}

test('历史组只读：可查看并复制任意版本，右下角有替换但无继续优化', async () => {
  const clipboard = stubClipboard()
  const seq = stubSequentialResults()
  try {
    const { entry } = await mountWithHistoryGroup()
    const beforeView = seq.callCount()

    const versionButtons = [...entry.querySelectorAll<HTMLButtonElement>('[role="group"] button')]
    assert.equal(versionButtons.length, 2, '历史组应有 2 个版本可供查看')

    // 06 §4/§7：历史组结果只读，右下角提供复制与替换，不提供继续优化。
    const actions = entry.querySelector('.dsh-po-actions--result')
    assert.ok(actions !== null, '历史组应有结果动作行')
    assert.deepEqual(
      [...actions.querySelectorAll('[data-dsh-po-action]')].map((node) =>
        node.getAttribute('data-dsh-po-action'),
      ),
      ['copy', 'replace'],
      '历史组动作行固定为复制 → 替换',
    )
    const buttonTexts = [...entry.querySelectorAll('button')].map((button) => button.textContent)
    assert.equal(
      buttonTexts.includes(tZh('action.continueOptimize')),
      false,
      '历史组不应出现继续优化',
    )

    await act(async () => {
      // 版本条倒序：[0]=v2、[1]=v1（t31）。
      entry.querySelectorAll<HTMLButtonElement>('[role="group"] button')[1]?.click()
    })
    await act(async () => {
      findButtonIn(entry, tZh('action.copy'))?.click()
    })
    assert.equal(clipboard.writes.at(-1), '结果 1', '可复制历史 v1 全文')

    await act(async () => {
      entry.querySelectorAll<HTMLButtonElement>('[role="group"] button')[0]?.click()
    })
    await act(async () => {
      // v1 已回显「已复制」时按钮文案会变，改用动作锚点定位（t22）。
      entry.querySelector<HTMLButtonElement>('[data-dsh-po-action="copy"]')?.click()
    })
    assert.equal(clipboard.writes.at(-1), '结果 2', '可复制历史 v2 全文')

    assert.equal(seq.callCount(), beforeView, '历史查看与复制不应重发请求')
  } finally {
    clipboard.restore()
  }
})

test('历史组替换：写回历史组当前显示版本的全文，不重发请求', async () => {
  const written: string[] = []
  await mountWithHistoryGroup({ setDraft: (text) => written.push(text) })

  const entry = document.querySelector<HTMLElement>('#dsh-po-history .dsh-po-history')
  assert.ok(entry !== null, '应有历史组条目')
  // 默认选中该组末版本 V2；替换取「历史区当前显示版本」，不是当前组的版本。
  const shown = entry.querySelector('pre.dsh-po-preview')?.textContent
  assert.ok(shown !== undefined && shown.length > 0, '历史组应显示某版本全文')
  await act(async () => {
    findButtonIn(entry, tZh('action.replace'))?.click()
  })
  assert.deepEqual(written, [shown], '替换写回历史组当前显示版本全文')
  assert.ok(findButtonIn(entry, tZh('action.replaced')) !== undefined, '仅被点的历史组回显已替换')
  const currentReplace = document.querySelector<HTMLElement>(
    '.dsh-po-opt-region [data-dsh-po-action="replace"]',
  )
  assert.equal(
    currentReplace?.textContent,
    tZh('action.replace'),
    '本次结果动作行的回显不受历史组替换影响',
  )
})

test('历史组替换：草稿已变化时先确认，取消则历史组不写回', async () => {
  const written: string[] = []
  const confirms = stubConfirm(false)
  await mountWithHistoryGroup({ setDraft: (text) => written.push(text), draftRev: 2 })

  const entry = document.querySelector<HTMLElement>('#dsh-po-history .dsh-po-history')
  assert.ok(entry !== null, '应有历史组条目')
  await act(async () => {
    findButtonIn(entry, tZh('action.replace'))?.click()
  })
  assert.deepEqual(confirms, [tZh('confirm.draftChanged')], '先弹一次草稿已变化的确认')
  assert.deepEqual(written, [], '取消后不写回')
  assert.ok(
    findButtonIn(entry, tZh('action.replace')) !== undefined,
    '取消后按钮仍是替换，无已替换回显',
  )
})

test('恢复历史组为当前后不再处于历史只读态：结果可编辑', async () => {
  await mountWithGroups(2, tZh)
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  const restore = findButtonIn(details, tZh('history.restore'))
  assert.ok(restore !== undefined, '历史组应有恢复为当前')
  await act(async () => {
    restore.click()
  })

  const result = await openDraftView()
  assert.ok(result !== null, '恢复后结果区应是可编辑的 textarea')
  assert.equal(result.getAttribute('readonly'), null, '恢复后结果区不是只读态')
  assert.equal(
    details.querySelectorAll('.dsh-po-history').length,
    1,
    '原当前组进入历史，历史里仍有 1 组',
  )
})

/**
 * 断言一条关闭路径：onClose 恰好触发一次，历史与结果 DOM 随状态清空。
 *
 * 关闭后卡片仍挂在测试根上（生产由 onClose 卸载），所以断言落在「状态清空」。
 */
async function assertClosePath(trigger: () => void, label: string) {
  let closed = 0
  await mountWithGroups(2, t, () => {
    closed += 1
  })
  assert.ok(document.querySelector('#dsh-po-history') !== null, `${label}：关闭前应有历史区`)
  await act(async () => {
    trigger()
  })
  assert.equal(closed, 1, `${label}：应触发 onClose`)
  assert.equal(document.querySelector('#dsh-po-history'), null, `${label}：历史区应移除`)
  assert.equal(document.querySelectorAll('.dsh-po-group-title').length, 0, `${label}：结果区应移除`)
}

test('关闭路径一：点头部 X', async () => {
  await assertClosePath(
    () => document.querySelector<HTMLButtonElement>('.dsh-po-card__close')?.click(),
    '头部 X',
  )
})

test('关闭路径二：点卡片外遮罩', async () => {
  await assertClosePath(
    () => document.querySelector<HTMLElement>('[data-dsh-po-backdrop]')?.click(),
    '卡片外',
  )
})

test('关闭路径三：按 Esc', async () => {
  await assertClosePath(
    () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    'Esc',
  )
})

test('关闭路径四：卡片打开后再点入口按钮关闭', async () => {
  const observed: { signal: AbortSignal | null } = { signal: null }
  stubFetch((init) => {
    observed.signal = init?.signal ?? null
    return new Promise<Response>(() => undefined)
  })
  const live: InputState = { draft: '把这句话改得更礼貌', draftRev: 1, phase: 'plain' }
  const useInput: SnapshotSelectorHook<InputState> = (selector) => selector(live)
  const inputActions: InputActions = { setDraft: () => undefined, submit: () => undefined }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(
      createElement(EntryButton, {
        useInput,
        inputActions,
        t,
        config: () => ({
          maxInputChars: 20_000,
          defaultTemplateId: 'user-basic',
          stream: true,
          countdownSeconds: 0,
        }),
      }),
    )
  })
  const entry = container.querySelector<HTMLButtonElement>('[data-dsh-po-entry]')
  assert.ok(entry !== null, '应渲染入口按钮')
  await act(async () => {
    entry.click()
  })
  await waitFor(() => document.querySelector('[data-dsh-po-card]') !== null, '打开卡片')
  assert.equal(entry.getAttribute('aria-expanded'), 'true', '打开后 aria-expanded 应为 true')
  await waitFor(() => observed.signal !== null, '优化请求已发出')
  assert.equal(observed.signal?.aborted, false, '关闭前请求仍在途')
  await act(async () => {
    entry.click()
  })
  assert.equal(document.querySelector('[data-dsh-po-card]'), null, '再点入口应关闭卡片')
  assert.equal(entry.getAttribute('aria-expanded'), 'false', '关闭后 aria-expanded 应为 false')
  assert.equal(observed.signal?.aborted, true, '再点入口关闭同样要中断在途请求')
})

test('运行中关闭：先中断在途请求再丢弃结果', async () => {
  const observed: { signal: AbortSignal | null } = { signal: null }
  stubFetch((init) => {
    observed.signal = init?.signal ?? null
    return new Promise<Response>(() => undefined)
  })
  let closed = 0
  await mount('把这句话改得更礼貌', {
    onClose: () => {
      closed += 1
    },
  })
  await waitFor(() => findButton('action.stop') !== undefined, '进入运行中')
  assert.equal(observed.signal?.aborted, false, '关闭前请求仍在途')
  await act(async () => {
    document.querySelector<HTMLElement>('[data-dsh-po-backdrop]')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  assert.equal(observed.signal?.aborted, true, '关闭必须先中断在途请求')
})

test('倒计时中关闭：取消倒计时且不发起请求', async () => {
  let calls = 0
  stubFetch(() => {
    calls += 1
    return new Promise<Response>(() => undefined)
  })
  let closed = 0
  await mount('把这句话改得更礼貌', {
    countdownSeconds: 60,
    onClose: () => {
      closed += 1
    },
  })
  await waitFor(() => document.querySelector('.dsh-po-countdown') !== null, '倒计时')
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.dsh-po-card__close')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  assert.equal(document.querySelector('.dsh-po-countdown'), null, '关闭后倒计时应消失（已取消）')
  await act(async () => {
    await Promise.resolve()
  })
  assert.equal(calls, 0, '倒计时中关闭不应发出优化请求')
})

test('关闭不改写草稿', async () => {
  const written: string[] = []
  await mountDone('把这句话改得更礼貌', { setDraft: (text) => written.push(text) })
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.dsh-po-card__close')?.click()
  })
  assert.deepEqual(written, [], '关闭不应写回草稿')
})

test('替换后关闭：草稿停在替换后的内容，不再写回', async () => {
  const written: string[] = []
  let closed = 0
  await mountDone('把这句话改得更礼貌', {
    setDraft: (text) => written.push(text),
    onClose: () => {
      closed += 1
    },
  })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.deepEqual(written, ['优化后的提示词'], '替换应写回结果全文')
  await act(async () => {
    document.querySelector<HTMLElement>('[data-dsh-po-backdrop]')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  assert.deepEqual(written, ['优化后的提示词'], '关闭不再写回，草稿停在替换后的内容')
})

test('恢复历史组为当前：原当前组进历史、标题与选中同步', async () => {
  await mountWithGroups(2, tZh)
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  await act(async () => {
    details.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  // 初始：当前为优化组 2（DONE 无组标题行，用结果值判定当前组），历史为优化组 1。
  assert.equal(readResultText(), '结果 2', '初始当前应为优化组 2 的结果')
  const beforeLabels = [
    ...document.querySelectorAll('#dsh-po-history .dsh-po-group-title span'),
  ].map((node) => node.textContent)
  assert.deepEqual(beforeLabels, ['优化组 1'], '初始历史为优化组 1')
  const restore = findButtonIn(details, tZh('history.restore'))
  assert.ok(restore !== undefined, '历史组应有恢复为当前')
  await act(async () => {
    restore.click()
  })
  // 恢复后：当前变优化组 1，结果为其 v1；原当前组（优化组 2）进入历史。
  assert.equal(readResultText(), '结果 1', '恢复后展示优化组 1 的结果')
  const historyLabels = [
    ...document.querySelectorAll('#dsh-po-history .dsh-po-group-title span'),
  ].map((node) => node.textContent)
  assert.deepEqual(historyLabels, ['优化组 2'], '原当前组进入历史')
})

/** 取得 textarea 的原生 value setter，供受控输入在 jsdom 中触发 onChange。 */
function textareaSetter(node: HTMLTextAreaElement) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')?.set
  assert.ok(typeof setter === 'function', '应能拿到 textarea value setter')
  return setter
}

test('本次结果就地编辑：按版本保留，切换版本再切回不丢', async () => {
  stubSequentialResults()
  await mount('把这句话改得更礼貌')
  await waitDone()
  // 造 v2：继续优化追加一个版本。
  await act(async () => {
    findButton('action.continueOptimize')?.click()
  })
  const direction = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(direction !== null, '应有方向输入框')
  const dirSetter = textareaSetter(direction)
  await act(async () => {
    dirSetter.call(direction, '更短一些')
    Simulate.change(direction)
  })
  await act(async () => {
    findButton('iterate.submit')?.click()
  })
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 版本条',
  )
  const resultValue = () => readResultText()
  assert.equal(resultValue(), '结果 2', 'v2 初始文本')
  const result = await openDraftView()
  assert.ok(result !== null, '结果区应为可编辑 textarea')
  const setter = textareaSetter(result)
  await act(async () => {
    setter.call(result, '结果 2（改）')
    Simulate.change(result)
  })
  assert.equal(resultValue(), '结果 2（改）', '编辑立即生效')
  // 切到 v1：显示它自己未经编辑的文本。
  await act(async () => {
    // 版本条倒序：[1]=v1（t31）。
    document
      .querySelectorAll<HTMLButtonElement>('.dsh-po-compare .dsh-po-versions button')[1]
      ?.click()
  })
  assert.equal(resultValue(), '结果 1', 'v1 未被编辑')
  // 切回 v2：编辑内容仍在。
  await act(async () => {
    // 版本条倒序：[0]=v2（t31）。
    document
      .querySelectorAll<HTMLButtonElement>('.dsh-po-compare .dsh-po-versions button')[0]
      ?.click()
  })
  assert.equal(resultValue(), '结果 2（改）', 'v2 编辑按版本保留')
})

test('复制取编辑后的文本', async () => {
  const clipboard = stubClipboard()
  try {
    await mountDone('把这句话改得更礼貌')
    const result = await openDraftView()
    assert.ok(result !== null)
    await act(async () => {
      textareaSetter(result).call(result, '改过的结果')
      Simulate.change(result)
    })
    await act(async () => {
      findButton('action.copy')?.click()
    })
    assert.deepEqual(clipboard.writes, ['改过的结果'], '复制应取编辑后的文本')
  } finally {
    clipboard.restore()
  }
})

test('替换写回编辑后的文本', async () => {
  const written: string[] = []
  await mountDone('把这句话改得更礼貌', { setDraft: (text) => written.push(text) })
  const result = await openDraftView()
  assert.ok(result !== null)
  await act(async () => {
    textareaSetter(result).call(result, '改过的结果')
    Simulate.change(result)
  })
  await act(async () => {
    findButton('action.replace')?.click()
  })
  assert.deepEqual(written, ['改过的结果'], '替换应写回编辑后的文本')
})

test('继续优化生成中不出现新版本号，完成后一次性追加', async () => {
  let call = 0
  let release: (() => void) | undefined
  stubFetch(() => {
    call += 1
    if (call <= 2) {
      return Promise.resolve(
        jsonResponse({ requestId: `r${call}`, text: `结果 ${call}`, durationMs: 1 }),
      )
    }
    return new Promise<Response>((resolve) => {
      release = () => resolve(jsonResponse({ requestId: 'r3', text: '结果 3', durationMs: 1 }))
    })
  })
  const fillAndConfirm = async (text: string) => {
    await act(async () => {
      findButton(tZh('action.continueOptimize'))?.click()
    })
    const direction = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
    assert.ok(direction !== null, '应有方向输入框')
    await act(async () => {
      textareaSetter(direction).call(direction, text)
      Simulate.change(direction)
    })
    await act(async () => {
      findButton(tZh('iterate.submit'))?.click()
    })
  }
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  await fillAndConfirm('第一轮')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 完成',
  )
  await fillAndConfirm('第二轮')
  await waitFor(() => findButton(tZh('action.stop')) !== undefined, '运行中')
  const runningChips = [
    ...document.querySelectorAll<HTMLButtonElement>('.dsh-po-versions button'),
  ].map((button) => button.textContent)
  assert.deepEqual(runningChips, ['v2', 'v1'], '生成中仅显示已有版本并倒序')
  assert.ok(release !== undefined, '应有可控的完成释放器')
  await act(async () => {
    release?.()
    await Promise.resolve()
  })
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 3,
    'v3 完成',
  )
  const doneChips = [
    ...document.querySelectorAll<HTMLButtonElement>('.dsh-po-compare .dsh-po-versions button'),
  ].map((button) => button.textContent)
  assert.deepEqual(doneChips, ['v3', 'v2', 'v1'], '完成后一次性追加 v3 并倒序')
  // 绑定结果区形态：默认只读「结果」视图展示 v3 文本；切「原文」后为可编辑 textarea 且文本一致。
  const resultText = document.querySelector<HTMLElement>(
    '.dsh-po-opt-region pre[data-dsh-po-result]',
  )
  assert.equal(resultText?.textContent, '结果 3', '完成后默认「结果」视图展示 v3 文本')
  const editTabAfterIterate = document.querySelector<HTMLButtonElement>('#dsh-po-result-tab-edit')
  assert.ok(editTabAfterIterate !== null, '应有「原文」分段控件')
  await act(async () => editTabAfterIterate.click())
  await waitFor(
    () => document.querySelector('textarea[data-dsh-po-result]') !== null,
    '原文可编辑态',
  )
  const resultField = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.equal(resultField?.value, '结果 3', '「原文」视图为可编辑 textarea 且展示 v3')
})
