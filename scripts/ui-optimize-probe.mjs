/**
 * 真实宿主手工验收：打开卡片 → 开始优化 → 校验 SSE 结果 → 关闭中止。
 *
 * 用法：node scripts/ui-optimize-probe.mjs <baseUrl> <outDir>
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const baseUrl = process.argv[2]
const outDir = resolve(process.argv[3] ?? '.scratch/ui-optimize')
if (baseUrl === undefined) throw new Error('缺少 baseUrl')

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

await mkdir(outDir, { recursive: true })

const browser = await chromium.launch({ executablePath: EDGE, headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const evidence = {}
const logs = []
const responses = []
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))
page.on('response', async (response) => {
  if (response.url().includes('/dsh-prompt-optimizer/')) {
    let body = null
    try {
      body = (await response.text()).slice(0, 2000)
    } catch {
      body = null
    }
    responses.push({
      url: response.url(),
      status: response.status(),
      type: response.headers()['content-type'],
      body,
    })
  }
})

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const hasDialog = await page.evaluate(() => document.querySelector('[role="dialog"]') !== null)
    if (!hasDialog) break
    await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      if (dialog === null) return
      const buttons = [...dialog.querySelectorAll('button')]
      const target = buttons.find((b) => b.textContent?.trim() === '继续') ?? buttons.at(-1)
      target?.click()
    })
    await page.waitForTimeout(700)
  }

  const chooseWorkspace = page.getByRole('button', { name: '选择工作区', exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: 'dsh-prompt-optimizer', exact: true })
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
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 15_000 })
  await page.waitForTimeout(1200)
  evidence.readyText = await page.locator('[data-dsh-po-card]').innerText()
  evidence.templateOptions = await page
    .locator('[data-dsh-po-card] select option')
    .allTextContents()
  evidence.cardParent = await page
    .locator('[data-dsh-po-card]')
    .evaluate((el) => el.parentElement?.tagName ?? null)
  await page.screenshot({ path: resolve(outDir, 'card-ready.png'), fullPage: true })

  const start = page.getByRole('button', { name: '开始优化', exact: true })
  evidence.startEnabled = await start.isEnabled()
  await start.click()

  await page.waitForFunction(
    () => {
      const card = document.querySelector('[data-dsh-po-card]')
      return card !== null && card.textContent?.includes('已完成')
    },
    undefined,
    { timeout: 90_000 },
  )
  evidence.doneText = await page.locator('.dsh-po-preview--result').innerText()
  evidence.doneStatus = await page.locator('.dsh-po-status').last().innerText()
  evidence.actions = await page.locator('.dsh-po-actions button').allTextContents()
  evidence.optimizeResponse =
    responses.filter((item) => item.url.includes('/optimize')).at(-1) ?? null
  await page.screenshot({ path: resolve(outDir, 'card-done.png'), fullPage: true })

  // 关闭即中止：重新打开并开始，随即关闭，确认卡片消失且无错误弹层。
  await page.getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.waitForTimeout(400)
  evidence.cardAfterClose = await page.locator('[data-dsh-po-card]').count()
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.getByRole('button', { name: '开始优化', exact: true }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.waitForTimeout(600)
  evidence.cardAfterAbort = await page.locator('[data-dsh-po-card]').count()

  // 空草稿态。
  await editor.click()
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(300)
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.waitForTimeout(600)
  evidence.emptyText = await page.locator('[data-dsh-po-card]').innerText()
  const emptyStart = page.getByRole('button', { name: '开始优化', exact: true })
  evidence.emptyStartDisabled =
    (await emptyStart.count()) === 0 ? true : await emptyStart.isDisabled()
  await page.screenshot({ path: resolve(outDir, 'card-empty.png'), fullPage: true })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
} finally {
  evidence.responses = responses
  evidence.logs = logs.slice(-30)
  await writeFile(resolve(outDir, 'evidence.json'), JSON.stringify(evidence, null, 2), 'utf8')
  await browser.close()
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`)
}
