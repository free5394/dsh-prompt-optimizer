/**
 * 真实宿主 UI 探针：用本机 Edge 打开测试 profile，操作入口按钮与浮层，
 * 记录 DOM 证据与截图。仅用于 issue #1 的宿主契约验证，不进入发布产物。
 *
 * 用法：node scripts/ui-probe.mjs <baseUrl> <outDir>
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const baseUrl = process.argv[2]
const outDir = resolve(process.argv[3] ?? '.scratch/ui-probe')
if (baseUrl === undefined) throw new Error('缺少 baseUrl')

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

await mkdir(outDir, { recursive: true })

const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const evidence = {}
const logs = []
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await page.waitForTimeout(2600)
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const hasDialog = await page.evaluate(() => document.querySelector('[role="dialog"]') !== null)
    if (!hasDialog) {
      await page.waitForTimeout(600)
      continue
    }
    await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      if (dialog === null) return
      const buttons = [...dialog.querySelectorAll('button')]
      const target = buttons.find((b) => b.textContent?.trim() === '继续') ?? buttons.at(-1)
      target?.click()
    })
    await page.waitForTimeout(800)
  }

  const chooseWorkspace = page.getByRole('button', { name: '选择工作区', exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    await page.getByRole('menuitem', { name: 'dsh-prompt-optimizer', exact: true }).click()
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
  await page.waitForTimeout(1500)

  evidence.cardParent = await page
    .locator('[data-dsh-po-card]')
    .evaluate((el) => el.parentElement?.tagName ?? null)
  evidence.draftText = await page.locator('[data-dsh-po-draft]').innerText()
  evidence.draftLength = await page.locator('[data-dsh-po-draft]').getAttribute('data-draft-length')
  evidence.composerValue = await page.locator('[data-composer-input]').innerText()
  evidence.emptyVisible = await page.locator('[data-dsh-po-empty]').count()
  evidence.overlayProbeCount = await page.locator('[data-dsh-po-overlay-probe]').count()

  evidence.probes = await page.locator('.dsh-po-probe').evaluateAll((items) =>
    items.map((item) => ({
      status: item.getAttribute('data-status'),
      title: item.querySelector('.dsh-po-probe__title')?.textContent ?? '',
      evidence: item.querySelector('.dsh-po-probe__evidence')?.textContent ?? '',
    })),
  )

  const cardBox = await page.locator('[data-dsh-po-card]').boundingBox()
  const composerBox = await page.locator('[data-composer-card]').evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.top,
      bottom: rect.bottom,
    }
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
  evidence.cardAfterEscape = await page.locator('[data-dsh-po-card]').count()
  evidence.focusAfterEscape = await page.evaluate(
    () => document.activeElement?.getAttribute('data-dsh-po-entry') !== null,
  )

  // 空草稿态：清空输入框后重新打开，确认空态文案与插图可见。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(300)
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(800)
  evidence.emptyStateVisible = await page.locator('[data-dsh-po-empty]').count()
  evidence.emptyStateText =
    evidence.emptyStateVisible > 0 ? await page.locator('[data-dsh-po-empty]').innerText() : null
  await page.screenshot({ path: resolve(outDir, 'card-empty.png'), fullPage: true })

  // setDraft 行为：空草稿时写入两行探针文本，确认 composer 与 draftRev 同步变化。
  await page.getByRole('button', { name: '写入探针草稿', exact: true }).click()
  await page.waitForTimeout(500)
  evidence.composerAfterSetDraft = await page.locator('[data-composer-input]').innerText()
  evidence.setDraftProbe = await page.locator('.dsh-po-probe').evaluateAll((items) => {
    const hit = items.find(
      (item) =>
        item.querySelector('.dsh-po-probe__title')?.textContent?.includes('setDraft') === true,
    )
    return hit === undefined
      ? null
      : {
          status: hit.getAttribute('data-status'),
          evidence: hit.querySelector('.dsh-po-probe__evidence')?.textContent ?? '',
        }
  })
  evidence.clearProbeButton = await page
    .getByRole('button', { name: '清除探针草稿', exact: true })
    .count()
  if (evidence.clearProbeButton > 0) {
    await page.getByRole('button', { name: '清除探针草稿', exact: true }).click()
    await page.waitForTimeout(400)
    evidence.composerAfterClear = await page.locator('[data-composer-input]').innerText()
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)

  await page.screenshot({ path: resolve(outDir, 'card-closed.png'), fullPage: true })
} finally {
  evidence.logs = logs.slice(-20)
  await writeFile(resolve(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  await browser.close()
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
}
