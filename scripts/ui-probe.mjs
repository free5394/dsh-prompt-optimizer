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
})

const OPTIMIZE_PATH = '**/dsh-prompt-optimizer/optimize'

await mkdir(outDir, { recursive: true })

const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const evidence = {}
const logs = []
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))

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
  evidence.tooltipVisible = await page.locator('.dsh-po-tooltip').count()
  evidence.tooltipText =
    evidence.tooltipVisible > 0 ? await page.locator('.dsh-po-tooltip').innerText() : null

  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(600)

  const card = page.locator('[data-dsh-po-card]')
  evidence.cardParent = await card.evaluate((el) => el.parentElement?.tagName ?? null)
  evidence.cardTitle = await page
    .locator('.dsh-po-card__title')
    .innerText()
    .catch(() => null)
  evidence.statusText = await page
    .locator('.dsh-po-status')
    .last()
    .innerText()
    .catch(() => null)
  evidence.emptyVisible = await page.locator('[data-dsh-po-card] .dsh-po-empty').count()
  evidence.detailsOpen = await page.locator('.dsh-po-details').evaluate((el) => el.open)
  evidence.overlayProbeCount = await page.locator('[data-dsh-po-overlay-probe]').count()
  evidence.errorTextVisible = await page.locator('.dsh-po-error-text').count()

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
  await page.route(OPTIMIZE_PATH, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'E_BAD_REQUEST', message: '界面探针注入的失败' }),
    }),
  )
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.getByRole('button', { name: TEXT.start, exact: true }).click()
  await page.waitForSelector('.dsh-po-error-text', { timeout: 10_000 }).catch(() => undefined)
  evidence.errorTextVisibleAfterStart = await page.locator('.dsh-po-error-text').count()
  evidence.errorText = await page
    .locator('.dsh-po-error-text')
    .innerText()
    .catch(() => null)
  evidence.statusAfterError = await page
    .locator('.dsh-po-status')
    .last()
    .innerText()
    .catch(() => null)
  await page.screenshot({ path: resolve(outDir, 'card-error.png'), fullPage: true })
  await page.unroute(OPTIMIZE_PATH)
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(300)

  // 空草稿态：清空输入框后重新打开，确认空态文案与禁用的开始按钮。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(300)
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(400)
  evidence.emptyStateVisible = await page.locator('[data-dsh-po-card] .dsh-po-empty').count()
  evidence.emptyStateText = await page
    .locator('[data-dsh-po-card] .dsh-po-empty')
    .innerText()
    .catch(() => null)
  evidence.emptyStartDisabled = await page
    .getByRole('button', { name: TEXT.start, exact: true })
    .isDisabled()
    .catch(() => null)
  await page.screenshot({ path: resolve(outDir, 'card-empty.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
} finally {
  evidence.logs = logs.slice(-20)
  await writeFile(resolve(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  await browser.close()
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
}
