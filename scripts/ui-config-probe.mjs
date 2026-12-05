/**
 * 真实宿主配置表单探针：打开插件详情页，检查 7 个配置项、越界拒绝与保存。
 *
 * 用法：node scripts/ui-config-probe.mjs <baseUrl> <outDir>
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
  await page.waitForTimeout(2600)
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const hasDialog = await page.evaluate(() => document.querySelector('[role="dialog"]') !== null)
    if (!hasDialog) {
      await page.waitForTimeout(500)
      continue
    }
    await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const buttons = dialog === null ? [] : [...dialog.querySelectorAll('button')]
      ;(buttons.find((b) => b.textContent?.trim() === '继续') ?? buttons.at(-1))?.click()
    })
    await page.waitForTimeout(700)
  }

  await page.getByRole('button', { name: '插件', exact: true }).first().click()
  await page.waitForTimeout(1200)
  const row = page.getByText('提示词优化器', { exact: true }).first()
  await row.waitFor({ timeout: 10_000 })
  await row.click()
  await page.waitForTimeout(1200)

  evidence.detailVisible = await page.locator('[data-plugin-detail="dsh-prompt-optimizer"]').count()
  await page.screenshot({ path: resolve(outDir, 'plugin-detail.png'), fullPage: true })

  const config = page.locator('[data-plugin-config]')
  evidence.configSection = await config.count()
  if (evidence.configSection > 0) {
    const section = config.first()
    evidence.sectionText = await section
      .innerText()
      .catch((error) => `innerText failed: ${error.message}`)
    evidence.sectionHtml = (await section.innerHTML().catch(() => '')).slice(0, 1500)
    evidence.fieldCount = await section.locator('input').count()
    evidence.labels = await section.locator('label').allInnerTexts()
    evidence.values = await section
      .locator('input')
      .evaluateAll((nodes) =>
        nodes.map((node) => (node.type === 'checkbox' ? String(node.checked) : node.value)),
      )
    evidence.title = await section
      .locator('.dsh-po-config__title')
      .innerText()
      .catch(() => null)
    await page.screenshot({ path: resolve(outDir, 'plugin-config.png'), fullPage: true })

    const model = section.locator('#dsh-po-config-modelOverride')
    await model.fill('bad-model')
    await page.waitForTimeout(100)
    await section.locator('.dsh-po-config__save').click()
    await page.waitForTimeout(300)
    evidence.invalidModelMessage = await section.locator('[role="status"]').allInnerTexts()
    await model.fill('')
    await page.waitForTimeout(100)
    await section.locator('.dsh-po-config__save').click()
    await page.waitForTimeout(300)

    const countdown = section.locator('#dsh-po-config-countdownSeconds')
    if ((await countdown.count()) === 0) {
      evidence.logs = logs.slice(-20)
    } else {
      await countdown.fill('61')
      await section.locator('.dsh-po-config__save').click()
      await page.waitForTimeout(400)
      evidence.invalidMessage = await section.locator('[role="status"]').allInnerTexts()

      await countdown.fill('0')
      await section.locator('.dsh-po-config__save').click()
      await page.waitForTimeout(500)
      evidence.zeroAcceptedMessage = await section.locator('[role="status"]').allInnerTexts()
      evidence.zeroAcceptedValue = await countdown.inputValue()

      await countdown.fill('6')
      await page.waitForTimeout(150)
      await section.locator('.dsh-po-config__save').click()
      await page.waitForTimeout(1200)
      evidence.savedMessage = await section.locator('[role="status"]').allInnerTexts()
      evidence.countdownAfterSave = await countdown.inputValue()
    }
  }
  evidence.logs = logs.slice(-20)
} finally {
  await writeFile(
    resolve(outDir, 'config-evidence.json'),
    JSON.stringify(evidence, null, 2),
    'utf8',
  )
  await browser.close()
}
console.log(JSON.stringify(evidence, null, 2))
