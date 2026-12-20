/**
 * 真实宿主配置表单探针：打开插件详情页，检查配置项、越界拒绝与保存。
 *
 * 覆盖 06-ui §11 的控件形态契约——默认模板是下拉、数字字段只有一个数字输入框
 * （`input[type=number]`，保留原生上下步进，不再渲染滑块）、模板清单取不到时降级为文本输入
 * 且降级可见。数字框能否正常输入与保存回写仍上手改一次值取证。
 *
 * 用法：node scripts/ui-config-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { openProbePage, probeDir, readTextTable, requireBaseUrl } from './browser.mjs'

/** 模板清单接口；降级路径靠拦截它返回空清单来触发。 */
const TEMPLATES_ROUTE = '**/dsh-prompt-optimizer/templates'

/** 模型清单接口；降级路径靠拦截它返回空清单来触发。 */
const MODELS_ROUTE = '**/dsh-prompt-optimizer/models'

/** 数字字段：一个数字输入框，用 `#dsh-po-config-*` 定位（探针白名单里的 id 形态）。 */
const NUMBER_FIELDS = ['maxInputChars']

const baseUrl = requireBaseUrl()
const outDir = probeDir('.scratch/ui-probe')

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  pluginsTab: '插件',
  pluginTitle: '提示词优化器',
})

await mkdir(outDir, { recursive: true })
const { browser, page, logs } = await openProbePage({
  pageOptions: { viewport: { width: 1280, height: 900 } },
})
const evidence = {}

/** 关掉引导弹窗、进「插件」页并打开本插件详情，返回配置区 locator。 */
async function openConfig() {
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
  return page.locator('[data-plugin-config]')
}

/** 逐个数字字段定位 `#dsh-po-config-${key}`，记录是否存在与其 `type`。 */
async function collectNumberFields(section) {
  const numberFields = []
  for (const key of NUMBER_FIELDS) {
    const input = section.locator(`#dsh-po-config-${key}`)
    if ((await input.count()) !== 1) {
      numberFields.push({ key, present: false })
      continue
    }
    const type = await input.getAttribute('type')
    numberFields.push({ key, present: true, type })
  }
  return numberFields
}

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  const config = await openConfig()

  evidence.detailVisible = await page.locator('[data-plugin-detail="dsh-prompt-optimizer"]').count()
  await page.screenshot({ path: resolve(outDir, 'plugin-detail.png'), fullPage: true })

  evidence.configSection = await config.count()
  if (evidence.configSection > 0) {
    const section = config.first()
    evidence.sectionText = await section
      .innerText()
      .catch((error) => `innerText failed: ${error.message}`)
    evidence.sectionHtml = (await section.innerHTML().catch(() => '')).slice(0, 1500)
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
    // 数字字段已去滑块：range 数量应恒为 0。
    evidence.rangeCount = await section.locator('input[type="range"]').count()
    // 数字字段一个数字输入框，数字框数量应是 1（§11 控件形态）。
    evidence.numberInputCount = await section.locator('input[type="number"]').count()
    await page.screenshot({ path: resolve(outDir, 'plugin-config.png'), fullPage: true })

    evidence.numberFields = await collectNumberFields(section)

    // 模型与推理等级控件（06-ui §11）：标签名、选项、分组、初始状态与同排位置。
    const model = section.locator('#dsh-po-config-modelOverride')
    const effort = section.locator('#dsh-po-config-reasoningEffort')
    evidence.modelTag = await model.evaluate((node) => node.tagName).catch(() => null)
    evidence.modelOptions = await model
      .locator('option')
      .evaluateAll((nodes) => nodes.map((node) => node.value))
      .catch(() => [])
    evidence.modelGroups = await model
      .locator('optgroup')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('label')))
      .catch(() => [])
    evidence.modelValueInitial = await model.inputValue().catch(() => null)
    evidence.effortTag = await effort.evaluate((node) => node.tagName).catch(() => null)
    evidence.effortDisabledInitial = await effort.isDisabled().catch(() => null)
    evidence.effortAfterModel = await page
      .evaluate(() => {
        const modelNode = document.querySelector('#dsh-po-config-modelOverride')
        const effortNode = document.querySelector('#dsh-po-config-reasoningEffort')
        if (modelNode === null || effortNode === null) return false
        const modelRect = modelNode.getBoundingClientRect()
        const effortRect = effortNode.getBoundingClientRect()
        const sameRow = Math.abs(modelRect.top - effortRect.top) < 8
        return sameRow && effortRect.left >= modelRect.right - 2
      })
      .catch(() => false)

    if (evidence.modelTag === 'SELECT') {
      const states = []
      for (const value of evidence.modelOptions.filter((one) => one !== '')) {
        await model.selectOption(value)
        await page.waitForTimeout(80)
        states.push({
          model: value,
          disabled: await effort.isDisabled().catch(() => null),
          efforts: await effort
            .locator('option')
            .evaluateAll((nodes) => nodes.map((node) => node.value))
            .catch(() => []),
        })
      }
      evidence.modelEffortStates = states
      const withEffort = states.find(
        (one) => one.disabled === false && one.efforts.some((id) => id !== ''),
      )
      if (withEffort !== undefined) {
        await model.selectOption(withEffort.model)
        await page.waitForTimeout(80)
        await effort.selectOption(withEffort.efforts.find((id) => id !== ''))
        await page.waitForTimeout(80)
        await section.locator('[data-dsh-po-config-save]').click()
        await page.waitForTimeout(400)
        evidence.savedModelValue = await model.inputValue().catch(() => null)
        evidence.savedEffortValue = await effort.inputValue().catch(() => null)
      }
      // 切回「跟随主会话默认」并保存，恢复初始配置再测其它字段。
      await model.selectOption('')
      await page.waitForTimeout(80)
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(300)
    }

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

  // 降级路径：模板清单与模型清单都为空 → 默认模板与模型退回文本输入、等级下拉隐藏，
  // 字段说明里能看到降级提示；同时用降级后的模型文本框取证格式非法拒绝保存（§11）。
  await page.route(TEMPLATES_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ templates: [], errors: [] }),
    }),
  )
  await page.route(MODELS_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ providers: [], failures: [] }),
    }),
  )
  await page.reload({ waitUntil: 'networkidle' })
  const degraded = await openConfig()
  evidence.degradeSection = await degraded.count()
  if (evidence.degradeSection > 0) {
    const section = degraded.first()
    evidence.degradeTag = await section
      .locator('#dsh-po-config-defaultTemplateId')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.degradeModelTag = await section
      .locator('#dsh-po-config-modelOverride')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.degradeEffortTag = await section
      .locator('#dsh-po-config-reasoningEffort')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.degradeText = await section.innerText().catch(() => '')
    await page.screenshot({ path: resolve(outDir, 'plugin-config-degrade.png'), fullPage: true })

    const degradedModel = section.locator('#dsh-po-config-modelOverride')
    if ((await degradedModel.count()) === 1) {
      await degradedModel.fill('bad-model')
      await page.waitForTimeout(100)
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(300)
      evidence.invalidModelMessage = await section.locator('[role="status"]').allInnerTexts()
      await degradedModel.fill('')
      await page.waitForTimeout(100)
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(300)
    }
  }
  await page.unroute(TEMPLATES_ROUTE)
  await page.unroute(MODELS_ROUTE)

  evidence.logs = logs.slice(-20)
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'config-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
