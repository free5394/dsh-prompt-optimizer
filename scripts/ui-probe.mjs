/**
 * 真实宿主 UI 探针：用本机 Edge 打开宿主页面，操作入口按钮与卡片，记录 DOM 证据。
 * 只用于宿主契约验证与手工验收，不进入发布产物。
 *
 * 用法：node scripts/ui-probe.mjs <baseUrl> [outDir] [--text=继续] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser, readTextTable, requireBaseUrl } from './browser.mjs'

const baseUrl = requireBaseUrl()
const outDir = resolve(process.argv[3] ?? '.scratch/ui-probe')

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  workspace: '选择工作区',
  pluginTitle: 'dsh-prompt-optimizer',
  start: '开始优化',
  close: '关闭',
  continueOptimize: '继续优化',
  iterateConfirm: '提交',
  stop: '停止',
  running: '仍在生成…',
  done: '已完成',
  emptyToast: '请在输入内容之后重试',
})

const OPTIMIZE_PATH = '**/dsh-prompt-optimizer/optimize'

await mkdir(outDir, { recursive: true })

const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const evidence = {}
const logs = []
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))

/**
 * 卡片可能因宿主 autoStart 立即开跑（countdownSeconds=0）：只有「开始优化」按钮存在且可用时才点，
 * 否则视为已经在跑，直接等待完成。避免了「刚打开就开始、按钮已变停止」导致的点击超时。
 */
async function maybeStart() {
  const startButton = page.getByRole('button', { name: TEXT.start, exact: true })
  const count = await startButton.count()
  if (
    count > 0 &&
    (await startButton
      .first()
      .isEnabled()
      .catch(() => false))
  ) {
    await startButton
      .first()
      .click()
      .catch(() => undefined)
  }
}

/** 关掉宿主的引导弹窗，最多尝试 6 次。 */
async function dismissDialogs() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const hasDialog = await page.evaluate(() => document.querySelector('[role="dialog"]') !== null)
    if (!hasDialog) return
    await page.evaluate((continueText) => {
      const dialog = document.querySelector('[role="dialog"]')
      if (dialog === null) return
      const buttons = [...dialog.querySelectorAll('button')]
      const target = buttons.find((b) => b.textContent?.trim() === continueText) ?? buttons.at(-1)
      target?.click()
    }, TEXT.continue)
    await page.waitForTimeout(700)
  }
}

try {
  // 确定性 SSE 回包：本探针校验的是卡片界面契约（组/版本/历史/停止），不该依赖宿主是否
  // 配了模型。停止那一轮要验「在途可停」，会临时撤掉它再挂回去。
  const successRoute = async (route) => {
    let body = {}
    try {
      body = route.request().postDataJSON() ?? {}
    } catch {
      body = {}
    }
    const text = `优化后的提示词（界面探针模拟）：${String(body.prompt ?? '').slice(0, 40)}`
    const sse = [
      `event: start\ndata: ${JSON.stringify({ requestId: 'probe_1', templateId: body.templateId, mode: body.mode, model: { provider: 'probe', model: 'mock' } })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ requestId: 'probe_1', text })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ requestId: 'probe_1', text, durationMs: 1 })}\n\n`,
    ].join('')
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    })
  }
  // 要验真实模型联调时设 UI_PROBE_REAL_MODEL=1，全程不打桩。
  if (process.env.UI_PROBE_REAL_MODEL !== '1') {
    await page.route(OPTIMIZE_PATH, successRoute)
  }

  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await dismissDialogs()

  const workspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await workspace.count()) {
    await workspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.pluginTitle, exact: true })
    if (await item.count()) await item.first().click()
    await page.waitForTimeout(600)
  }

  const editor = page.locator('[data-composer-input]')
  await editor.waitFor({ timeout: 15_000 })
  await editor.click()
  await page.keyboard.type('第一行：界面探针')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('第二行：保留换行')
  await page.waitForTimeout(300)

  const entry = page.locator('[data-dsh-po-entry]')
  await entry.first().waitFor({ timeout: 15_000 })
  evidence.entryCount = await entry.count()
  evidence.entryAriaLabel = await entry.first().getAttribute('aria-label')
  evidence.entryBox = await entry.first().boundingBox()

  await entry.first().hover()
  await page.waitForTimeout(650)
  evidence.tooltipVisible = await page.locator('[data-dsh-po-tooltip]').count()
  evidence.tooltipText =
    evidence.tooltipVisible > 0 ? await page.locator('[data-dsh-po-tooltip]').innerText() : null

  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(600)

  const card = page.locator('[data-dsh-po-card]')
  evidence.cardParent = await card.evaluate((el) => el.parentElement?.tagName ?? null)
  evidence.cardTitle = await page
    .locator('[data-dsh-po-card-title]')
    .innerText()
    .catch(() => null)
  evidence.statusText = await page
    .locator('[data-dsh-po-status]')
    .last()
    .innerText()
    .catch(() => null)
  evidence.emptyVisible = await page.locator('[data-dsh-po-card] [data-dsh-po-empty]').count()
  // 历史区只在 DONE 且已有历史组时渲染；刚打开时可能还没有，缺元素按 null 记，不能等到超时。
  evidence.detailsOpen = await page
    .locator('[data-dsh-po-history]')
    .evaluate((el) => el.open)
    .catch(() => null)
  evidence.overlayProbeCount = await page.locator('[data-dsh-po-overlay-probe]').count()
  evidence.errorTextVisible = await page.locator('[data-dsh-po-error]').count()

  const cardBox = await card.boundingBox()
  const composerBox = await page.locator('[data-composer-card]').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom, width: rect.width }
  })
  evidence.cardBox = cardBox
  evidence.composerBox = composerBox
  evidence.overlap = cardBox !== null && cardBox.y + cardBox.height > composerBox.top

  await page.keyboard.press('Shift+Tab')
  evidence.focusTrapBack = await page.evaluate(
    () => document.activeElement?.textContent?.trim() ?? '',
  )
  await page.keyboard.press('Tab')
  evidence.focusTrapForward = await page.evaluate(
    () =>
      document.activeElement?.getAttribute('aria-label') ??
      document.activeElement?.textContent?.trim() ??
      '',
  )
  await page.screenshot({ path: resolve(outDir, 'card-open.png'), fullPage: true })

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  evidence.cardAfterEscape = await card.count()
  evidence.focusAfterEscape = await page.evaluate(
    () => document.activeElement?.hasAttribute('data-dsh-po-entry') === true,
  )

  // 错误分支：拦下 optimize 请求返回 400，确认卡片显示错误文案而不是卡在生成中。
  const failRoute = (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E_BAD_REQUEST', message: '界面探针注入的失败' }),
    })
  await page.route(OPTIMIZE_PATH, failRoute)
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await maybeStart()
  await page.waitForSelector('[data-dsh-po-error]', { timeout: 10_000 }).catch(() => undefined)
  evidence.errorTextVisibleAfterStart = await page.locator('[data-dsh-po-error]').count()
  evidence.errorText = await page
    .locator('[data-dsh-po-error]')
    .innerText()
    .catch(() => null)
  evidence.statusAfterError = await page
    .locator('[data-dsh-po-status]')
    .last()
    .innerText()
    .catch(() => null)
  await page.screenshot({ path: resolve(outDir, 'card-error.png'), fullPage: true })
  // 只撤掉 400 这条覆盖，让上面注册的确定性 SSE 重新接管；全撤会把成功路径也撤掉。
  await page.unroute(OPTIMIZE_PATH, failRoute)
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(300)

  // 空草稿态：清空输入框后点入口只弹 toast，不打开卡片（06 §2，EMPTY 相位已移除）。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(300)
  await entry.first().click()
  // 等 toast 文案出现（卡片本就是不该出现的，等卡片只会等成超时）。
  evidence.emptyToastText = await page
    .getByText(TEXT.emptyToast, { exact: true })
    .first()
    .innerText()
    .catch(() => null)
  evidence.cardAfterEmptyClick = await page.locator('[data-dsh-po-card]').count()
  await page.screenshot({ path: resolve(outDir, 'card-empty.png'), fullPage: true })
  // 点入口不打开卡片，Esc 无处可关；等 toast 自行消失即可，不按 Esc 免得关掉别的东西。
  await page.waitForTimeout(3200)

  // 优化组 / 版本链 / 历史区 / 停止横幅（PR #46 回归，对应规格 06 §4）。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.type('请把这段产品介绍改写得更简洁有力，突出核心卖点。')
  await page.waitForTimeout(300)
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(600)

  const cardEl = page.locator('[data-dsh-po-card]')
  const statusText = () =>
    page
      .locator('[data-dsh-po-card] [data-dsh-po-status]')
      .last()
      .innerText()
      .catch(() => '')
  const currentGroupTitle = async () => {
    // 运行期行1 组名用 data-dsh-po-opt-gname；data-dsh-po-group-title 仅用于新建组运行期旧当前组与历史组。
    const gname = page.locator('[data-dsh-po-opt-gname]').last()
    if ((await gname.count()) > 0) return gname.innerText().catch(() => null)
    return page
      .locator('[data-dsh-po-group-title]')
      .first()
      .innerText()
      .catch(() => null)
  }
  const waitDone = () =>
    page.waitForFunction(
      (doneText) =>
        [...document.querySelectorAll('[data-dsh-po-card] [data-dsh-po-status]')].some(
          (node) => node.textContent?.includes(doneText) === true,
        ),
      TEXT.done,
      { timeout: 120_000 },
    )
  const waitLeaveDone = () =>
    page
      .waitForFunction(
        (doneText) => {
          const status = document.querySelector('[data-dsh-po-card] [data-dsh-po-status]')
          return status !== null && status.textContent?.includes(doneText) !== true
        },
        TEXT.done,
        { timeout: 30_000 },
      )
      .catch(() => undefined)
  const selectedVersionLabel = () =>
    page
      .locator('[data-dsh-po-versions] button[aria-pressed="true"]')
      .first()
      .innerText()
      .catch(() => null)

  // 1) 首次优化产出 v1（单版本不显示版本条）。卡片打开时会自动跑一次并已到 DONE，
  //    所以这里只按一次「开始优化」新建一组，用组标题与版本条数量核对。
  await page.getByRole('button', { name: TEXT.start, exact: true }).last().click()
  await waitLeaveDone()
  await waitDone()
  evidence.groupFirstTitle = await currentGroupTitle()
  evidence.groupFirstVersionBar = await page.locator('[data-dsh-po-versions] button').count()

  // 2) 继续优化 → 追加 v2，版本条出现两个版本且选中 v2。
  await page.getByRole('button', { name: TEXT.continueOptimize, exact: true }).click()
  await page.waitForSelector('#dsh-po-iterate-direction', { timeout: 10_000 })
  evidence.iterateModalParent = await page
    .locator('[data-dsh-po-modal]')
    .evaluate((el) => el.parentElement?.tagName ?? null)
  await page.fill('#dsh-po-iterate-direction', '更简短，控制在三句话内')
  await page.getByRole('button', { name: TEXT.iterateConfirm, exact: true }).click()
  await waitLeaveDone()
  await waitDone()
  evidence.versionLabels = await page.locator('[data-dsh-po-versions] button').allTextContents()
  evidence.versionBarAriaLabel = await page
    .locator('[data-dsh-po-versions]')
    .first()
    .getAttribute('aria-label')
  evidence.selectedAfterV2 = await selectedVersionLabel()
  await page.screenshot({ path: resolve(outDir, 'card-version-bar.png'), fullPage: true })

  // 3) 切换版本：点 v1 → 选中切回 v1。
  await page.locator('[data-dsh-po-versions] button').first().click()
  await page.waitForTimeout(300)
  evidence.selectedAfterSwitch = await selectedVersionLabel()

  // 4) 继续优化运行中：组号应为当前组（1）而非下一组（2）；停止后显示「已停止」横幅、版本保留。
  //    这里换成一个永不回包的桩：要验的是「在途可停」，秒回的 SSE 或本机没模型时秒失败的真请求
  //    都点不到「停止」。桩只要不 fulfill/abort 就一直挂着，客户端 abort 时它自行失效。
  const pendingRoute = () => new Promise(() => {})
  await page.unroute(OPTIMIZE_PATH, successRoute)
  await page.route(OPTIMIZE_PATH, pendingRoute)
  await page.getByRole('button', { name: TEXT.continueOptimize, exact: true }).click()
  await page.waitForSelector('#dsh-po-iterate-direction', { timeout: 10_000 })
  await page.fill('#dsh-po-iterate-direction', '再压缩一版')
  await page.getByRole('button', { name: TEXT.iterateConfirm, exact: true }).click()
  let runningTitle = null
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await statusText()).includes(TEXT.running)) {
      runningTitle = await currentGroupTitle()
      break
    }
    await page.waitForTimeout(100)
  }
  evidence.runningTitle = runningTitle
  await page.screenshot({ path: resolve(outDir, 'card-running.png'), fullPage: true })
  await page
    .getByRole('button', { name: TEXT.stop, exact: true })
    .waitFor({ state: 'visible', timeout: 15_000 })
    .catch(() => undefined)
  evidence.stopVisibleWhileRunning = await page
    .getByRole('button', { name: TEXT.stop, exact: true })
    .count()
  await page.getByRole('button', { name: TEXT.stop, exact: true }).click()
  await waitDone()
  await page.waitForTimeout(400)
  evidence.stoppedBanner = await page
    .locator('[data-dsh-po-banner]')
    .last()
    .innerText()
    .catch(() => null)
  evidence.versionCountAfterStop = await page.locator('[data-dsh-po-versions] button').count()
  await page.screenshot({ path: resolve(outDir, 'card-stopped.png'), fullPage: true })

  // 5) 新建第二组：历史区出现，组号变 2。停止后回到 DONE 态，需先点底部「开始优化」。
  await page.route(OPTIMIZE_PATH, successRoute)
  await page.getByRole('button', { name: TEXT.start, exact: true }).last().click()
  await waitLeaveDone()
  await waitDone()
  evidence.secondGroupTitle = await currentGroupTitle()
  evidence.historyVisible = await page.locator('[data-dsh-po-history-group]').count()
  evidence.historySummary = await page
    .locator('[data-dsh-po-history] summary')
    .last()
    .innerText()
    .catch(() => null)
  await page.screenshot({ path: resolve(outDir, 'card-history.png'), fullPage: true })

  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  evidence.cardAfterGroupSequence = await cardEl.count()
} finally {
  evidence.logs = logs.slice(-20)
  await writeFile(resolve(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  await browser.close()
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
}
