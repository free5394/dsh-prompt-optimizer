/**
 * 组件冒烟：在 jsdom 里渲染 Card，覆盖空态、运行、失败与 DONE 的
 * 结构。只验证「渲染出正确结构」与关键交互，细节由界面探针覆盖。
 *
 * 打开卡片即进入优化流程（首次打开模板列表就绪后自动开始），
 * 所以测试通过「首次打开自动建组」进入 DONE，而不是先点开始。
 *
 * ## 测试地图（新增用例前必读）
 *
 * 本文件的桩是**全局态**，用例之间会互相污染；单跑一个用例与整文件跑的差别经常来自这里。
 *
 * | 桩 / 助手 | 状态在哪 | 何时失效 | 什么时候要自己设 |
 * | --- | --- | --- | --- |
 * | `stubFetch(handler)` | `globalThis.fetch` | 永不自清，直到下一次 `stubFetch` | 每个需要优化请求的用例；`mountDone` 会重设它 |
 * | `stubSequentialResults()` | 同上，按调用序号返回「结果 1/2/3…」 | 同上 | 用 `mountWithGroups` / `mountWithHistoryGroup` 前，要「结果 N」可预测时必须先调 |
 * | `stubFirstThenHang()` / `stubFirstThenRelease()` | 同上 | 同上 | 需要「首组完成、新组运行中」的用例 |
 * | `stubConfirm(answer)` | `dom.window.confirm` | 永不自清 | 草稿基线已变仍要替换成功（`true`）或断言取消（`false`）时 |
 * | `stubClipboard()` | `globalThis.navigator.clipboard` | 由返回值 `restore()` 还原，放在 `try/finally` | 任何点「复制」的用例 |
 * | `mount*` 挂载的 root | 模块级 `roots` 数组 | `afterEach` 统一 `unmount` | 用例内要提前卸载时 `roots.splice(0)` 后逐个 `unmount()` |
 *
 * `mountDone(draft)` 自带 `stubFetch`，会覆盖你事先设好的桩；要验证失败/中止分支请自己
 * `stubFetch` 再 `mount`。`mountWithGroups` 与 `mountWithHistoryGroup` 都**不**替你设序贯桩。
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, beforeEach, test } from 'node:test'

// DOM 全局由 `--import ./test/jsdom.ts` 预加载，先于 react-dom 求值；
// 这里只取 dom 句柄，用来设置 confirm 与读 window。
import { dom } from './jsdom.ts'
import { setInputValue } from './dom-input.ts'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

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

function interpolate(
  messages: Record<string, string>,
  key: string,
  params?: Record<string, string | number>,
): string {
  const template = messages[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  )
}

const tZh: Translate = (key, params) => interpolate(zhMessages, key, params)

const enMessages = JSON.parse(
  readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'),
) as Record<string, string>

const tEn: Translate = (key, params) => interpolate(enMessages, key, params)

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

/** 记录每次 fetch 的请求头（按 URL 后缀归组），供语言快照用例断言。 */
function stubFetchRecording(): Array<{
  readonly url: string
  readonly headers: Record<string, string>
}> {
  const calls: Array<{ readonly url: string; readonly headers: Record<string, string> }> = []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    let url: string
    if (typeof input === 'string') url = input
    else if (input instanceof URL) url = input.href
    else url = input.url
    calls.push({ url, headers: { ...(init?.headers as Record<string, string> | undefined) } })
    if (url.endsWith('/templates')) {
      return new Response(JSON.stringify(templatesBody), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ requestId: 'req_lang', text: '结果', durationMs: 5 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return calls
}

function findButton(label: string) {
  return [...document.querySelectorAll('button')].find((button) => button.textContent === label)
}

/** 按稳定的动作锚点查找底部动作按钮（CODING_STANDARDS：选择器优先 data-*）。 */
function findAction(name: string): HTMLButtonElement | undefined {
  return findActionIn(document, name)
}

/** 在指定根节点内按动作锚点查找按钮。 */
function findActionIn(root: ParentNode, name: string): HTMLButtonElement | undefined {
  return root.querySelector<HTMLButtonElement>(`[data-dsh-po-action="${name}"]`) ?? undefined
}

/** 动作文案只用于断言「当前显示的是哪个文案」，定位仍走 data 锚点。 */
function actionLabelIn(root: ParentNode, name: string): string | undefined {
  return findActionIn(root, name)?.textContent?.trim()
}

function actionLabel(name: string): string | undefined {
  return actionLabelIn(document, name)
}

function hasAction(name: string): boolean {
  return findAction(name) !== undefined
}

/** 在 act 中点击动作锚点按钮；按钮缺失时直接失败，避免 `?.click()` 假绿。 */
async function clickAction(name: string): Promise<void> {
  await clickActionIn(document, name)
}

/** 在指定根节点内点击动作锚点按钮；缺失时直接失败。 */
async function clickActionIn(root: ParentNode, name: string): Promise<void> {
  const button = findActionIn(root, name)
  assert.ok(button !== undefined, `应有 data-dsh-po-action="${name}" 按钮`)
  await act(async () => {
    button.click()
  })
}

/** 展开历史区（details > summary）并返回它，供历史组相关用例复用。 */
async function openHistory(): Promise<HTMLDetailsElement> {
  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '应有历史区')
  await clickSummary(details)
  return details
}

/** 点击 details 的 summary 以展开/折叠。 */
async function clickSummary(target: HTMLDetailsElement): Promise<void> {
  await act(async () => {
    target.querySelector('summary')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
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
  /** 关闭卡片时的回调；用于断言关闭路径被触发。 */
  readonly onClose?: () => void
  /** 模拟旧宿主透传的模型名；当前 Card 必须忽略它。 */
  readonly legacyModelLabel?: string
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
  const props: CardProps & { modelLabel?: string } = {
    anchor,
    useInput,
    inputActions: inputActions as unknown as CardProps['inputActions'],
    t: extra.t ?? t,
    initialDraft: draft,
    initialRev: 1,
    initialTemplateId: 'user-basic',
    maxInputChars: 20_000,
    onClose: extra.onClose ?? (() => undefined),
  }
  if (extra.legacyModelLabel !== undefined) props.modelLabel = extra.legacyModelLabel
  await act(async () => {
    root.render(createElement(Card, props))
  })
  return { root, props }
}

/** 首次打开自动建组：等第一个优化组完成（出现「继续优化」按钮）。 */
async function waitDone(translate: Translate = t, label = '完成') {
  await waitFor(() => hasAction('continueOptimize'), label)
}

/**
 * 让卡片走到 DONE：非流式请求一次性返回结果。
 *
 * 内部会重装 fetch 桩（`stubFetch(...)`），调用前设好的自定义桩一律被覆盖——要验证失败或
 * 错误分支，自己 `stubFetch(...)` 再 `mount()`，别用这个函数。`waitDone()` 只认 DONE 的
 * 「继续优化」按钮，ERROR 态渲染的是 `action.optimize`，拿它等错误分支会超时。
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
  const handle = await mount(draft, extra)
  await waitDone(extra.t ?? t)
  return handle
}

/** 当前结果区文本：唯一的结果 textarea。 */
function readResultText(): string {
  return document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')?.value ?? ''
}

/** 返回唯一的结果 textarea（DONE 可编辑）。 */
async function openDraftView(): Promise<HTMLTextAreaElement> {
  const area = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.ok(area !== null, 'DONE 应有结果 textarea')
  return area
}

test('首次打开自动开始一次，运行期只有停止，停止后回到优化且不自动重开', async () => {
  const requests: string[] = []
  stubFetch((init) => {
    requests.push('optimize')
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })
  })
  await mount('把这句话改得更礼貌')
  await waitFor(() => findAction('stop') !== undefined, '自动开始运行')
  assert.equal(requests.length, 1, '首次打开只自动开始一次')
  assert.equal(findAction('start'), undefined, '运行中不应出现优化')
  assert.equal(findAction('startNow'), undefined, '不应再有立即开始')
  await clickAction('stop')
  await waitFor(() => findAction('start') !== undefined, '停止后出现优化')
  assert.ok(document.body.textContent?.includes('state.ready') === true, '应回到就绪提示')
  assert.equal(requests.length, 1, '手动停止后不自动重开')
})

test('流式新建组：首段前无结果框，首段到达立即显示并实时更新，完成后落 v1', async () => {
  const sse = controlledSse()
  stubFetch(() => Promise.resolve(sse.response))
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitFor(() => hasAction('stop'), '进入运行期')
  assert.equal(document.querySelector('textarea[data-dsh-po-result]'), null, '首段前不渲染结果框')
  assert.equal(
    document.querySelector('[data-dsh-po-status="running"]')?.textContent?.trim(),
    tZh('state.waiting'),
    '首段前仍显示等待响应',
  )
  await act(async () => {
    sse.send('start', {
      requestId: 'r1',
      templateId: 'user-basic',
      mode: 'user',
      model: { provider: 'p', model: 'm' },
    })
  })
  await act(async () => {
    sse.send('delta', { requestId: 'r1', text: '第一段' })
  })
  await waitFor(
    () => document.querySelector('textarea[data-dsh-po-result]') !== null,
    '首段到达显示结果框',
  )
  const area = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.equal(area?.value, '第一段', '首段到达即显示该段内容')
  assert.equal(area?.readOnly, true, '流式结果框只读')
  assert.deepEqual(
    [...document.querySelectorAll('.dsh-po-compare .dsh-po-versions button')].map(
      (button) => button.textContent,
    ),
    ['v1'],
    '首段到达立即出现临时 v1 版本号',
  )
  await act(async () => {
    sse.send('delta', { requestId: 'r1', text: '第二段' })
  })
  await waitFor(() => area?.value === '第一段第二段', '继续实时展示')
  await act(async () => {
    sse.send('done', { requestId: 'r1', text: '第一段第二段', durationMs: 1 })
  })
  await waitDone(tZh)
  assert.equal(readResultText(), '第一段第二段', '完成后落 v1 文本')
  assert.deepEqual(
    [...document.querySelectorAll('.dsh-po-compare .dsh-po-versions button')].map(
      (button) => button.textContent,
    ),
    ['v1'],
    '完成后仍是唯一的 v1',
  )
})

test('流式继续优化：等待时保留上一版，首段到达立即出现 v2 并实时更新', async () => {
  const sse = controlledSse()
  let call = 0
  stubFetch(() => {
    call += 1
    if (call === 1) {
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '第一版', durationMs: 1 }))
    }
    return Promise.resolve(sse.response)
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  await clickAction('continueOptimize')
  const direction = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(direction !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(direction, '更简洁一些')
  })
  await clickAction('iterateSubmit')
  await waitFor(() => hasAction('stop'), '进入运行期')
  assert.equal(readResultText(), '第一版', '等待时当前版本与结果保持不变')
  assert.deepEqual(
    [...document.querySelectorAll('.dsh-po-compare .dsh-po-versions button')].map(
      (button) => button.textContent,
    ),
    ['v1'],
    '等待时不新增版本号',
  )
  await act(async () => {
    sse.send('delta', { requestId: 'r2', text: '第二段' })
  })
  await waitFor(
    () =>
      [...document.querySelectorAll('.dsh-po-compare .dsh-po-versions button')].some(
        (button) => button.textContent === 'v2',
      ),
    '首段到达立即出现 v2',
  )
  assert.equal(readResultText(), '第二段', 'v2 结果框实时展示')
  await act(async () => {
    sse.send('done', { requestId: 'r2', text: '第二段全文', durationMs: 2 })
  })
  await waitDone(tZh)
  assert.equal(readResultText(), '第二段全文', '完成后 v2 落全文')
  assert.deepEqual(
    [...document.querySelectorAll('.dsh-po-compare .dsh-po-versions button')].map(
      (button) => button.textContent,
    ),
    ['v2', 'v1'],
    '完成后一次性落 v2 并倒序',
  )
})

test('手动停止回到 READY 后，再点优化才重新请求', async () => {
  const requests: string[] = []
  stubFetch((init) => {
    requests.push('optimize')
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      if (requests.length === 2) {
        resolve(
          new Response(JSON.stringify({ requestId: 'r2', text: '第二次结果', durationMs: 1 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }
    })
  })
  await mount('把这句话改得更礼貌')
  await waitFor(() => findAction('stop') !== undefined, '自动开始运行')
  await clickAction('stop')
  await waitFor(() => findAction('start') !== undefined, '停止后出现优化')
  await clickAction('start')
  await waitFor(() => requests.length === 2, '再次点击后重新请求')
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
  assert.equal(hasAction('start'), false, '运行中不应出现优化')
  assert.ok(hasAction('stop'), '运行中应只有停止')
  // 运行期三区（06 §3/§4）：优化区有区域头「优化工作区」，始终展开且不可折叠。
  const optRegion = document.querySelector('[data-dsh-po-opt-region]')
  assert.ok(optRegion !== null, '运行期应渲染优化工作区')
  assert.equal(optRegion.querySelector('details'), null, '优化区不再使用 details 外壳')
  assert.equal(
    document.querySelector('[data-dsh-po-opt-details]'),
    null,
    '优化区不再暴露 details 锚点',
  )
  const optHead = optRegion.querySelector<HTMLElement>('[data-dsh-po-region-head]')
  assert.ok(optHead !== null, '优化区应有区域头')
  assert.equal(optHead.getAttribute('aria-disabled'), null, '优化区区域头不带 aria-disabled')
  assert.equal(optHead.getAttribute('tabindex'), null, '优化区区域头不可聚焦')
  assert.equal(optHead.tagName, 'DIV', '优化区区域头不是 summary')
  assert.equal(
    optHead.querySelector('[data-dsh-po-region-arrow]'),
    null,
    '优化区恒展开、不可折叠，区域头不显示箭头',
  )
  assert.equal(
    optHead.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('result.optimizeRegion'),
    '运行期区域头为「优化工作区」',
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
    foot.querySelector('[data-dsh-po-status="running"]')?.getAttribute('aria-live'),
    'polite',
    '运行期状态位应负责 polite 播报',
  )
  assert.equal(
    foot.querySelector('[data-dsh-po-actions]'),
    null,
    '运行期底部信息行渲染状态位，不渲染动作行',
  )
  assert.equal(optRegion.querySelectorAll('[role="tab"]').length, 0, '运行期不应有视图 tab')
  assert.equal(optRegion.querySelector('[data-dsh-po-segrow]'), null, '运行期不应有分段切换行')
  assert.equal(
    optRegion.querySelector('textarea[data-dsh-po-result]'),
    null,
    '首段内容到达前不渲染结果 textarea',
  )
  assert.equal(
    document.querySelectorAll('[data-dsh-po-opt-region] [data-dsh-po-action]').length,
    0,
    '运行期不渲染结果动作按钮',
  )
  // 首组运行期无历史也常显历史区，标题计数为 0，锁定且保持默认折叠。
  const history = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(history !== null, '首组运行期也显示历史区')
  assert.equal(history.open, false, '历史区默认折叠')
  // 计数从标题文字拆到区域头 meta 槽位，可见文字仍是「历史优化（0）」。
  assert.equal(
    history.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('history.titlePrefix'),
    '无历史时标题只剩「历史优化」前缀',
  )
  assert.equal(
    history.querySelector('[data-dsh-po-history-count]')?.textContent?.trim(),
    tZh('history.countLabel', { count: 0 }),
    '无历史时 meta 槽位显示「（0）」',
  )
  assert.equal(
    history.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期历史区 summary 锁定',
  )
  // 三区固定顺序：原始 → 优化 → 历史。
  const original = document.querySelector('details[data-dsh-po-original]')
  assert.ok(original !== null, '应渲染原始区')
  assert.ok(
    (original.compareDocumentPosition(optRegion) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    '原始区在优化区之前',
  )
  assert.ok(
    (optRegion.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    '优化区在历史区之前',
  )
})

test('请求失败后渲染错误文案与优化按钮', async () => {
  stubFetch(() => Promise.reject(new Error('网络断了')))
  await mount('把这句话改得更礼貌')
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  const errorBlock = document.querySelector('[data-dsh-po-opt-region] [data-dsh-po-error]')
  assert.ok(errorBlock !== null, '错误块应位于优化工作区内容位')
  assert.ok(
    errorBlock.querySelector('[data-dsh-po-banner="error"]') !== null,
    '错误横幅应位于优化区错误块内',
  )
  assert.equal(
    document.querySelector('[data-dsh-po-compare] > [data-dsh-po-banner="error"]'),
    null,
    '错误横幅不应渲染在 compare 顶部（原始区之前）',
  )
  assert.ok(document.querySelector('.dsh-po-error-text') !== null, '应渲染错误文案')
  assert.ok(hasAction('start'), '应有优化按钮')
  assert.equal(hasAction('retry'), false, '不再有重试按钮')
})

test('无主区「优化方向」输入；原始区默认折叠、可展开、只读', async () => {
  const draft = '第一行\n\n  缩进行\n末行'
  await mountDone(draft)
  assert.equal(document.querySelector('#dsh-po-direction'), null, '主区不应再有方向输入')
  const original = document.querySelector<HTMLDetailsElement>('details.dsh-po-original')
  assert.ok(original !== null, '原始区应是可折叠控件并常驻')
  assert.equal(original.open, false, '原始区默认折叠')
  const pre = original.querySelector('pre[data-dsh-po-original-text]')
  assert.equal(pre?.textContent, draft, '原始区应保留空白与换行、不截断')
  assert.equal(pre?.getAttribute('contenteditable'), null, '原始区只读')
  // jsdom 不级联样式表，单层滚动（t16）改为核对注入样式表的规则本身。
  assert.doesNotMatch(STYLES, /\.dsh-po-textbox\s*\{[^}]*max-height:/, '原始区不再限高（单层滚动）')
  assert.doesNotMatch(STYLES, /\.dsh-po-textbox\s*\{[^}]*overflow:\s*auto/, '原始区不再内部滚动')
  await clickSummary(original)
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
  const start = findAction('optimize')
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
  const continueButton = findAction('continueOptimize')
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
  const confirm = findAction('iterateSubmit')
  assert.ok(confirm !== undefined, '应有提交按钮')
  assert.equal(confirm?.disabled, true, '方向为空时应禁用提交')

  // 填入方向后确认可用。
  await act(async () => {
    setInputValue(textarea, '压缩到 3 条')
  })
  assert.equal(findAction('iterateSubmit')?.disabled, false, '填入方向后应可确认')

  // Esc 只关闭模态框，不关闭卡片、不丢弃版本（规格 06 §14）。
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(document.querySelector('.dsh-po-modal'), null, 'Esc 应关闭模态框')
  assert.ok(document.querySelector('[data-dsh-po-card]') !== null, 'Esc 不应关闭卡片')
  assert.ok(hasAction('continueOptimize'), '版本应保留')
})

test('继续优化设置界面底部只有提交，关闭走标题旁 X（等同取消、不改选中）', async () => {
  // 这一例断言渲染出来的真实中文文案（键在、值被改歪要转红），整条用例走 tZh。
  await mountDone('把这句话改得更礼貌', { t: tZh })
  await clickAction('continueOptimize')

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
  assert.ok(hasAction('continueOptimize'), '关闭 X 不应丢弃版本')
})

test('模态框方向超过 450 字符时显示计数', async () => {
  await mountDone('把这句话改得更礼貌')
  await clickAction('continueOptimize')

  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')

  // 阈值内（恰好 450 字符）不显示计数。
  await act(async () => {
    setInputValue(textarea, 'a'.repeat(450))
  })
  assert.equal(document.querySelector('.dsh-po-counter'), null, '450 字符时不应显示计数')

  // 超过阈值显示计数。
  await act(async () => {
    setInputValue(textarea, 'a'.repeat(460))
  })
  const counter = document.querySelector('.dsh-po-counter')
  assert.ok(counter !== null, '超过 450 字符应显示计数')
  assert.ok(
    counter?.textContent?.includes('direction.counter') === true,
    '计数应使用 direction.counter 文案',
  )
})

test('DONE 态方向超限时预检拦截：提交禁用、不发请求、留在 DONE', async () => {
  let optimizeCalls = 0
  stubFetch(() => {
    optimizeCalls += 1
    return Promise.resolve(
      new Response(JSON.stringify({ requestId: 'r1', text: '结果 1', durationMs: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  assert.equal(optimizeCalls, 1, '首次打开只发一次优化请求')

  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, 'a'.repeat(501))
  })
  const submit = findAction('iterateSubmit')
  assert.ok(submit !== undefined, '应有提交按钮')
  assert.equal(submit?.disabled, true, '方向超过 500 字符时提交应禁用')
  await act(async () => {
    submit?.click()
  })

  assert.equal(optimizeCalls, 1, '预检不通过不应发出优化请求')
  assert.ok(hasAction('continueOptimize'), '应留在 DONE 原态')
  assert.ok(document.querySelector('.dsh-po-modal') !== null, '模态框保持打开')
  assert.equal(
    document.querySelector('[data-dsh-po-banner="error"]'),
    null,
    '预检拦截不应出现错误横幅',
  )
})

test('迭代模板缺失时继续优化预检拦截：提交禁用、不发请求、留在 DONE', async () => {
  let optimizeCalls = 0
  const templatesWithoutIterate = {
    ...templatesBody,
    templates: templatesBody.templates.filter((item) => item.id !== 'iterate-general'),
  }
  globalThis.fetch = (async (input: string | URL | Request) => {
    let url: string
    if (typeof input === 'string') url = input
    else if (input instanceof URL) url = input.href
    else url = input.url
    if (url.endsWith('/templates')) {
      return new Response(JSON.stringify(templatesWithoutIterate), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    optimizeCalls += 1
    return new Response(JSON.stringify({ requestId: 'r1', text: '结果 1', durationMs: 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  assert.equal(optimizeCalls, 1, '首次打开只发一次优化请求')

  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, '压缩到 3 条')
  })
  const submit = findAction('iterateSubmit')
  assert.ok(submit !== undefined, '应有提交按钮')
  assert.equal(submit?.disabled, true, '迭代模板缺失时提交应禁用')
  await act(async () => {
    submit?.click()
  })

  assert.equal(optimizeCalls, 1, '预检不通过不应发出优化请求')
  assert.ok(hasAction('continueOptimize'), '应留在 DONE 原态')
  assert.equal(
    document.querySelector('[data-dsh-po-banner="error"]'),
    null,
    '预检拦截不应出现错误横幅',
  )
})

test('DONE 态继续优化失败：横幅显示通用失败文案且不展示错误码，结果保留', async () => {
  let optimizeCalls = 0
  stubFetch(() => {
    optimizeCalls += 1
    if (optimizeCalls === 1) {
      return Promise.resolve(
        new Response(JSON.stringify({ requestId: 'r1', text: '结果 1', durationMs: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.reject(new Error('网络断了'))
  })
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)

  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, '压缩到 3 条')
  })
  await clickAction('iterateSubmit')
  await waitFor(() => document.querySelector('[data-dsh-po-banner="error"]') !== null, '失败横幅')

  const banner = document.querySelector('[data-dsh-po-banner="error"]')
  assert.equal(banner?.textContent, zhText('error.banner'), '横幅应显示通用失败文案')
  assert.equal(banner?.getAttribute('role'), 'alert', '失败横幅使用 alert 语义')
  assert.ok(hasAction('continueOptimize'), '失败后留在 DONE，仍可继续优化')
  assert.equal((await openDraftView()).value, '结果 1', '失败后结果保留')
  const bodyText = document.body.textContent ?? ''
  assert.equal(bodyText.includes('error.code'), false, 'DONE 态不展示 error.code 文案')
  assert.equal(bodyText.includes('E_INTERNAL'), false, 'DONE 态不展示错误码 E_INTERNAL')
})

test('DONE 信息层级：原始折叠在前、结果在后，无组标题与元信息行，无分隔线，无「当前选中版本」标签', async () => {
  await mountDone('把这句话改得更礼貌')
  const compare = document.querySelector('[data-dsh-po-compare]')
  assert.ok(compare !== null, '应渲染对照区')
  const original = compare.querySelector('pre[data-dsh-po-original-text]')
  const resultPanel = compare.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.equal(original?.textContent, '把这句话改得更礼貌')
  assert.equal(resultPanel?.value, '优化后的提示词', 'DONE 结果框为可编辑 textarea')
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

test('DONE 顶部模板条常显模板下拉，只服务下一次优化', async () => {
  await mountDone('把这句话改得更礼貌')
  const templateBar = document.querySelector('[data-dsh-po-template-bar]')
  assert.ok(templateBar !== null, '应有顶部模板条锚点')
  const select = document.querySelector('[data-dsh-po-template]')
  assert.ok(select !== null, '模板下拉应存在')
  assert.ok(templateBar?.contains(select) === true, '模板下拉应在顶部模板条内')
  // 底部运行栏不再承载模板下拉（#87 D3 → R1 上提）。
  const runbar = document.querySelector('[data-dsh-po-runbar]')
  assert.equal(runbar?.contains(select), false, '模板下拉不应在底部运行栏内')
  // 顶部模板条位于可滚动主体首行（随主体滚动），且在对照区之前（FR-46）。
  const cardBody = document.querySelector('.dsh-po-card__body')
  assert.equal(cardBody?.firstElementChild, templateBar, '模板条应为可滚动主体首行')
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

test('DONE 结果区只有单一可编辑 textarea：无切换控件，文本即当前 version.text', async () => {
  await mountDone('把这句话改得更礼貌')
  const editable = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.ok(editable !== null, 'DONE 应渲染可编辑 textarea')
  assert.ok(editable?.classList.contains('dsh-po-src-edit') === true, '结果框用 .src-edit')
  assert.equal(editable?.value, '优化后的提示词', '文本为当前 version.text')
  assert.equal(editable?.readOnly, false, 'DONE 结果可编辑')
  assert.equal(editable?.getAttribute('aria-live'), null, 'DONE 结果 textarea 不设 aria-live')
  assert.equal(document.querySelector('pre[data-dsh-po-result]'), null, '不应渲染只读结果 pre')
  assert.equal(document.querySelector('[data-dsh-po-segrow]'), null, '不应渲染分段切换行')
  assert.equal(document.querySelector('[role="tablist"]'), null, '不应渲染 tablist')
  assert.equal(document.querySelectorAll('[role="tab"]').length, 0, '不应渲染视图 tab')
  assert.equal(document.querySelector('#dsh-po-result-tab-result'), null)
  assert.equal(document.querySelector('#dsh-po-result-tab-edit'), null)
  assert.equal(
    document.querySelectorAll('textarea[data-dsh-po-result]').length,
    1,
    '结果 textarea 唯一',
  )
})

test('DONE 的复制/替换/继续优化在优化区右下角，只有继续优化是主按钮', async () => {
  await mountDone('把这句话改得更礼貌')
  const resultRow = document.querySelector('[data-dsh-po-opt-region] [data-dsh-po-actions]')
  assert.ok(resultRow !== null, '结果区应有右下角动作行')
  const copy = findAction('copy')
  const replace = findAction('replace')
  const cont = findAction('continueOptimize')
  assert.ok(copy !== undefined, '应有复制按钮')
  assert.ok(replace !== undefined, '应有替换按钮')
  assert.ok(cont !== undefined, '应有继续优化按钮')
  assert.ok(resultRow?.contains(copy) === true, '复制应在结果动作行')
  assert.ok(resultRow?.contains(replace) === true, '替换应在结果动作行')
  assert.ok(resultRow?.contains(cont) === true, '继续优化应在结果动作行')
  const footer = document.querySelector('.dsh-po-card__footer')
  assert.equal(footer?.contains(copy), false, '复制不应在底部按钮区')
  assert.equal(footer?.contains(replace), false, '替换不应在底部按钮区')
  assert.ok(cont?.classList.contains('dsh-po-btn--primary') === true, '继续优化应为唯一主按钮')
  assert.ok(copy?.classList.contains('dsh-po-btn--primary') === false, '复制应为次按钮')
  assert.ok(replace?.classList.contains('dsh-po-btn--primary') === false, '替换应为次按钮')
  const footerDone = findAction('optimize')
  assert.ok(footerDone !== undefined, '底部应有优化按钮')
  assert.ok(
    footerDone?.classList.contains('dsh-po-btn--primary') === false,
    '底部优化与「继续优化」同义，不再做主按钮',
  )
})

test('运行态与就绪态底部只有停止/开始，没有【关闭】', async () => {
  stubFetch((init) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })
  })
  await mount('把这句话改得更礼貌')
  await waitFor(() => findAction('stop') !== undefined, '运行中')
  assert.deepEqual(footerLabels(), ['action.stop'], '运行态底部只有停止')
  assertNoFooterClose('运行态')
  await clickAction('stop')
  await waitFor(() => findAction('start') !== undefined, '停止后回到就绪')
  assert.deepEqual(footerLabels(), ['action.optimize'], '就绪底部只有优化')
  assertNoFooterClose('就绪')
})

test('运行态底部只有停止，没有【关闭】', async () => {
  stubFetch(() => new Promise<Response>(() => undefined))
  await mount('把这句话改得更礼貌')
  await waitFor(() => hasAction('stop'), '运行中')
  assert.deepEqual(footerLabels(), ['action.stop'], '运行底部只有停止')
  assertNoFooterClose('运行')
})

test('DONE 底部只有优化，没有【关闭】', async () => {
  const footerT: Translate = (key, params) =>
    key === 'footer.defaultModel' ? '默认模型' : t(key, params)
  await mountDone('把这句话改得更礼貌', { t: footerT, legacyModelLabel: 'legacy/model' })
  assert.deepEqual(footerLabels(), ['action.optimize'], 'DONE 底部按钮')
  assertNoFooterClose('DONE')
  const footer = document.querySelector('.dsh-po-card__footer')
  const children = footer === null ? [] : [...footer.children]
  assert.deepEqual(
    children.map((node) => node.className),
    ['dsh-po-foot-model', 'dsh-po-runbar'],
    'DONE 底部应为单行：模型名 + 运行栏同一 flex 行（不换行）',
  )
  assert.equal((children[0]?.textContent ?? '').trim(), '默认模型', 'DONE 底部固定显示默认模型')
  const runbar = footer?.querySelector('[data-dsh-po-runbar]')
  const optimize = findAction('optimize')
  assert.ok(optimize !== undefined, '应有优化按钮')
  assert.ok(runbar?.contains(optimize) === true, 'DONE 主按钮应在运行栏内（与模型名同一行）')
})

test('ERROR 底部只有优化，没有【关闭】', async () => {
  stubFetch(() => Promise.reject(new Error('网络断了')))
  await mount('把这句话改得更礼貌')
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  assert.deepEqual(footerLabels(), ['action.optimize'], 'ERROR 底部只有优化')
  assert.ok(document.querySelector('#dsh-po-history') !== null, '首次失败也显示历史区')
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
  assert.deepEqual(kinds(footer), ['optimize'], '底部只承载主按钮 optimize，不承载复制/替换')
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
  const historyRow = entry.querySelector('.dsh-po-actions--result')
  assert.ok(historyRow !== null, '历史组动作行应贴结果右下角')
  assert.deepEqual(kinds(historyRow), ['copy', 'replace'], '历史组动作行是复制 → 替换')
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
    await clickAction('copy')
    assert.deepEqual(clipboard.writes, ['优化后的提示词'], '复制内容应是当前选中版本全文')
    assert.equal(actionLabel('copy'), t('action.copied'), '应回显已复制')
  } finally {
    clipboard.restore()
  }
})

test('历史组复制回显「已复制」并在 2 秒后恢复，同一时刻只回显被点组', async () => {
  const clipboard = stubClipboard()
  try {
    await mountWithGroups(3, tZh)
    const details = await openHistory()
    const entries = [...details.querySelectorAll<HTMLElement>('.dsh-po-history')]
    const first = entries[0]
    const second = entries[1]
    assert.ok(first !== undefined && second !== undefined, '历史应有 2 组')
    const firstText = first.querySelector('pre[data-dsh-po-result]')?.textContent ?? ''
    const secondText = second.querySelector('pre[data-dsh-po-result]')?.textContent ?? ''

    await clickActionIn(first, 'copy')
    assert.equal(actionLabelIn(first, 'copy'), tZh('action.copied'), '被点组按钮文本应切为已复制')
    assert.equal(actionLabelIn(second, 'copy'), tZh('action.copy'), '另一组仍是复制')
    assert.deepEqual(clipboard.writes, [firstText], '复制内容是所选组当前显示文本')

    await clickActionIn(second, 'copy')
    assert.equal(actionLabelIn(second, 'copy'), tZh('action.copied'), '换组后新组回显')
    assert.equal(actionLabelIn(first, 'copy'), tZh('action.copy'), '前一组立即恢复复制')

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100))
    })
    assert.equal(actionLabelIn(second, 'copy'), tZh('action.copy'), '2 秒后恢复复制')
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
    const details = await openHistory()
    const entry = details.querySelector<HTMLElement>('.dsh-po-history')
    assert.ok(entry !== null, '应有历史组条目')
    await clickActionIn(entry, 'copy')
    assert.equal(actionLabelIn(entry, 'copy'), tZh('action.copy'), '失败时按钮文案不变')
    assert.equal(actionLabelIn(entry, 'copy'), tZh('action.copy'), '失败不回显已复制')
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
    assert.equal(actionLabel('copy'), t('action.copied'), '应回显已复制')
  } finally {
    clipboard.restore()
  }
})

test('运行期焦点在结果区时 Ctrl+C 复制当前流式显示文本', async () => {
  const clipboard = stubClipboard()
  try {
    const sse = controlledSse()
    stubFetch(() => Promise.resolve(sse.response))
    await mount('把这句话改得更礼貌', { t: tZh })
    await waitFor(() => hasAction('stop'), '进入运行期')
    await act(async () => {
      sse.send('delta', { requestId: 'r1', text: '第一段' })
    })
    await waitFor(
      () => document.querySelector('textarea[data-dsh-po-result]') !== null,
      '首段到达显示结果框',
    )
    const result = await openDraftView()
    await act(async () => {
      result.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }))
    })
    assert.deepEqual(clipboard.writes, ['第一段'], '应复制当前流式显示文本')
  } finally {
    clipboard.restore()
  }
})

test('草稿未变化时点替换直接写回并回显已替换', async () => {
  const written: string[] = []
  await mountDone('把这句话改得更礼貌', { setDraft: (text) => written.push(text) })
  await clickAction('replace')
  assert.deepEqual(written, ['优化后的提示词'], '应整段写回当前选中版本')
  assert.equal(actionLabel('replace'), t('action.replaced'), '应回显已替换')
})

test('草稿已变化时先确认；取消则不写回并提示原因', async () => {
  const written: string[] = []
  const asked = stubConfirm(false)
  await mountDone('把这句话改得更礼貌', {
    draftRev: 2,
    setDraft: (text) => written.push(text),
  })
  await clickAction('replace')
  assert.equal(asked.length, 1, '应弹一次确认')
  assert.deepEqual(written, [], '取消后不写回')
  assert.ok(document.body.textContent?.includes('replace.notWritten') === true, '应说明未写回原因')
  assert.ok(hasAction('copy'), '结果仍可复制')
})

test('草稿已变化但确认后整段写回', async () => {
  const written: string[] = []
  stubConfirm(true)
  await mountDone('把这句话改得更礼貌', {
    draftRev: 2,
    setDraft: (text) => written.push(text),
  })
  await clickAction('replace')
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
  await clickAction('replace')
  assert.equal(calls, 1)
  assert.ok(document.body.textContent?.includes('replace.failed') === true, '应提示替换未生效')
  assert.equal(actionLabel('replace'), t('action.replace'), '不应回显已替换')
})

test('写回后再次点替换不会把自身引起的变化当成用户改动', async () => {
  const asked = stubConfirm(false)
  await mountDone('把这句话改得更礼貌', { setDraft: () => undefined, syncDraft: true })
  await clickAction('replace')
  await clickAction('replace')
  assert.equal(asked.length, 0, '替换自身递增的 draftRev 不应触发确认')
})

test('宿主不支持写回时隐藏替换并提示手动粘贴', async () => {
  await mountDone('把这句话改得更礼貌', { setDraft: undefined })
  assert.ok(document.body.textContent?.includes('replace.manualPaste') === true, '应提示手动粘贴')
  assert.equal(hasAction('replace'), false, '不应渲染替换按钮')
  assert.ok(hasAction('copy'), '复制仍然可用')
})

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** 可控 SSE 响应：测试按需推 start / delta / done 帧。 */
function controlledSse(): {
  readonly response: Response
  readonly send: (event: string, data: unknown) => void
} {
  const encoder = new TextEncoder()
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
  })
  return {
    response: new Response(stream, {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    }),
    send: (event, data) => {
      controller?.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
    },
  }
}

/** 请求挂起，直到 AbortController 中止才拒绝，模拟「运行中」状态。 */
function hangingFetch(init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
  })
}

/** 首个请求返回 r1 结果，后续请求挂起（模拟「新组运行中」）。 */
function stubFirstThenHang(): void {
  let call = 0
  stubFetch((init) => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return hangingFetch(init)
  })
}

/** 首个请求返回 r1 结果，后续请求返回悬挂 Promise，由返回的 release 手动放行 r2。 */
function stubFirstThenRelease(): () => void {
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
  return () => release?.()
}

/** 点击「恢复为当前」并读回编辑框内容（`message` 逐字沿用原断言文案）。 */
async function restoreAndRead(message: string): Promise<string | undefined> {
  const restore = findAction('restore')
  assert.ok(restore !== undefined, message)
  await act(async () => {
    restore?.click()
  })
  const result = await openDraftView()
  return result?.value
}

test('继续优化模态框 portal 到 body，Esc 后焦点回到触发按钮', async () => {
  await mountDone('把这句话改得更礼貌')
  const trigger = findAction('continueOptimize')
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
  await clickAction('optimize')
  await waitFor(() => hasAction('stop'), '运行中出现停止按钮')
  // 运行期：旧组已进历史，首段内容到达前不渲染结果框。
  assert.equal(
    document.querySelector('pre[data-dsh-po-held-version]'),
    null,
    '运行期旧组不应留在当前位',
  )
  assert.equal(
    document.querySelector('[data-dsh-po-opt-region] textarea[data-dsh-po-result]'),
    null,
    '首段内容到达前不渲染结果框',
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
    document.querySelector('.dsh-po-history [data-dsh-po-result]')?.textContent,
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
  assert.equal(await restoreAndRead('应有恢复为当前'), '结果 1', '恢复后应展示旧组结果')
})

test('停止新组后回到空结果态，旧组留在历史且无回滚横幅', async () => {
  stubFirstThenHang()
  await mount('把这句话改得更礼貌')
  await waitDone()
  await clickAction('optimize')
  await waitFor(() => hasAction('stop'), '运行中出现停止按钮')
  await clickAction('stop')
  await waitFor(() => hasAction('start'), '停止后回到可优化态')
  assert.equal(document.querySelector('.dsh-po-banner'), null, '不应出现回滚横幅')
  assert.ok(document.body.textContent?.includes('state.ready') === true, '应为空结果态')

  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '旧组应留在历史')
  assert.equal(details.open, false, '历史区默认折叠')
  assert.equal(document.querySelectorAll('.dsh-po-history').length, 1, '历史区应有 1 组')

  assert.equal(await restoreAndRead('空结果态仍可恢复为当前'), '结果 1', '恢复后应展示旧组结果')
})

test('继续优化停止后保留结果并显示已停止横幅', async () => {
  stubFirstThenHang()
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)

  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, '压缩到 3 条')
  })
  await clickAction('iterateSubmit')
  await waitFor(() => hasAction('stop'), '运行中出现停止按钮')
  await clickAction('stop')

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
  assert.ok(hasAction('continueOptimize'), '仍可继续优化')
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
  await clickAction('optimize')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-history').length === 1,
    '第 2 组完成后出现历史区',
  )

  await clickAction('optimize')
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
  const restore = findAction('restore')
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

test('新组失败后历史区仍可展开，底部为优化', async () => {
  let call = 0
  stubFetch(() => {
    call += 1
    if (call === 1)
      return Promise.resolve(jsonResponse({ requestId: 'r1', text: '结果 1', durationMs: 1 }))
    return Promise.reject(new Error('网络断了'))
  })
  await mount('把这句话改得更礼貌')
  await waitDone()
  await clickAction('optimize')
  await waitFor(() => document.querySelector('.dsh-po-empty[role="alert"]') !== null, '错误块')
  assert.deepEqual(footerLabels(), ['action.optimize'], '失败后底部优化')

  const details = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(details !== null, '历史区不应被错误态吞掉')
  assert.equal(details.open, false, '历史区默认折叠')
  assert.equal(document.querySelectorAll('.dsh-po-history').length, 1, '历史区应有 1 组')

  assert.equal(await restoreAndRead('错误态仍可恢复为当前'), '结果 1', '恢复后应展示旧组结果')
})

test('继续优化运行期标题使用当前组号', async () => {
  stubFirstThenHang()
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, '压缩到 3 条')
  })
  await clickAction('iterateSubmit')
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
    await clickAction('continueOptimize')
    const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
    assert.ok(textarea !== null, '应有方向输入框')
    await act(async () => {
      setInputValue(textarea, '压缩')
    })
    await clickAction('iterateSubmit')
  }

  await fillAndConfirm()
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 版本条',
  )
  const bar = document.querySelector('.dsh-po-compare .dsh-po-versions')
  assert.equal(bar?.getAttribute('aria-label'), 'version.groupLabel', '当前版本条应有 aria-label')

  await fillAndConfirm()
  await waitFor(() => hasAction('stop'), '运行中')
  const chips = [...document.querySelectorAll<HTMLButtonElement>('.dsh-po-versions button')]
  assert.ok(chips.length >= 2, '运行中应保留版本条')
  assert.ok(
    chips.every((button) => button.disabled),
    '运行中版本条应禁用',
  )
})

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
    await clickAction('optimize')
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

  await clickSummary(details)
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

  await clickSummary(details)
  assert.equal(details.open, false, '再次点摘要后收起')
})

test('首组完成后历史区展开显示空态文案', async () => {
  await mountDone('把这句话改得更礼貌', { t: tZh })
  const details = await openHistory()
  const empty = details.querySelector('[data-dsh-po-history-empty]')
  assert.ok(empty !== null, '无历史时应渲染空态节点')
  assert.equal(empty.textContent?.trim(), tZh('history.empty'), '空态文案应为 history.empty')
})

test('t31 优化工作区结构与静态展开：标题、行1组号+版本、单一结果 textarea', async () => {
  await mountDone('把这句话改得更礼貌', { t: tZh })
  const region = document.querySelector<HTMLElement>('[data-dsh-po-opt-region]')
  assert.ok(region !== null, '优化工作区应存在')
  assert.equal(region.querySelector('details'), null, '优化工作区不再使用 details')
  assert.equal(
    document.querySelector('[data-dsh-po-opt-details]'),
    null,
    '不再暴露优化区 details 锚点',
  )
  const optHead = region.querySelector<HTMLElement>('[data-dsh-po-region-head]')
  assert.ok(optHead !== null, '优化区应有区域头')
  assert.equal(optHead.tagName, 'DIV', '优化区区域头不是 summary')
  assert.equal(optHead.getAttribute('aria-disabled'), null, '优化区区域头不带 aria-disabled')
  assert.equal(optHead.getAttribute('tabindex'), null, '优化区区域头不可聚焦')
  assert.equal(
    optHead.querySelector('[data-dsh-po-region-arrow]'),
    null,
    '恒展开的优化区区域头不显示箭头',
  )
  assert.equal(
    optHead.querySelector('[data-dsh-po-region-title]')?.textContent?.trim(),
    tZh('result.optimizeRegion'),
    '区域头标题为「优化工作区」',
  )
  // 行1：当前优化组 N + 紧邻版本号（单版本也显示 v1）
  const head = region.querySelector('[data-dsh-po-opt-head]')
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
  // 结果框：唯一 textarea，无切换控件，无最小高。
  const resultBox = region.querySelector<HTMLTextAreaElement>(
    'textarea.dsh-po-src-edit[data-dsh-po-result]',
  )
  assert.ok(resultBox !== null, '结果框应为 textarea.dsh-po-src-edit')
  assert.equal(region.querySelector('pre[data-dsh-po-result]'), null, '不应有只读结果 pre')
  assert.equal(region.querySelector('[data-dsh-po-segrow]'), null, '不应有行2 分段控件')
  assert.equal(region.querySelectorAll('[role="tab"]').length, 0, '不应有视图 tab')
  assert.doesNotMatch(STYLES, /\.dsh-po-doc-md\s*\{/, '只读结果框类已删除')
  assert.doesNotMatch(
    STYLES,
    /\.dsh-po-src-edit\s*\{[^}]*min-height:/,
    '结果 textarea 不设 min-height',
  )

  // 点击区域头不改变结构，内容始终展开。
  await act(async () => {
    optHead.click()
  })
  assert.equal(region.querySelector('details'), null, '点击区域头后仍无 details')
  assert.ok(
    region.querySelector('textarea.dsh-po-src-edit[data-dsh-po-result]') !== null,
    '点击区域头后内容仍可见',
  )
})

test('DONE 优化区始终展开且不可折叠，跨相位保持静态结构', async () => {
  const release = stubFirstThenRelease()
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  const before = document.querySelector<HTMLElement>('[data-dsh-po-opt-region]')
  assert.ok(before !== null, 'DONE 应有优化区')
  assert.equal(before.querySelector('details'), null, 'DONE 优化区没有 details')

  // 进入运行期：优化区仍为静态展开结构。
  await clickAction('optimize')
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const running = document.querySelector<HTMLElement>('[data-dsh-po-opt-region]')
  assert.ok(running !== null, '运行期优化区应存在')
  assert.equal(running.querySelector('details'), null, '运行期优化区没有 details')
  assert.equal(
    running.querySelector('[data-dsh-po-region-head]')?.tagName,
    'DIV',
    '运行期优化区区域头不是 summary',
  )
  assert.equal(
    document.querySelector('textarea[data-dsh-po-result]'),
    null,
    '首段内容到达前不渲染结果 textarea',
  )
  assert.equal(
    document.querySelector('[data-dsh-po-opt-region] pre[data-dsh-po-result]') === null,
    true,
    '运行期不渲染只读 pre',
  )

  // 完成回到 DONE 后结构不变。
  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  const after = document.querySelector<HTMLElement>('[data-dsh-po-opt-region]')
  assert.ok(after !== null, '完成后优化区应存在')
  assert.equal(after.querySelector('details'), null, '完成后优化区仍无 details')
})

test('跨相位同构：DONE 与运行期共用 compare 容器、底部信息行与单一原始块', async () => {
  const release = stubFirstThenRelease()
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
  assert.equal(
    document.querySelector('details[data-dsh-po-opt-details]'),
    null,
    'DONE 优化区不再使用 details',
  )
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

  await clickAction('optimize')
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
  const runningRegion = document.querySelector<HTMLElement>('[data-dsh-po-opt-region]')
  assert.ok(runningRegion !== null, '运行期应有优化区')
  assert.equal(runningRegion.querySelector('details'), null, '运行期优化区没有 details')
  assert.equal(
    runningRegion.querySelector('[data-dsh-po-region-arrow]'),
    null,
    '运行期优化区区域头同样不显示箭头',
  )

  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  assert.equal(
    document.querySelector('[data-dsh-po-opt-region] details'),
    null,
    '完成后优化区仍无 details',
  )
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
  await clickSummary(before)
  assert.equal(before.open, true, '手动展开原始区')

  // 进入运行期：原始区锁定，但保留用户展开态，不被强制折叠（06 §4）。
  await clickAction('optimize')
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
  const before = await openHistory()
  assert.equal(before.open, true, '先展开历史区')

  await clickAction('optimize')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-history').length === 2,
    '第 3 组完成，历史 2 组',
  )
  const after = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(after !== null, '新组完成后仍有历史区')
  assert.equal(after.open, true, '换相位与再次优化不重置历史区开合，仍保持展开')
})

test('历史区展开后进入运行期保持展开且锁定，完成后仍展开', async () => {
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
  const before = await openHistory()
  assert.equal(before.open, true, 'DONE 时先展开历史区')

  await clickAction('optimize')
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const running = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.ok(running !== null, '运行期仍有历史区')
  assert.equal(running.open, true, '运行期历史区锁定但保持展开')
  assert.equal(
    running.querySelector('summary')?.getAttribute('aria-disabled'),
    'true',
    '运行期历史区 summary 锁定',
  )

  await act(async () => {
    release?.()
  })
  await waitDone(tZh)
  const after = document.querySelector<HTMLDetailsElement>('#dsh-po-history')
  assert.equal(after?.open, true, '完成后历史区仍保持展开')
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
  await clickAction('continueOptimize')
  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(textarea, '更短一些')
  })
  await clickAction('iterateSubmit')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    '组 1 v2 完成',
  )
  // 组 2 的 v1：把组 1 挤入历史。
  await clickAction('optimize')
  await waitFor(() => document.querySelector('#dsh-po-history') !== null, '历史区出现')

  const details = await openHistory()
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
    await clickActionIn(entry, 'copy')
    assert.equal(clipboard.writes.at(-1), '结果 1', '可复制历史 v1 全文')

    await act(async () => {
      entry.querySelectorAll<HTMLButtonElement>('[role="group"] button')[0]?.click()
    })
    await clickActionIn(entry, 'copy')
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
  const shown = entry.querySelector('[data-dsh-po-result]')?.textContent
  assert.ok(shown !== undefined && shown.length > 0, '历史组应显示某版本全文')
  await clickActionIn(entry, 'replace')
  assert.deepEqual(written, [shown], '替换写回历史组当前显示版本全文')
  assert.equal(actionLabelIn(entry, 'replace'), tZh('action.replaced'), '仅被点的历史组回显已替换')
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
  await clickActionIn(entry, 'replace')
  assert.deepEqual(confirms, [tZh('confirm.draftChanged')], '先弹一次草稿已变化的确认')
  assert.deepEqual(written, [], '取消后不写回')
  assert.equal(
    actionLabelIn(entry, 'replace'),
    tZh('action.replace'),
    '取消后按钮仍是替换，无已替换回显',
  )
})

test('恢复历史组为当前后不再处于历史只读态：结果可编辑', async () => {
  await mountWithGroups(2, tZh)
  const details = await openHistory()
  const restore = findActionIn(details, 'restore')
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
  await waitFor(() => hasAction('stop'), '进入运行中')
  assert.equal(observed.signal?.aborted, false, '关闭前请求仍在途')
  await act(async () => {
    document.querySelector<HTMLElement>('[data-dsh-po-backdrop]')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  assert.equal(observed.signal?.aborted, true, '关闭必须先中断在途请求')
})

test('模板清单就绪前关闭：不发起优化请求', async () => {
  let optimizeCalls = 0
  let resolveTemplates: ((response: Response) => void) | undefined
  globalThis.fetch = (async (input: string | URL | Request) => {
    let url: string
    if (typeof input === 'string') url = input
    else if (input instanceof URL) url = input.href
    else url = input.url
    if (url.endsWith('/templates')) {
      return new Promise<Response>((resolve) => {
        resolveTemplates = resolve
      })
    }
    optimizeCalls += 1
    return new Promise<Response>(() => undefined)
  }) as typeof fetch
  let closed = 0
  await mount('把这句话改得更礼貌', {
    onClose: () => {
      closed += 1
    },
  })
  await waitFor(() => resolveTemplates !== undefined, '模板请求已发出')
  await act(async () => {
    document.querySelector<HTMLButtonElement>('.dsh-po-card__close')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  resolveTemplates?.(
    new Response(JSON.stringify(templatesBody), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  )
  await act(async () => {
    await Promise.resolve()
  })
  assert.equal(optimizeCalls, 0, '模板就绪前关闭不应补发优化请求')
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
  await clickAction('replace')
  assert.deepEqual(written, ['优化后的提示词'], '替换应写回结果全文')
  await act(async () => {
    document.querySelector<HTMLElement>('[data-dsh-po-backdrop]')?.click()
  })
  assert.equal(closed, 1, '应触发 onClose')
  assert.deepEqual(written, ['优化后的提示词'], '关闭不再写回，草稿停在替换后的内容')
})

test('恢复历史组为当前：原当前组进历史、标题与选中同步', async () => {
  await mountWithGroups(2, tZh)
  const details = await openHistory()
  // 初始：当前为优化组 2（DONE 无组标题行，用结果值判定当前组），历史为优化组 1。
  assert.equal(readResultText(), '结果 2', '初始当前应为优化组 2 的结果')
  const beforeLabels = [
    ...document.querySelectorAll('#dsh-po-history .dsh-po-group-title span'),
  ].map((node) => node.textContent)
  assert.deepEqual(beforeLabels, ['优化组 1'], '初始历史为优化组 1')
  const restore = findActionIn(details, 'restore')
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

test('本次结果就地编辑：按版本保留，切换版本再切回不丢', async () => {
  stubSequentialResults()
  await mount('把这句话改得更礼貌')
  await waitDone()
  // 造 v2：继续优化追加一个版本。
  await clickAction('continueOptimize')
  const direction = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(direction !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(direction, '更短一些')
  })
  await clickAction('iterateSubmit')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 版本条',
  )
  const resultValue = () => readResultText()
  assert.equal(resultValue(), '结果 2', 'v2 初始文本')
  const result = await openDraftView()
  assert.ok(result !== null, '结果区应为可编辑 textarea')
  await act(async () => {
    setInputValue(result, '结果 2（改）')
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
      setInputValue(result, '改过的结果')
    })
    await clickAction('copy')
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
    setInputValue(result, '改过的结果')
  })
  await clickAction('replace')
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
    await clickAction('continueOptimize')
    const direction = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
    assert.ok(direction !== null, '应有方向输入框')
    await act(async () => {
      setInputValue(direction, text)
    })
    await clickAction('iterateSubmit')
  }
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  await fillAndConfirm('第一轮')
  await waitFor(
    () => document.querySelectorAll('.dsh-po-compare .dsh-po-versions button').length >= 2,
    'v2 完成',
  )
  await fillAndConfirm('第二轮')
  await waitFor(() => hasAction('stop'), '运行中')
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
  // 绑定结果区形态：单一可编辑 textarea 展示 v3 文本。
  const resultField = document.querySelector<HTMLTextAreaElement>('textarea[data-dsh-po-result]')
  assert.ok(resultField !== null, '完成后应有结果 textarea')
  assert.equal(resultField?.value, '结果 3', '完成后结果 textarea 展示 v3 文本')
  assert.equal(resultField?.readOnly, false, '完成后结果 textarea 可编辑')
})

test('本次结果的复制与替换回显可同时亮（两块回显互不干扰）', async () => {
  const clipboard = stubClipboard()
  const written: string[] = []
  try {
    await mountDone('把这句话改得更礼貌', { setDraft: (text) => written.push(text) })
    await clickAction('copy')
    assert.equal(actionLabel('copy'), t('action.copied'), '复制回显已复制')
    await clickAction('replace')
    assert.equal(actionLabel('replace'), t('action.replaced'), '替换回显已替换')
    assert.equal(actionLabel('copy'), t('action.copied'), '复制回显仍保留（两块同时亮）')
  } finally {
    clipboard.restore()
  }
})

test('2 秒回显窗口内卸载卡片：不报错，计时器随卸载清掉', async () => {
  const clipboard = stubClipboard()
  try {
    await mountDone('把这句话改得更礼貌')
    await clickAction('copy')
    assert.equal(actionLabel('copy'), t('action.copied'), '复制回显已亮')
    // 借 afterEach 的同一入口：卸载挂载的根。
    await act(async () => {
      for (const root of roots.splice(0)) root.unmount()
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2100))
    })
    assert.equal(roots.length, 0, '卸载后不再挂载任何根')
    assert.equal(document.querySelector('[data-dsh-po-card]'), null, '卡片已从 DOM 移除')
  } finally {
    clipboard.restore()
  }
})

test('历史组替换回显：只回显被点的那一组，另一组仍为替换', async () => {
  await mountWithGroups(3, tZh)
  const confirms = stubConfirm(true)
  const details = await openHistory()
  const entries = [...details.querySelectorAll<HTMLElement>('.dsh-po-history')]
  const first = entries[0]
  const second = entries[1]
  assert.ok(first !== undefined && second !== undefined, '历史应有 2 组')

  await clickActionIn(first, 'replace')
  assert.equal(actionLabelIn(first, 'replace'), tZh('action.replaced'), '被点组回显已替换')
  assert.equal(actionLabelIn(second, 'replace'), tZh('action.replace'), '另一组仍是替换')

  await clickActionIn(second, 'replace')
  assert.equal(confirms.length, 1, '第二组的替换因草稿基线已变，先弹一次确认')
  assert.equal(actionLabelIn(second, 'replace'), tZh('action.replaced'), '换组后新组回显')
  assert.equal(actionLabelIn(first, 'replace'), tZh('action.replace'), '前一组立即恢复替换')
})

test('切换历史选中后「恢复为当前」带的是本地选中的那个版本', async () => {
  stubSequentialResults()
  const { entry } = await mountWithHistoryGroup()
  const chips = [...entry.querySelectorAll<HTMLButtonElement>('[role="group"] button')]
  assert.equal(chips.length, 2, '历史组应有 2 个版本')
  // 版本条倒序：[0]=v2、[1]=v1。
  await act(async () => {
    chips[1]?.click()
  })
  assert.equal(
    entry.querySelector('[data-dsh-po-result]')?.textContent,
    '结果 1',
    '切到 v1 后历史组展示结果 1',
  )
  const restore = findActionIn(entry, 'restore')
  assert.ok(restore !== undefined, '应有恢复为当前')
  await act(async () => {
    restore.click()
  })
  assert.equal(readResultText(), '结果 1', '恢复后当前显示的是本地选中的 v1')
})

/** 三区区域头的子节点序列：`[箭头][标题][meta]`（06 §5）。 */
function regionHeadCells(head: Element): string[] {
  return [...head.children].map((child) => {
    if (child.hasAttribute('data-dsh-po-region-arrow')) return 'arrow'
    if (child.hasAttribute('data-dsh-po-region-title')) return 'title'
    if (child.hasAttribute('data-dsh-po-region-meta')) return 'meta'
    return 'other'
  })
}

test('三区区域头结构一致：标题与 meta 同格，只有可折叠区带真实箭头元素', async () => {
  stubSequentialResults()
  await mountWithHistoryGroup()
  const heads = ['[data-dsh-po-original]', '[data-dsh-po-opt-region]', '#dsh-po-history'].map(
    (selector) => document.querySelector(`${selector} [data-dsh-po-region-head]`),
  )
  for (const head of heads) {
    assert.ok(head !== null, '三区都应有区域头')
    const foldable = head.closest('summary') !== null
    assert.deepEqual(
      regionHeadCells(head),
      foldable ? ['arrow', 'title', 'meta'] : ['title', 'meta'],
      foldable ? '可折叠区区域头为「箭头 + 标题 + meta」三格' : '恒展开区区域头为「标题 + meta」',
    )
    const arrow = head.querySelector('[data-dsh-po-region-arrow]')
    if (!foldable) {
      assert.equal(arrow, null, '恒展开区不带箭头')
      continue
    }
    assert.ok(arrow !== null, '箭头应是真实元素，不再是 summary::before 伪元素')
    assert.equal(arrow.getAttribute('aria-hidden'), 'true', '箭头对读屏隐藏')
    assert.ok(arrow.querySelector('svg') !== null, '箭头是内联 svg 图标（随字号缩放）')
  }
  // 伪元素那条规则已经没了，箭头只有一个来源。
  assert.doesNotMatch(
    STYLES,
    /summary::before/,
    '不再用 summary::before 生成箭头（三处箭头统一为真实元素）',
  )
})

test('锁定态标记只挂在 summary 上，区头不重复标注', async () => {
  // 第二个请求悬挂，才能停在运行期观察锁定标记。
  stubFirstThenRelease()
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitDone(tZh)
  // 原始区展开：锁定态下区头不该被标注，展开与否不影响这条断言。
  const originalDetails = document.querySelector<HTMLDetailsElement>('[data-dsh-po-original]')
  assert.ok(originalDetails !== null, '原始区应存在')
  await clickSummary(originalDetails)
  await clickAction('optimize')
  await waitFor(
    () => document.querySelector('[data-dsh-po-status="running"]') !== null,
    '进入运行期',
  )
  const original = document.querySelector('[data-dsh-po-original]')
  const history = document.querySelector('#dsh-po-history')
  for (const [name, node] of [
    ['原始区', original],
    ['历史区', history],
  ] as const) {
    assert.ok(node !== null, `${name}应存在`)
    assert.equal(
      node.querySelector('summary')?.getAttribute('aria-disabled'),
      'true',
      `${name}锁定标记应在 summary 上`,
    )
    assert.equal(
      node.querySelector('[data-dsh-po-region-head]')?.getAttribute('aria-disabled'),
      null,
      `${name}区头不应再重复标注 aria-disabled（光标规则要挂在 summary 上）`,
    )
  }
  // 优化区不可折叠、也不被锁：整个区域头没有任何 aria-disabled。
  assert.equal(
    document
      .querySelector('[data-dsh-po-opt-region] [data-dsh-po-region-head]')
      ?.getAttribute('aria-disabled'),
    null,
    '优化区区头不带 aria-disabled',
  )
  // 光标规则要落在 summary 上（区头不再是 selector 锚点）。
  assert.match(
    STYLES,
    /\.dsh-po-details > summary\[aria-disabled='true'\]/,
    '锁定态光标规则应挂在 summary 上',
  )
  assert.doesNotMatch(
    STYLES,
    /\.dsh-po-region-head\[aria-disabled='true'\]/,
    '区头不再承接锁定态光标规则',
  )
})

test('折叠箭头由 data-open 驱动：展开态有、折叠态无', async () => {
  stubSequentialResults()
  const { details } = await mountWithHistoryGroup()
  const arrow = (): Element | null | undefined =>
    details.querySelector('[data-dsh-po-region-arrow]')
  assert.ok(details.open, '历史区此时已展开')
  assert.notEqual(arrow()?.getAttribute('data-open'), null, '展开态箭头带 data-open（旋转）')
  await clickSummary(details)
  assert.equal(details.open, false, '再点一次折叠')
  assert.equal(arrow()?.getAttribute('data-open'), null, '折叠态箭头不带 data-open（不旋转）')
})

test('三区正文：原始区与历史区共用 .dsh-po-textbox，优化区为 .dsh-po-src-edit textarea', async () => {
  stubSequentialResults()
  await mountWithHistoryGroup()
  const original = document.querySelector('[data-dsh-po-original-text]')
  const result = document.querySelector('[data-dsh-po-opt-region] textarea[data-dsh-po-result]')
  const history = document.querySelector('[data-dsh-po-history-group] [data-dsh-po-result]')
  for (const node of [original, history]) {
    assert.ok(node !== null, '原始区与历史区都应渲染正文容器')
    assert.ok(node.classList.contains('dsh-po-textbox'), '只读正文容器都带 .dsh-po-textbox')
  }
  assert.ok(result !== null, '优化区应渲染结果 textarea')
  assert.ok(
    result?.classList.contains('dsh-po-src-edit') === true,
    '优化区结果框带 .dsh-po-src-edit',
  )
  assert.equal(
    result?.classList.contains('dsh-po-textbox'),
    false,
    '优化区结果框不再共用只读正文类',
  )
})

test('三区标题行不画分隔线，优化区不再有 border-top', async () => {
  await mountDone('把这句话改得更礼貌')
  assert.doesNotMatch(STYLES, /\.dsh-po-region-head\s*\{[^}]*border-bottom:/, '标题行不画下横线')
  assert.doesNotMatch(
    STYLES,
    /\.dsh-po-opt-region\s*\{[^}]*border-top:/,
    '优化区不再用 border-top 与原始区隔开',
  )
  assert.match(STYLES, /\.dsh-po-region-head\s*\{[^}]*gap:\s*8px/, '标题行间距统一 8px')
})

test('三区正文都不设最小高：.dsh-po-src-edit 与 .dsh-po-textbox 都没有 min-height', async () => {
  await mountDone('把这句话改得更礼貌')
  assert.doesNotMatch(STYLES, /\.dsh-po-doc-md\s*\{/, '只读结果框类已删除')
  assert.doesNotMatch(STYLES, /\.dsh-po-src-edit\s*\{[^}]*min-height:/, '结果 textarea 不设最小高')
  assert.doesNotMatch(
    STYLES,
    /\.dsh-po-textbox\s*\{[^}]*min-height:/,
    '原始区与历史区正文不设最小高',
  )
})

test('卡片挂载时快照界面语言：宿主切换语言后文案不跟着变（08 §4 第 8 条）', async () => {
  const originalLang = document.documentElement.lang
  const originalNavigatorLanguage = Object.getOwnPropertyDescriptor(navigator, 'language')
  const setNavigatorLanguage = (value: string) => {
    Object.defineProperty(navigator, 'language', { value, configurable: true })
  }
  try {
    const { root, props } = await mountDone('把这句话改得更礼貌', { t: tZh })
    assert.ok(document.body.textContent?.includes(tZh('result.optimizeRegion')), '挂载时为中文')

    // 模拟宿主切语言：document 语言变 en，父组件用新 t 重渲染同一张已打开的卡片。
    document.documentElement.lang = 'en'
    setNavigatorLanguage('en-US')
    await act(async () => {
      root.render(createElement(Card, { ...props, t: tEn }))
    })
    assert.ok(
      document.body.textContent?.includes(tZh('result.optimizeRegion')),
      '已打开的卡片保持挂载时语言',
    )
    assert.equal(
      document.body.textContent?.includes(tEn('result.optimizeRegion')),
      false,
      '挂载后切换语言不重渲染卡片文案',
    )
    assert.ok(
      document.body.textContent?.includes(templatesBody.templates[0]?.name.zh ?? ''),
      '模板名仍为挂载时中文',
    )

    // 反向：在 en 下挂载、切回 zh，覆盖快照翻译的 en 词典分支。
    document.documentElement.lang = 'en'
    await act(async () => {
      root.unmount()
    })
    roots.splice(roots.indexOf(root), 1)
    document.body.innerHTML = '<div data-composer-card></div>'
    const enMounted = await mountDone('make this polite', { t: tEn })
    assert.ok(document.body.textContent?.includes(tEn('result.optimizeRegion')), 'en 挂载时为英文')
    document.documentElement.lang = 'zh-CN'
    setNavigatorLanguage('zh-CN')
    await act(async () => {
      enMounted.root.render(createElement(Card, { ...enMounted.props, t: tZh }))
    })
    assert.ok(
      document.body.textContent?.includes(tEn('result.optimizeRegion')),
      '已打开的卡片保持 en 挂载时语言',
    )
    assert.equal(
      document.body.textContent?.includes(tZh('result.optimizeRegion')),
      false,
      '挂载后切回中文不重渲染卡片文案',
    )
  } finally {
    document.documentElement.lang = originalLang
    if (originalNavigatorLanguage !== undefined) {
      Object.defineProperty(navigator, 'language', originalNavigatorLanguage)
    }
  }
})

test('卡片发出的 Accept-Language 取挂载时的语言快照，不随宿主切换语言改变（06 §13）', async () => {
  const originalLang = document.documentElement.lang
  const originalNavigatorLanguage = Object.getOwnPropertyDescriptor(navigator, 'language')
  const setNavigatorLanguage = (value: string) => {
    Object.defineProperty(navigator, 'language', { value, configurable: true })
  }
  try {
    document.documentElement.lang = 'zh-CN'
    setNavigatorLanguage('zh-CN')
    const calls = stubFetchRecording()
    const handle = await mount('把这句话改得更礼貌', { t: tZh })
    await waitDone(tZh)
    assert.ok(calls.length >= 2, '应至少发出模板清单与优化两次请求')
    for (const call of calls) {
      assert.equal(call.headers['accept-language'], 'zh', `${call.url} 应带挂载时的中文快照`)
    }
    // 宿主切到英文并重渲染已打开的卡片：卡片不发新请求，继续优化仍用挂载时语言。
    document.documentElement.lang = 'en'
    setNavigatorLanguage('en-US')
    await act(async () => {
      handle.root.render(createElement(Card, { ...handle.props, t: tEn }))
    })
    const before = calls.length
    await clickAction('continueOptimize')
    const modal = document.querySelector<HTMLElement>('[data-dsh-po-modal]')
    assert.ok(modal !== null, '应打开继续优化设置界面')
    const direction = modal.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
    assert.ok(direction !== null, '应有方向输入框')
    await act(async () => {
      setInputValue(direction, '更简洁')
    })
    await clickAction('iterateSubmit')
    await waitFor(() => calls.length > before, '继续优化请求')
    const last = calls[calls.length - 1]
    assert.equal(last?.headers['accept-language'], 'zh', '继续优化仍带挂载时的语言快照')
  } finally {
    document.documentElement.lang = originalLang
    if (originalNavigatorLanguage !== undefined) {
      Object.defineProperty(navigator, 'language', originalNavigatorLanguage)
    }
  }
})

test('FR-43 方向输入按未 trim 码点计数、按 trim 后码点校验，并兼容增补字符与纯空白拦截', async () => {
  await mountDone('把这句话改得更礼貌', { t: tZh })
  await clickAction('continueOptimize')

  const textarea = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(textarea !== null, '应有方向输入框')
  assert.equal(textarea.maxLength, 500, '原生 maxLength 应为 500')

  await act(async () => {
    setInputValue(textarea, '   \n\t ')
  })
  assert.equal(findAction('iterateSubmit')?.disabled, true, '纯空白应禁用提交')

  await act(async () => {
    setInputValue(textarea, `${'a'.repeat(450)} `)
  })
  const counter = document.querySelector('.dsh-po-counter')
  assert.ok(counter?.textContent?.includes('451/500') === true, '超过 450 应按未 trim 码点显示计数')
  assert.equal(findAction('iterateSubmit')?.disabled, false, 'trim 后 450 码点应允许提交')

  await act(async () => {
    setInputValue(textarea, '😀'.repeat(250))
  })
  assert.equal(findAction('iterateSubmit')?.disabled, false, '250 个增补字符（500 UTF-16）应可提交')

  await act(async () => {
    setInputValue(textarea, 'a'.repeat(501))
  })
  assert.equal(findAction('iterateSubmit')?.disabled, true, '501 码点应禁用提交')
})

test('E-24 主卡片模板清单失败或为空时禁用下拉，不退化文本框也不显示 config.templateUnavailable', async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 'E_INTERNAL', message: 'boom' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
  await mount('把这句话改得更礼貌')
  await waitFor(
    () => document.body.textContent?.includes('error.templates') === true,
    '加载失败提示',
  )
  const failSelect = document.querySelector<HTMLSelectElement>('select[data-dsh-po-template]')
  assert.ok(failSelect !== null && failSelect.disabled, '加载失败时主卡片应渲染禁用 select')
  assert.equal(document.querySelector('input#dsh-po-template'), null, '主卡片不得退化为文本框')
  assert.equal(
    document.body.textContent?.includes('config.templateUnavailable'),
    false,
    '主卡片不得使用设置页降级文案',
  )

  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = '<div data-composer-card></div>'
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ version: '0.1.0', templates: [], errors: [], templateDirExists: false }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch
  await mount('把这句话改得更礼貌')
  await waitFor(
    () =>
      document.querySelector<HTMLSelectElement>('select[data-dsh-po-template]')?.disabled === true,
    '空清单禁用下拉',
  )
  assert.equal(document.querySelector('input#dsh-po-template'), null, '空清单不得退化为文本框')
  assert.equal(
    document.body.textContent?.includes('config.templateUnavailable'),
    false,
    '空清单不得使用设置页降级文案',
  )
})

test('结果中 URL 不可点击，仅 E_NO_MODEL 错误块渲染同源 /settings 链接', async () => {
  await mountDone('把这句话改得更礼貌', { t: tZh }, '参考 https://example.com/path')
  assert.equal(
    document.querySelectorAll('[data-dsh-po-opt-region] a').length,
    0,
    '结果正文中的 URL 不得渲染为链接',
  )

  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = '<div data-composer-card></div>'
  stubFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ code: 'E_NO_MODEL', message: '未配置模型' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitFor(() => document.querySelector('[data-dsh-po-error]') !== null, 'E_NO_MODEL 错误块')
  const link = document.querySelector<HTMLAnchorElement>('[data-dsh-po-error] a[href="/settings"]')
  assert.ok(link !== null, 'E_NO_MODEL 应渲染固定同源 /settings 链接')
  assert.equal(link.getAttribute('target'), '_blank', '应在独立标签页打开')
  assert.equal(link.getAttribute('rel'), 'noreferrer', '应声明 noreferrer')
})

test('E_ABORTED 若异常落入 ERROR 错误块则兜底展示 error.internal 文案', async () => {
  stubFetch(() =>
    Promise.resolve(
      new Response(JSON.stringify({ code: 'E_ABORTED', message: 'aborted' }), {
        status: 499,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  )
  await mount('把这句话改得更礼貌', { t: tZh })
  await waitFor(() => document.querySelector('[data-dsh-po-error]') !== null, 'E_ABORTED 错误块')
  const errorBox = document.querySelector('[data-dsh-po-error]')
  assert.ok(
    errorBox?.textContent?.includes(zhMessages['error.internal'] ?? 'error.internal') === true,
    'E_ABORTED 应兜底展示 error.internal 中文文案',
  )
})

test('TC-15：草稿未 trim 超过 20000 码点时前端预检拦截，不发请求并显示 error.tooLong', async () => {
  let optimizeCalls = 0
  stubFetch(() => {
    optimizeCalls += 1
    return Promise.resolve(new Response('unexpected', { status: 500 }))
  })
  // 前后各带一个空格：未 trim 为 20001 码点，trim 后为 19999 码点，验证前端保守预检口径。
  const draft = ` ${'a'.repeat(19_999)} `
  await mount(draft, { t: tZh })
  await waitFor(() => document.querySelector('[data-dsh-po-error]') !== null, 'TC-15 错误块')
  assert.equal(optimizeCalls, 0, '前端超长预检拦截时不得发起 /optimize 请求')
  const errorBox = document.querySelector('[data-dsh-po-error]')
  assert.ok(
    errorBox?.textContent?.includes(tZh('error.tooLong', { max: 20_000 })) === true,
    'TC-15 错误块应展示 error.tooLong（含 20000 上限）',
  )
})

test('M-17：历史组迭代版本 v2 的 tooltip 按所属组查基准，显示基于 v1', async () => {
  await mountDone('原始提示词', { t: tZh }, '第一组 v1')
  // 继续优化产生第一组 v2（baseVersionId 指向第一组 v1）
  await clickAction('continueOptimize')
  await waitFor(() => document.querySelector('#dsh-po-iterate-direction') !== null, '模态框')
  const directionInput = document.querySelector<HTMLTextAreaElement>('#dsh-po-iterate-direction')
  assert.ok(directionInput !== null, '应有方向输入框')
  await act(async () => {
    setInputValue(directionInput, '更简洁')
  })
  stubFetch(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          requestId: 'req_iter',
          templateId: 'iterate-general',
          mode: 'iterate',
          text: '第一组 v2',
          durationMs: 10,
          model: { provider: 'p', model: 'm' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  )
  await clickAction('iterateSubmit')
  await waitFor(
    () =>
      document.querySelectorAll('[data-dsh-po-opt-region] [data-dsh-po-versions] button').length ===
      2,
    '第一组出现 v2',
  )
  // 新建第二组，使第一组进入历史区
  stubFetch(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          requestId: 'req_g2',
          templateId: 'user-basic',
          mode: 'user',
          text: '第二组 v1',
          durationMs: 10,
          model: { provider: 'p', model: 'm' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  )
  await clickAction('optimize')
  await waitFor(
    () => document.querySelectorAll('[data-dsh-po-history-group]').length === 1,
    '第一组进入历史',
  )
  const historySummary = document.querySelector<HTMLElement>('[data-dsh-po-history] > summary')
  await act(async () => {
    historySummary?.click()
  })
  const chips = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-dsh-po-history-group] [data-dsh-po-versions] button',
    ),
  ]
  const v2 = chips.find((chip) => chip.textContent?.trim() === 'v2')
  assert.ok(v2 !== undefined, '历史组应有 v2 chip')
  assert.equal(
    v2.getAttribute('title'),
    tZh('version.tooltip.iterate', { n: 1 }),
    '历史组 v2 的 tooltip 必须按所属组显示基于 v1',
  )
})
