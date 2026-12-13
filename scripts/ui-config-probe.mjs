/**
 * 真实宿主配置表单探针：打开插件详情页，检查配置项、越界拒绝与保存。
 *
 * 用法：node scripts/ui-config-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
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
  pluginsTab: '插件',
  pluginTitle: '提示词优化器',
})

await mkdir(outDir, { recursive: true })
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const evidence = {}
const logs = []
page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const hasDialog = await page.evaluate(() => document.querySelector('[role="dialog"]') !== null)
    if (!hasDialog) {
      await page.waitForTimeout(500)
      continue
    }
    await page.evaluate((continueText) => {
      const dialog = document.querySelector('[role="dialog"]')
      const buttons = dialog === null ? [] : [...dialog.querySelectorAll('button')]
      ;(buttons.find((b) => b.textContent?.trim() === continueText) ?? buttons.at(-1))?.click()
    }, TEXT.continue)
    await page.waitForTimeout(700)
  }

  await page.getByRole('button', { name: TEXT.pluginsTab, exact: true }).first().click()
  await page.waitForTimeout(1200)
  const row = page.getByText(TEXT.pluginTitle, { exact: true }).first()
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
    // 默认模板是下拉、数字字段是「滑块 + 数字输入」（06-ui §11 控件形态），
    // 控件形态变了就等于设置页改坏了，所以三种控件都留证据。
    // 下拉没有专属 data 属性，用 `#dsh-po-config-*`（探针白名单里的 label 绑定 id）判标签名。
    evidence.templateTag = await section
      .locator('#dsh-po-config-defaultTemplateId')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.templateOptions = await section
      .locator('#dsh-po-config-defaultTemplateId option')
      .evaluateAll((nodes) => nodes.map((node) => node.value))
      .catch(() => [])
    evidence.templateGroups = await section
      .locator('#dsh-po-config-defaultTemplateId optgroup')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('label')))
      .catch(() => [])
    evidence.rangeCount = await section.locator('input[type="range"]').count()
    evidence.labels = await section.locator('label').allInnerTexts()
    evidence.values = await section
      .locator('input')
      .evaluateAll((nodes) =>
        nodes.map((node) => (node.type === 'checkbox' ? String(node.checked) : node.value)),
      )
    evidence.title = await section
      .locator('[data-dsh-po-config-title]')
      .innerText()
      .catch(() => null)
    await page.screenshot({ path: resolve(outDir, 'plugin-config.png'), fullPage: true })

    const model = section.locator('#dsh-po-config-modelOverride')
    await model.fill('bad-model')
    await page.waitForTimeout(100)
    await section.locator('[data-dsh-po-config-save]').click()
    await page.waitForTimeout(300)
    evidence.invalidModelMessage = await section.locator('[role="status"]').allInnerTexts()
    await model.fill('')
    await page.waitForTimeout(100)
    await section.locator('[data-dsh-po-config-save]').click()
    await page.waitForTimeout(300)

    const maxInput = section.locator('#dsh-po-config-maxInputChars')
    if ((await maxInput.count()) === 0) {
      evidence.logs = logs.slice(-20)
    } else {
      await maxInput.fill('200001')
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(400)
      evidence.invalidMessage = await section.locator('[role="status"]').allInnerTexts()

      await maxInput.fill('1000')
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(500)
      evidence.minAcceptedMessage = await section.locator('[role="status"]').allInnerTexts()
      evidence.minAcceptedValue = await maxInput.inputValue()

      await maxInput.fill('30000')
      await page.waitForTimeout(150)
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(1200)
      evidence.savedMessage = await section.locator('[role="status"]').allInnerTexts()
      evidence.maxInputAfterSave = await maxInput.inputValue()
    }
  }
  evidence.logs = logs.slice(-20)
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'config-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
