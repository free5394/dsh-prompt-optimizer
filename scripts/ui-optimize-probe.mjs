/**
 * 真实宿主验收：打开卡片 → 开始优化 → 校验 SSE 结果 → 关闭中止。
 *
 * 用法：node scripts/ui-optimize-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径；UI_PROBE_REAL_MODEL=1 走真实模型。
 *
 * 默认把 `/optimize` 回包替换成确定性 SSE：界面契约（自动开始、DONE 动作、就地编辑、
 * 继续优化界面、错误态）与模型质量是两件事，门禁不应因为模型密钥失效而红。
 * 需要验证真实模型联调时设 UI_PROBE_REAL_MODEL=1。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { normalizeDraftText } from '../src/shared/text.ts'
import { openProbePage, probeDir, readTextTable, requireBaseUrl } from './browser.mjs'

const baseUrl = requireBaseUrl()
const outDir = probeDir('.scratch/ui-optimize')

/** 分块 mock SSE 在「首 delta」与「尾 delta」之间的可观测窗口（毫秒），可用 UI_PROBE_RUNNING_HOLD_MS 覆盖。 */
const RUNNING_HOLD_MS = Number.parseInt(process.env.UI_PROBE_RUNNING_HOLD_MS ?? '', 10) || 1500
/** 分块 mock SSE 在「start 帧」与「首 delta」之间的等待窗口（毫秒），用于采「首段前无结果框」证据。 */
const FIRST_DELTA_HOLD_MS =
  Number.parseInt(process.env.UI_PROBE_FIRST_DELTA_HOLD_MS ?? '', 10) || 800

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  workspace: '选择工作区',
  pluginTitle: 'dsh-prompt-optimizer',
  start: '开始优化',
  optimize: '优化',
  close: '关闭',
  done: '已完成',
  running: '仍在生成…',
  copy: '复制',
  copied: '已复制',
  replace: '替换',
  replaced: '已替换',
  continueOptimize: '继续优化',
  submit: '提交',
  currentLabel: '当前选中版本',
})

await mkdir(outDir, { recursive: true })

/**
 * 比对用的文本归一化统一走 `src/shared/text.ts` 的 `normalizeDraftText`：剪贴板在
 * Windows 上回读为 `\r\n`，输入框是 Lexical 富文本、`innerText` 会给每个段落补空行
 * （连续换行可能有三四个），这份口径与产品侧「草稿是否变化」的判定必须一致。
 * `collapseWhitespace` 只服务本探针的一条断言：把任意空白压成单个空格，回答
 * 「写回去的是不是同一段文字」，不承担逐字节相等的断言。
 */
function collapseWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim()
}

// 复制按钮走 navigator.clipboard，需要显式授予读写权限才能回读校验。
const { browser, page, logs } = await openProbePage({
  contextOptions: {
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
  },
})
/**
 * 结果区始终是单一 `textarea`：`innerText` 读不到 React 写到 `value` 属性上的文本，
 * 会让「结果为空」伪装成「复制/替换不一致」。统一按 textarea 的 value 读。
 */
async function readResultText() {
  return page.locator('[data-dsh-po-opt-region] textarea[data-dsh-po-result]').inputValue()
}
/**
 * 读取某个受控折叠区（details）的相位快照：是否展开、summary 是否锁定、折叠箭头
 * 的计算样式 transform（展开为 rotate(90deg) 矩阵、折叠为 none，两态应不同）。
 */
async function readRegion(selector) {
  return page.evaluate((sel) => {
    const details = document.querySelector(sel)
    if (!(details instanceof HTMLDetailsElement)) return null
    const summary = details.querySelector('summary')
    const arrow = details.querySelector('[data-dsh-po-region-arrow]')
    return {
      open: details.open === true,
      locked: summary !== null && summary.getAttribute('aria-disabled') === 'true',
      arrow: arrow === null ? '' : window.getComputedStyle(arrow).transform,
    }
  }, selector)
}
/**
 * 读取优化工作区：普通容器、始终展开、不可折叠；展开箭头对辅助技术隐藏。
 * 同时确认区域头不是 button，也没有 tabindex / role=button / aria-disabled。
 *
 * `isDetails` 判的是「优化区容器**自身**是不是 `<details>`」，不是「里面有没有」：
 * 删掉 summary 分支后，若容器被换成 `<details>`（比如有人把优化区改回可折叠），
 * 只判「含 details」会漏——这里必须答「它自己就是不可折叠的普通容器吗」。
 */
async function readOptimizeRegion() {
  return page.evaluate(() => {
    const region = document.querySelector('[data-dsh-po-opt-region]')
    if (!(region instanceof HTMLElement)) return null
    const head = region.querySelector('[data-dsh-po-region-head]')
    const title = region.querySelector('[data-dsh-po-region-title]')
    const arrow = region.querySelector('[data-dsh-po-region-arrow]')
    const details = region instanceof HTMLDetailsElement ? region : region.querySelector('details')
    const summary = details instanceof HTMLDetailsElement ? details.querySelector('summary') : null
    const style = window.getComputedStyle(region)
    const open =
      details instanceof HTMLDetailsElement
        ? details.open
        : style.display !== 'none' && style.visibility !== 'hidden'
    const locked =
      head?.getAttribute('aria-disabled') === 'true' ||
      summary?.getAttribute('aria-disabled') === 'true'
    // 箭头是真实元素（06-ui §5 把伪元素箭头删掉了），读不到就保持空串，交给断言机判
    // 「箭头未采到」——以前这里留着 `summary::before` 的回退分支，箭头整块丢失时会读到
    // 伪元素的 `none` 并当成「箭头存在但不转」，把回归掩盖成正常。
    const arrowTransform = arrow === null ? '' : window.getComputedStyle(arrow).transform
    const headerInteractive =
      head !== null &&
      (head.tagName === 'BUTTON' ||
        head.hasAttribute('tabindex') ||
        head.getAttribute('role') === 'button' ||
        head.getAttribute('aria-disabled') !== null)
    return {
      open,
      locked,
      arrow: arrowTransform,
      title: title?.textContent?.trim() ?? null,
      isDetails: region instanceof HTMLDetailsElement,
      arrowHidden: arrow?.getAttribute('aria-hidden') === 'true',
      headerInteractive,
    }
  })
}
/**
 * 三区固定布局：DOM 顺序、三个区域头与三段正文的逐项计算样式（06-ui.md §4/§5）。
 *
 * 光采标题字号字重是不够的——三区「长得不一样」恰恰发生在标题行的间距与正文容器上，
 * 而正文那十几项此前一项都没采过。这里把两边都采齐，交给断言机做「三区逐字段相等」。
 *
 * 正文容器的取法：原始区 `[data-dsh-po-original-text]`、优化区
 * `[data-dsh-po-opt-region] [data-dsh-po-result]`、历史区第一条历史组里的
 * `[data-dsh-po-result]`。三者都必须能取到，取不到时该区 `body` 为 null，由断言机判失败
 * 而不是静默跳过。
 */
async function readRegionLayout() {
  return page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return null
    const nodes = [
      ...card.querySelectorAll(
        '[data-dsh-po-original], [data-dsh-po-opt-region], [data-dsh-po-history]',
      ),
    ]
    const regionName = (node) => {
      if (node.hasAttribute('data-dsh-po-original')) return 'original'
      if (node.hasAttribute('data-dsh-po-opt-region')) return 'optimize'
      return 'history'
    }
    const box = (element, property) => window.getComputedStyle(element).getPropertyValue(property)
    /**
     * 宿主 token 的解析值：把 `var(--dsw-...)` 应用到临时探针元素上读计算色。
     *
     * 三区互等只能防「某一区被单独改歪」，防不住「三区一起把 tertiary 改成 primary」——
     * 后者需要拿 token 本身当参照。探针不自己写颜色值，只问宿主同一 token 解析成什么，
     * 所以主题切换与色值调整都不会误报。
     *
     * **已知盲区**：若宿主**同时**没有定义 `--dsw-alias-label-primary` 与
     * `--dsw-alias-label-tertiary`，`color: var(--x)` 会在计算值阶段按无效处理、元素沿用
     * 继承色（解析结果仍是正常的 `rgb()`，不会留下 `var(...)` 字样）。此时参照值与三区
     * 真实颜色一起退化成继承色，逐项相等、断言全绿——这条路径上「三区一起漂」仍是漏网的。
     *
     * 为什么不去补一个「token 是否定义」的判定：卡片自己的 `color` 就是
     * `var(--dsw-alias-label-primary)`（`styles.ts` 的 `.dsh-po-card`），任何取自卡片的
     * 继承色基线都会与 primary 撞值；从 `body` 取基线又会在「卡片上定义了、body 没有」时
     * 误判。这两种写法都实测过，会把正常树的门禁判红。故此处只留注释登记盲区，见总审核
     * 报告「后继项」；要真正补上，需要先证明一条与两个 token 值必然不同的基线。
     */
    const tokenColor = (name) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${name})`
      probe.style.display = 'none'
      card.append(probe)
      const resolved = window.getComputedStyle(probe).color
      probe.remove()
      return resolved
    }
    const tokens = {
      labelPrimary: tokenColor('--dsw-alias-label-primary'),
      labelTertiary: tokenColor('--dsw-alias-label-tertiary'),
      borderL1: tokenColor('--dsw-alias-border-l1'),
      borderL2: tokenColor('--dsw-alias-border-l2'),
    }
    const headers = nodes.map((node) => {
      const head = node.querySelector('[data-dsh-po-region-head]')
      if (head === null) {
        return { region: regionName(node), hasHead: false, title: null }
      }
      const title = head.querySelector('[data-dsh-po-region-title]')
      const arrow = head.querySelector('[data-dsh-po-region-arrow]')
      const meta = head.querySelector('[data-dsh-po-region-meta]')
      const headStyle = window.getComputedStyle(head)
      const titleStyle = title === null ? null : window.getComputedStyle(title)
      const arrowStyle = arrow === null ? null : window.getComputedStyle(arrow)
      const metaStyle = meta === null ? null : window.getComputedStyle(meta)
      return {
        region: regionName(node),
        hasHead: true,
        title: title?.textContent?.trim() ?? null,
        // 标题
        fontSize: titleStyle?.fontSize ?? '',
        fontWeight: titleStyle?.fontWeight ?? '',
        lineHeight: titleStyle?.lineHeight ?? '',
        color: titleStyle?.color ?? '',
        // 标题行布局
        headGap: headStyle.gap,
        headMarginBottom: headStyle.marginBottom,
        // 箭头
        arrowFontSize: arrowStyle?.fontSize ?? '',
        arrowColor: arrowStyle?.color ?? '',
        // 箭头与标题的实际间距：用布局盒算，避开 data-open 旋转对包围盒的干扰。
        arrowGap:
          title === null || arrow === null
            ? ''
            : `${title.offsetLeft - (arrow.offsetLeft + arrow.offsetWidth)}px`,
        // meta 槽位：三区都得有，尺寸与颜色一致
        metaFontSize: metaStyle?.fontSize ?? '',
        metaColor: metaStyle?.color ?? '',
      }
    })
    const bodyNodes = nodes.map((node) => {
      if (node.hasAttribute('data-dsh-po-original')) {
        return node.querySelector('[data-dsh-po-original-text]')
      }
      if (node.hasAttribute('data-dsh-po-opt-region')) {
        return node.querySelector('textarea[data-dsh-po-result]')
      }
      return node.querySelector('[data-dsh-po-history-group] pre[data-dsh-po-result]')
    })
    const bodies = nodes.map((node, index) => {
      const body = bodyNodes[index]
      if (body === null || body === undefined) return { region: regionName(node), present: false }
      return {
        region: regionName(node),
        present: true,
        fontFamily: box(body, 'font-family'),
        fontSize: box(body, 'font-size'),
        lineHeight: box(body, 'line-height'),
        color: box(body, 'color'),
        backgroundColor: box(body, 'background-color'),
        borderTopWidth: box(body, 'border-top-width'),
        borderTopColor: box(body, 'border-top-color'),
        borderRadius: box(body, 'border-radius'),
        paddingTop: box(body, 'padding-top'),
        paddingRight: box(body, 'padding-right'),
        paddingBottom: box(body, 'padding-bottom'),
        paddingLeft: box(body, 'padding-left'),
        marginTop: box(body, 'margin-top'),
        whiteSpace: box(body, 'white-space'),
        overflowWrap: box(body, 'overflow-wrap'),
        minHeight: box(body, 'min-height'),
      }
    })
    // 滚动容器是卡片主体（06 §4）；模板条在它首行，沿「模板条 → 所属主体」走一步即到达，
    // 不按类名定位（check-probe-selectors 拦 .dsh-po- 选择器），也不用 structureStyle 的读法。
    const cardBody = card.querySelector('[data-dsh-po-template-bar]')?.parentElement ?? null
    const scrollbarGutter =
      cardBody === null ? null : window.getComputedStyle(cardBody).scrollbarGutter
    return { order: nodes.map(regionName), headers, bodies, tokens, scrollbarGutter }
  })
}
/**
 * 跨相位同构帧：RUNNING 与 DONE 同位置节点的矩形与结果框 computed style。
 * 只用 data-* 锚点（check-probe-selectors 禁止 .dsh-po- 类选择器）。不采历史区矩形。
 */
async function readCrossPhaseFrame() {
  return page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector)
      if (node === null) return null
      const box = node.getBoundingClientRect()
      return { top: box.top, left: box.left, width: box.width, height: box.height }
    }
    const style = (selector) => {
      const node = document.querySelector(selector)
      if (node === null) return null
      const computed = window.getComputedStyle(node)
      return {
        padding: computed.padding,
        margin: computed.margin,
        borderTopWidth: computed.borderTopWidth,
        borderRadius: computed.borderRadius,
        fontFamily: computed.fontFamily,
        fontSize: computed.fontSize,
        lineHeight: computed.lineHeight,
      }
    }
    const foot = document.querySelector('[data-dsh-po-opt-foot]')
    const footBox = foot === null ? null : foot.getBoundingClientRect()
    const compare = rect('[data-dsh-po-compare]')
    const frame = {
      compare,
      original: rect('[data-dsh-po-original]'),
      optRegion: rect('[data-dsh-po-opt-region]'),
      regionHead: rect('[data-dsh-po-region-head]'),
      optHead: rect('[data-dsh-po-opt-head]'),
      result: rect('[data-dsh-po-opt-region] [data-dsh-po-result]'),
      resultStyle: style('[data-dsh-po-opt-region] [data-dsh-po-result]'),
      foot:
        footBox === null
          ? null
          : {
              top: footBox.top,
              left: footBox.left,
              width: footBox.width,
              height: footBox.height,
              minHeight: window.getComputedStyle(foot).minHeight,
            },
    }
    // 两帧的纵向锚点会受页面滚动/容器偏移影响：统一折算成相对 compare 顶的偏移再比较。
    if (compare !== null) {
      const baseTop = compare.top
      for (const key of ['compare', 'original', 'optRegion', 'regionHead', 'optHead', 'result']) {
        const box = frame[key]
        if (box !== null) box.top -= baseTop
      }
      if (frame.foot !== null) frame.foot.top -= baseTop
    }
    return frame
  })
}
const evidence = {}
const responses = []

/**
 * 当前 DONE 卡片里处于主按钮外观的按钮文案（06-ui §6：同一相位只允许一个主按钮）。
 * 只能按计算样式判：探针不得用 `.dsh-po-*` 类名选择器（check-probe-selectors）。
 * 主按钮 = 背景等于宿主 primary 填充 token，且文字色等于前景 token。
 */
async function readPrimaryButtons() {
  return page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return []
    const probe = document.createElement('span')
    probe.style.display = 'none'
    card.appendChild(probe)
    const resolve = (name, fallback) => {
      probe.style.color = `var(${name})`
      return getComputedStyle(probe).color || fallback
    }
    const fill = resolve('--dsw-alias-button-primary-fill', 'rgb(15, 17, 21)')
    const ink = resolve('--dsw-alias-label-primary-foreground', 'rgb(255, 255, 255)')
    probe.remove()
    const out = []
    for (const button of card.querySelectorAll('button')) {
      const style = getComputedStyle(button)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (button.disabled) continue
      if (style.backgroundColor === fill && style.color === ink) {
        out.push(button.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      }
    }
    return out
  })
}

if (process.env.UI_PROBE_REAL_MODEL !== '1') {
  // 分块 mock SSE：Playwright 的 route.fulfill 只能一次性回包，拿不到「首 delta 已到、
  // 尚未 done」的运行期帧。这里包一层 window.fetch 返回 ReadableStream：start → 首 delta
  // → 等 UI_PROBE_RUNNING_HOLD_MS（默认 1500ms）→ 尾 delta → done，由真实 SSE 解析器逐块消费。
  // 错误态用例前把 window.__DSH_PO_PROBE_MOCK__.active 置 false，让请求回到 page.route。
  await page.addInitScript(
    ({ holdMs, firstDeltaHoldMs }) => {
      const originalFetch = window.fetch.bind(window)
      window.__DSH_PO_PROBE_MOCK__ = { active: true, hits: 0 }
      window.fetch = async (input, init) => {
        let url = ''
        if (typeof input === 'string') url = input
        else if (input instanceof URL) url = input.href
        else url = input.url
        const mock = window.__DSH_PO_PROBE_MOCK__
        if (mock?.active !== true || !url.includes('/dsh-prompt-optimizer/optimize')) {
          return originalFetch(input, init)
        }
        mock.hits += 1
        let body = {}
        try {
          body = JSON.parse(String(init?.body ?? '{}'))
        } catch {
          body = {}
        }
        const text = `优化后的提示词（界面探针模拟）：${String(body.prompt ?? '').slice(0, 40)}`
        const cut = Math.max(1, Math.floor(text.length / 3))
        const encoder = new TextEncoder()
        let timer = null
        const signal = init?.signal
        const stream = new ReadableStream({
          start(controller) {
            const send = (event, data) => {
              controller.enqueue(
                encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
              )
            }
            send('start', {
              requestId: 'probe_1',
              templateId: body.templateId,
              mode: body.mode,
              model: { provider: 'probe', model: 'mock' },
            })
            timer = setTimeout(() => {
              send('delta', { requestId: 'probe_1', text: text.slice(0, cut) })
              timer = setTimeout(() => {
                send('delta', { requestId: 'probe_1', text: text.slice(cut) })
                send('done', { requestId: 'probe_1', text, durationMs: 1 })
                controller.close()
              }, holdMs)
            }, firstDeltaHoldMs)
          },
          cancel() {
            if (timer !== null) clearTimeout(timer)
          },
        })
        signal?.addEventListener('abort', () => {
          if (timer !== null) clearTimeout(timer)
        })
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        })
      }
    },
    { holdMs: RUNNING_HOLD_MS, firstDeltaHoldMs: FIRST_DELTA_HOLD_MS },
  )
}
page.on('response', async (response) => {
  const url = response.url()
  if (!url.includes('/dsh-prompt-optimizer/')) return
  let body = null
  if (url.includes('/templates')) {
    // 模板清单整份几十 KB，三条流程各写一遍会把 evidence.json 撑到要截断读取；
    // 这里只留数量，模板名以下拉里的可见文本为准。
    try {
      const json = await response.json()
      body = { templateCount: Array.isArray(json?.templates) ? json.templates.length : null }
    } catch {
      body = { templateCount: null }
    }
  } else {
    try {
      body = (await response.text()).slice(0, 2000)
    } catch {
      body = null
    }
  }
  responses.push({
    url,
    status: response.status(),
    type: response.headers()['content-type'],
    body,
  })
})

let mockResponseRecorded = false

/**
 * window.fetch 的本地 mock 不产生 Playwright network response，手工补一条 optimize 200
 * 记录，供 assert 的「观察到 optimize 请求的 200 响应」判定使用（只记一次）。
 */
async function recordMockResponse() {
  if (mockResponseRecorded || process.env.UI_PROBE_REAL_MODEL === '1') return
  const hits = await page.evaluate(() => window.__DSH_PO_PROBE_MOCK__?.hits ?? 0)
  if (hits === 0) return
  mockResponseRecorded = true
  responses.push({
    url: new URL('/dsh-prompt-optimizer/optimize', baseUrl).href,
    status: 200,
    type: 'text/event-stream; charset=utf-8',
    body: 'mock-sse-stream',
  })
}

/**
 * 全新 profile 首跑会弹「预览版说明」，它把应用根节点置为 inert，卡片入口一律点不动。
 * 这里只关掉挡路的对话框，并且只在启动阶段调用——之后出现的卡片对话框属于被测对象。
 */
async function dismissBlockingDialogs(page, budgetMs = 30_000) {
  const deadline = Date.now() + budgetMs
  let dismissed = 0
  while (Date.now() < deadline) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) {
      if (dismissed > 0) break
      await page.waitForTimeout(500)
      continue
    }
    const buttons = dialog.locator('button')
    const total = await buttons.count()
    if (total === 0) {
      await page.waitForTimeout(500)
      continue
    }
    let index = total - 1
    for (let i = 0; i < total; i += 1) {
      const label = ((await buttons.nth(i).innerText()) || '').trim()
      if (label === TEXT.continue) {
        index = i
        break
      }
    }
    const before = await page.locator('[role="dialog"]').count()
    try {
      await buttons.nth(index).click({ timeout: 5_000 })
    } catch {
      await page.waitForTimeout(300)
      continue
    }
    await page.waitForTimeout(400)
    const after = await page.locator('[role="dialog"]').count()
    if (after < before) dismissed += 1
  }
  return dismissed
}

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await dismissBlockingDialogs(page)

  const chooseWorkspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.pluginTitle, exact: true })
    if (await item.count()) await item.first().click()
    await page.waitForTimeout(600)
  }

  const editor = page.locator('[data-composer-input][contenteditable="true"]')
  await editor.waitFor({ timeout: 20_000 })
  await editor.click()
  const prompt = '帮我写一封给客户的邮件，说明项目延期一周，语气诚恳并给出新的交付时间。'
  await page.keyboard.type(prompt)
  await page.waitForTimeout(400)
  evidence.draftAfterType = (await editor.innerText()).trim()
  if (!evidence.draftAfterType.includes(prompt)) {
    await editor.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.type(prompt, { delay: 20 })
    await page.waitForTimeout(400)
    evidence.draftAfterRetry = (await editor.innerText()).trim()
  }

  const entry = page.locator('[data-dsh-po-entry]')
  await entry.first().waitFor({ timeout: 15_000 })
  // READY 相位只在模板清单未就绪的窗口内可见（清单就绪后立即自动开始）：把首次 templates
  // 延迟 1.5 秒，保证在真实宿主采到 READY 的主按钮（「开始优化」）与就绪态文案。
  let templatesDelayed = false
  await page.route('**/dsh-prompt-optimizer/templates', async (route) => {
    if (!templatesDelayed) {
      templatesDelayed = true
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    await route.continue()
  })
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 15_000 })
  await page.waitForSelector('[data-dsh-po-card] [data-dsh-po-action="start"]', {
    timeout: 15_000,
  })
  evidence.readyPrimaryButtons = await readPrimaryButtons()
  evidence.readyText = await page.locator('[data-dsh-po-card]').innerText()
  evidence.templateOptions = await page
    .locator('[data-dsh-po-card] [data-dsh-po-template] option')
    .allTextContents()
  evidence.cardParent = await page
    .locator('[data-dsh-po-card]')
    .evaluate((el) => el.parentElement?.tagName ?? null)
  // 首次打开：模板清单就绪后自动开始一次，不再有倒计时（06-ui.md §3/§4）。
  await page.waitForSelector('[data-dsh-po-status="running"]', { timeout: 30_000 })
  evidence.autoStarted = true
  // 首段到达前必须没有结果框（06-ui.md §3 RUNNING）：mock 在 start 后先等 FIRST_DELTA_HOLD_MS。
  evidence.beforeFirstDelta = await page.evaluate(() => ({
    resultTextareaCount: document.querySelectorAll(
      '[data-dsh-po-opt-region] textarea[data-dsh-po-result]',
    ).length,
    statusText:
      document.querySelector('[data-dsh-po-status="running"]')?.textContent?.trim() ?? null,
  }))
  // 等首 delta 到达（状态文案从「等待模型响应…」变为「仍在生成…」）再采运行期帧。
  await page.waitForFunction(
    (text) =>
      (document.querySelector('[data-dsh-po-status="running"]')?.textContent ?? '').includes(text),
    TEXT.running,
    { timeout: 15_000 },
  )
  evidence.crossPhase = { running: await readCrossPhaseFrame(), done: null }
  await page.screenshot({ path: resolve(outDir, 'card-running.png'), fullPage: true })
  await page.screenshot({ path: resolve(outDir, 'card-running-full.png'), fullPage: true })

  // DONE 的结构标记：结果右下角动作行只在 DONE 渲染（06-ui.md §4 FR-19/FR-38/FR-43）。
  await page.waitForSelector('[data-dsh-po-actions]', { timeout: 90_000 })
  await page.waitForTimeout(300)
  await recordMockResponse()
  evidence.doneText = await readResultText()
  evidence.doneStatus = (await page.locator('[data-dsh-po-status]').count())
    ? (await page.locator('[data-dsh-po-status]').last().innerText()).trim()
    : null
  evidence.actions = await page.locator('[data-dsh-po-actions] button').allTextContents()
  evidence.footerButtons = await page.locator('[data-dsh-po-footer] button').allTextContents()
  evidence.primaryButtons = await readPrimaryButtons()
  evidence.firstRunHits = await page.evaluate(() => window.__DSH_PO_PROBE_MOCK__?.hits ?? null)
  // 历史区常显：首次 DONE 尚无历史组，区域头显示「历史优化（0）」，展开空态「暂无历史优化」。
  evidence.historyEmpty = await page.evaluate(() => {
    const details = document.querySelector('#dsh-po-history')
    if (!(details instanceof HTMLDetailsElement)) return null
    return {
      present: true,
      title: details.querySelector('[data-dsh-po-region-title]')?.textContent?.trim() ?? null,
      count: details.querySelector('[data-dsh-po-region-meta]')?.textContent?.trim() ?? null,
      emptyText: details.querySelector('[data-dsh-po-history-empty]')?.textContent?.trim() ?? null,
      open: details.open,
    }
  })
  evidence.originalCollapsed = await page
    .locator('details[data-dsh-po-original]')
    .evaluate((element) => element instanceof HTMLDetailsElement && element.open === false)
  evidence.originalReadonly = await page.evaluate(() => {
    const details = document.querySelector('details[data-dsh-po-original]')
    if (details === null) return null
    return (
      details.querySelector('textarea, input, select') === null &&
      details.querySelector('[data-dsh-po-original-text]') !== null
    )
  })
  // 结果区只有单一可编辑 textarea：无「结果 / 原文」切换控件，且只有一个结果 textarea。
  evidence.resultViewSwitchCount = await page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return 0
    return card.querySelectorAll(
      '[data-dsh-po-segrow], #dsh-po-result-tab-result, #dsh-po-result-tab-edit, [role="tablist"]',
    ).length
  })
  evidence.doneResultTextareaCount = await page
    .locator('[data-dsh-po-opt-region] textarea[data-dsh-po-result]')
    .count()
  evidence.doneEditable = await page.evaluate(() => {
    const areas = document.querySelectorAll('[data-dsh-po-opt-region] textarea[data-dsh-po-result]')
    const area = areas[0]
    return (
      areas.length === 1 &&
      document.querySelector('[data-dsh-po-opt-region] pre[data-dsh-po-result]') === null &&
      area instanceof HTMLTextAreaElement &&
      area.classList.contains('dsh-po-src-edit') &&
      !area.readOnly
    )
  })
  evidence.doneEditableText = await page
    .locator('[data-dsh-po-opt-region] textarea[data-dsh-po-result]')
    .inputValue()
  // R-04：DONE 底部主按钮文案为「优化」（onClick 仍为 start，行为不变）。
  const optimizeInDone = page.getByRole('button', { name: TEXT.optimize, exact: true })
  evidence.startEnabled =
    (await optimizeInDone.count()) > 0 ? await optimizeInDone.first().isEnabled() : false
  evidence.optimizeResponse =
    responses.filter((item) => item.url.includes('/optimize')).at(-1) ?? null
  // 布局信息层级（#87 D2/D3）：原始在前、结果在后；模板在顶部模板条；删除「当前选中版本」。
  evidence.compare = await page.evaluate((currentLabel) => {
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return null
    const original = card.querySelector('[data-dsh-po-original-text]')
    const result = card.querySelector('textarea[data-dsh-po-result], pre[data-dsh-po-result]')
    const resultText =
      result instanceof HTMLTextAreaElement ? result.value : (result?.textContent ?? null)
    const runbar = card.querySelector('[data-dsh-po-runbar]')
    const actionsEl = card.querySelector('[data-dsh-po-actions]')
    const historyEl = card.querySelector('[data-dsh-po-history]')
    const templateBar = card.querySelector('[data-dsh-po-template-bar]')
    const template = card.querySelector('[data-dsh-po-template]')
    return {
      originalText: original?.textContent?.slice(0, 80) ?? null,
      resultText: resultText === null ? null : resultText.slice(0, 80),
      hasDivider: card.querySelector('[data-dsh-po-compare-divider]') !== null,
      originalBeforeResult:
        original !== null && result !== null
          ? Boolean(original.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING)
          : null,
      templateBarContainsTemplate:
        templateBar !== null && template !== null ? templateBar.contains(template) : null,
      templateNotInRunbar: template !== null && runbar !== null ? !runbar.contains(template) : null,
      templateBarBeforeOriginal:
        templateBar !== null && original !== null
          ? Boolean(
              templateBar.compareDocumentPosition(original) & Node.DOCUMENT_POSITION_FOLLOWING,
            )
          : null,
      hasTemplateHint: card.querySelector('[data-dsh-po-template-hint]') !== null,
      currentLabelPresent: card.innerText.includes(currentLabel),
      hasMeta: card.querySelector('[data-dsh-po-meta]') !== null,
      regionTitle:
        card
          .querySelector('[data-dsh-po-opt-region] [data-dsh-po-region-title]')
          ?.textContent?.trim() ?? null,
      hasGroupTitle: card.querySelector('[data-dsh-po-group-title]') !== null,
      footerButtons: [...card.querySelectorAll('[data-dsh-po-footer] button')].map((button) =>
        button.textContent?.trim(),
      ),
      resultActions: [...card.querySelectorAll('[data-dsh-po-actions] button')].map((button) =>
        button.textContent?.trim(),
      ),
      actionsInOptRegion:
        card.querySelector('[data-dsh-po-opt-region] [data-dsh-po-actions]') !== null,
      actionsBeforeHistory:
        actionsEl !== null && historyEl !== null
          ? Boolean(actionsEl.compareDocumentPosition(historyEl) & Node.DOCUMENT_POSITION_FOLLOWING)
          : null,
      // 单层滚动（06 §12）：内层不得再有独立滚动条。
      innerScrollers: [
        ...card.querySelectorAll(
          '[data-dsh-po-result], [data-dsh-po-history], [data-dsh-po-original]',
        ),
      ].filter((node) => {
        const style = window.getComputedStyle(node)
        return (
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          node.scrollHeight > node.clientHeight + 1
        )
      }).length,
      // 「模板」标签不换行、不收缩、字间距生效（仅模板条）。
      templateLabelStyle: (() => {
        const label = card.querySelector('[data-dsh-po-template-label]')
        if (!(label instanceof HTMLElement)) return null
        const style = window.getComputedStyle(label)
        return {
          singleLine: label.scrollWidth <= label.clientWidth + 1,
          whiteSpace: style.whiteSpace,
          flexGrow: style.flexGrow,
          letterSpacing: Number.parseFloat(style.letterSpacing) || 0,
        }
      })(),
    }
  }, TEXT.currentLabel)
  evidence.originalBeforeResult = evidence.compare?.originalBeforeResult ?? null
  evidence.templateBarContainsTemplate = evidence.compare?.templateBarContainsTemplate ?? null
  evidence.templateNotInRunbar = evidence.compare?.templateNotInRunbar ?? null
  evidence.templateBarBeforeOriginal = evidence.compare?.templateBarBeforeOriginal ?? null
  evidence.hasTemplateHint = evidence.compare?.hasTemplateHint ?? null
  evidence.currentLabelPresent = evidence.compare?.currentLabelPresent ?? null
  evidence.regionTitle = evidence.compare?.regionTitle ?? null
  evidence.hasGroupTitle = evidence.compare?.hasGroupTitle ?? null
  evidence.actionsInOptRegion = evidence.compare?.actionsInOptRegion ?? null
  evidence.actionsBeforeHistory = evidence.compare?.actionsBeforeHistory ?? null
  evidence.innerScrollers = evidence.compare?.innerScrollers ?? null
  evidence.templateLabelStyle = evidence.compare?.templateLabelStyle ?? null
  // 焦点环（#87 D7）：先用键盘 Tab 建立键盘模态，再聚焦替换主按钮读 outline。
  // 宿主在 pointer 模态下会隐藏 :focus-visible，故必须先切到键盘模态，避免误判 0。
  await page.keyboard.press('Tab')
  evidence.focusRingWidth = await page.evaluate(() => {
    const target = document.querySelector(
      '[data-dsh-po-card] [data-dsh-po-actions] button[data-dsh-po-action="replace"]',
    )
    if (!(target instanceof HTMLElement)) return null
    target.focus()
    const style = window.getComputedStyle(target)
    if (style.outlineStyle === 'none') return 0
    return Number.parseFloat(style.outlineWidth) || 0
  })
  const doneCrossPhaseFrame = await readCrossPhaseFrame()
  evidence.crossPhase = {
    running: evidence.crossPhase?.running ?? null,
    done: doneCrossPhaseFrame,
  }
  await page.screenshot({ path: resolve(outDir, 'card-done.png'), fullPage: true })

  // 矮视口居中弹层（#87 D5）：临时把视口压到 240 高，卡片应切到居中类。
  const originalViewport = page.viewportSize() ?? { width: 1280, height: 900 }
  await page.setViewportSize({ width: 1280, height: 240 })
  await page.waitForTimeout(350)
  evidence.centeredLayout = await page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    return card instanceof HTMLElement ? card.classList.contains('dsh-po-card--centered') : null
  })
  await page.setViewportSize(originalViewport)
  await page.waitForTimeout(350)

  // 复制：写入剪贴板并回显「已复制」，内容等于当前选中版本全文。
  await page.getByRole('button', { name: TEXT.copy, exact: true }).click()
  await page.waitForTimeout(300)
  evidence.copiedLabel = await page
    .getByRole('button', { name: TEXT.copied, exact: true })
    .allTextContents()
  evidence.clipboard = await page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText()
    } catch (error) {
      return `error: ${String(error)}`
    }
  })
  evidence.clipboardMatchesResult =
    normalizeDraftText(evidence.clipboard) === normalizeDraftText(evidence.doneText)

  // 替换：把当前选中版本整段写回输入框，卡片仍停在 DONE 并回显「已替换」。
  await page.getByRole('button', { name: TEXT.replace, exact: true }).click()
  await page.waitForTimeout(600)
  // 三条断言强度不同，保留是为了区分失败原因：MatchesResult 按探针自身的换行
  // 归一化算严格相等；TextEqualsResult 连行内空白一起压平，回答「内容是否一致
  // 但排版不同」；ContainsResult 只要求写回文本包含结果全文，回答「是否整段写
  // 回而非截断」。
  evidence.composerAfterReplace = (await editor.innerText()).trim()
  evidence.composerMatchesResult =
    normalizeDraftText(evidence.composerAfterReplace) === normalizeDraftText(evidence.doneText)
  evidence.composerTextEqualsResult =
    collapseWhitespace(evidence.composerAfterReplace) === collapseWhitespace(evidence.doneText)
  evidence.composerContainsResult = normalizeDraftText(evidence.composerAfterReplace).includes(
    normalizeDraftText(evidence.doneText),
  )
  evidence.footerButtonsAfterReplace = await page
    .locator('[data-dsh-po-actions] button')
    .allTextContents()
  evidence.replacedLabel = await page
    .getByRole('button', { name: TEXT.replaced, exact: true })
    .allTextContents()
  await page.screenshot({ path: resolve(outDir, 'card-after-replace.png'), fullPage: true })

  // 结果就地编辑（FR-48、06-ui.md §10）：直接编辑单一时结果 textarea 后复制应拿到编辑全文，且不重发。
  const editable = page.locator('[data-dsh-po-opt-region] textarea[data-dsh-po-result]')
  if ((await editable.count()) > 0) {
    const editMarker = '【界面探针编辑】'
    const editedText = `${evidence.doneText}\n${editMarker}`
    await editable.fill(editedText)
    await page.waitForTimeout(300)
    evidence.editApplied = (await editable.inputValue()).includes(editMarker)
    await page.getByRole('button', { name: TEXT.copy, exact: true }).click()
    await page.waitForTimeout(300)
    evidence.clipboardAfterEdit = await page.evaluate(async () => {
      try {
        return await navigator.clipboard.readText()
      } catch (error) {
        return `error: ${String(error)}`
      }
    })
    evidence.clipboardMatchesEdited =
      normalizeDraftText(evidence.clipboardAfterEdit) === normalizeDraftText(editedText)

    // 继续优化界面（06-ui.md §14）：迭代模板只给内置一项且禁用改选，底部只有提交。
    const continueButton = page.getByRole('button', {
      name: TEXT.continueOptimize,
      exact: true,
    })
    if ((await continueButton.count()) > 0) {
      await continueButton.first().click()
      await page.waitForSelector('[data-dsh-po-modal]', { timeout: 5_000 })
      evidence.iterateFooterButtons = await page
        .locator('[data-dsh-po-action="iterateSubmit"]')
        .allTextContents()
      evidence.iterateTemplateOptionCount = await page
        .locator('[data-dsh-po-iterate-template] option')
        .count()
      evidence.iterateTemplateDisabled = await page
        .locator('[data-dsh-po-iterate-template]')
        .isDisabled()
      await page.locator('[data-dsh-po-modal] [data-dsh-po-action="closeIterate"]').click()
      await page.waitForTimeout(300)
      evidence.iterateClosedStaysDone =
        (await page.locator('[data-dsh-po-modal]').count()) === 0 &&
        (await page.locator('[data-dsh-po-actions]').count()) > 0
      evidence.resultStillEdited = (await editable.inputValue()).includes(editMarker)
    }
  }

  // 第二轮：从 DONE 再点「优化」生成第二组，完成后历史区首次有历史组（默认折叠）。
  // 在此 DONE 采三区「展开/折叠」两态，再把历史区折叠回默认态，供第三轮运行期验证
  // 「保持折叠且锁定」（06-ui.md §3/§4/§8）。
  const optimizeButton = page.getByRole('button', { name: TEXT.optimize, exact: true })
  await optimizeButton.last().click()
  await page.waitForSelector('[data-dsh-po-status="running"]', { timeout: 30_000 })
  await page.waitForSelector('[data-dsh-po-status="running"]', {
    state: 'detached',
    timeout: 90_000,
  })
  await page.waitForSelector('[data-dsh-po-actions]', { timeout: 30_000 })
  await page.waitForTimeout(300)

  const originalDetails = 'details[data-dsh-po-original]'
  const historyDetails = '#dsh-po-history'
  const clickRegionSummary = async (selector) => {
    const summary = page.locator(`${selector} > summary`).first()
    if ((await summary.count()) > 0) {
      await summary.click()
      await page.waitForTimeout(250)
      // jsdom 外的真实宿主里 toggle 同步生效；这里等一拍让 open 状态落定再读。
      await page.waitForTimeout(150)
    }
  }

  // 默认态：优化区始终展开（普通容器）、原始区折叠、历史区折叠。
  const optimizeExpanded = await readOptimizeRegion()
  const originalCollapsed = await readRegion(originalDetails)
  const historyCollapsed = await readRegion(historyDetails)
  // 展开原始区 → 采展开态。
  await clickRegionSummary(originalDetails)
  const originalExpanded = await readRegion(originalDetails)
  // 优化工作区不是 details：点区域头不应改变结构，仍保持静态展开。
  await page.locator('[data-dsh-po-opt-region] [data-dsh-po-region-head]').first().click()
  await page.waitForTimeout(200)
  const optimizeAfterClick = await readOptimizeRegion()
  // 展开历史区采两态箭头，然后折叠回默认态，作为第三轮运行期前置（锁定不强制展开）。
  await clickRegionSummary(historyDetails)
  const historyExpanded = await readRegion(historyDetails)
  // 三区样式互等取证（06 §5）：此刻原始区与历史区都已展开、历史组已有正文块，
  // 三区正文都能量到计算样式；采完再折叠回默认态，不影响后续轮次。
  evidence.regionLayout = await readRegionLayout()
  // 采完恢复默认折叠态：原始区与历史区都折回，运行期快照读的才是默认态。
  await clickRegionSummary(originalDetails)
  await clickRegionSummary(historyDetails)
  const historyCollapsedBeforeRun = await readRegion(historyDetails)
  evidence.regions = {
    originalExpanded,
    originalCollapsed,
    optimizeExpanded,
    optimizeAfterClick,
    historyExpanded,
    historyCollapsed,
    historyCollapsedBeforeRun,
  }
  evidence.donePrimaryButtons = await readPrimaryButtons()
  await page.screenshot({ path: resolve(outDir, 'card-done-history.png'), fullPage: true })

  // 第三轮：历史区折叠时点「优化」，运行期保持折叠且锁定；优化区始终展开、静态不可折叠。
  await optimizeButton.last().click()
  await page.waitForSelector('[data-dsh-po-status="running"]', {
    state: 'attached',
    timeout: 30_000,
  })
  evidence.running = {
    title: await page.evaluate(
      () =>
        document
          .querySelector('[data-dsh-po-opt-region] [data-dsh-po-region-title]')
          ?.textContent?.trim() ?? null,
    ),
    original: await readRegion(originalDetails),
    optimize: await readOptimizeRegion(),
    history: await readRegion(historyDetails),
  }
  evidence.running.primaryButtons = await readPrimaryButtons()
  // t10 取证：卡片默认被 max-height（≤680）夹住、body 内部滚动，运行期两个区头常不同帧。
  // 截图前放大视口并把滚动复位到卡片顶部；仅在截图瞬间注入一条样式覆盖解除 max-height
  // 与 body 裁切，改按卡片元素整棵截图，截完立即移除并恢复视口。
  const captureViewport = page.viewportSize() ?? { width: 1280, height: 900 }
  await page.setViewportSize({ width: 1280, height: 1500 })
  await page.evaluate(() => {
    window.scrollTo({ top: 0 })
    // 卡片 body 是实际滚动容器但没有 data-* 锚点，逐个复位内容区滚动位，避免用类名选择器。
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return
    card.scrollTop = 0
    for (const node of card.querySelectorAll('*')) {
      node.scrollTop = 0
    }
  })
  const expansionStyle = await page.addStyleTag({
    content:
      '[data-dsh-po-card]{max-height:none!important;height:auto!important}' +
      '[data-dsh-po-card]>*{overflow:visible!important;max-height:none!important}',
  })
  await page.waitForTimeout(300)
  // evidence 记录两个区头的矩形，自证「优化工作区」与「历史优化」同帧可见。
  evidence.running.heads = await page.evaluate(() => {
    const rectOf = (selector) => {
      const node = document.querySelector(selector)
      if (node === null) return null
      const rect = node.getBoundingClientRect()
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) }
    }
    const optimize = rectOf('[data-dsh-po-opt-region] [data-dsh-po-region-head]')
    const history = rectOf('#dsh-po-history > summary')
    const viewportHeight = window.innerHeight
    const sameFrame =
      optimize !== null && history !== null && optimize.top >= 0 && history.bottom <= viewportHeight
    return { optimize, history, viewportHeight, sameFrame }
  })
  const runningHistoryShot = resolve(outDir, 'card-running-history.png')
  try {
    // 解除 max-height 后按卡片整棵元素截图，两个区头同属一张图。
    await page.locator('[data-dsh-po-card]').screenshot({ path: runningHistoryShot })
  } catch {
    // 元素超出视口边界时退回整页截图，仍保留同帧证据与 rect 记录。
    await page.screenshot({ path: runningHistoryShot, fullPage: true })
  }
  await expansionStyle.evaluate((node) => node.remove())
  await page.setViewportSize(captureViewport)

  // 关闭即中止：重新打开（自动开始）随即关闭，确认卡片消失且无残留。
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(400)
  evidence.cardAfterClose = await page.locator('[data-dsh-po-card]').count()
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(600)
  evidence.cardAfterAbort = await page.locator('[data-dsh-po-card]').count()

  // 错误态（D8/D9）：关掉 fetch mock（让请求回到 page.route），拦下 optimize 返回 400，底部只有「开始优化」，模板仍可改选。
  await page.evaluate(() => {
    if (window.__DSH_PO_PROBE_MOCK__) window.__DSH_PO_PROBE_MOCK__.active = false
  })
  await page.route('**/dsh-prompt-optimizer/optimize', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E_BAD_REQUEST', message: '界面探针注入的失败' }),
    }),
  )
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-error]', { timeout: 20_000 })
  evidence.errorFooterButtons = await page.locator('[data-dsh-po-footer] button').allTextContents()
  evidence.errorPrimaryButtons = await readPrimaryButtons()
  evidence.errorTemplateDisabled = await page.locator('[data-dsh-po-template]').isDisabled()
  evidence.errorBlockInOptRegion = await page.evaluate(
    () => document.querySelector('[data-dsh-po-opt-region] [data-dsh-po-error]') !== null,
  )
  evidence.errorBannerInOptRegion = await page.evaluate(
    () =>
      document.querySelector(
        '[data-dsh-po-opt-region] [data-dsh-po-error] [data-dsh-po-banner="error"]',
      ) !== null,
  )
  evidence.errorBannerOutsideOptRegion = await page.evaluate(
    () => document.querySelector('[data-dsh-po-compare] > [data-dsh-po-banner="error"]') !== null,
  )
  await page.screenshot({ path: resolve(outDir, 'card-error.png'), fullPage: true })
  await page.unroute('**/dsh-prompt-optimizer/optimize')
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(300)

  // 空草稿态：不打开卡片，只弹 toast「请在输入内容之后重试」（06-ui.md §4 EMPTY 说明）。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(300)
  await entry.first().click()
  await page.waitForTimeout(800)
  evidence.emptyCardCount = await page.locator('[data-dsh-po-card]').count()
  evidence.emptyToastText = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('body *')].filter(
      (one) => one.children.length === 0 && one.textContent?.includes('请在输入内容之后重试'),
    )
    return nodes
      .map((one) => (one.textContent ?? '').trim())
      .join(' | ')
      .slice(0, 120)
  })
  await page.screenshot({ path: resolve(outDir, 'card-empty.png'), fullPage: true })
} finally {
  evidence.responses = responses
  evidence.logs = logs.slice(-30)
  await writeFile(resolve(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  await browser.close()
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
}
