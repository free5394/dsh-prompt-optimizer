/**
 * 真实宿主配置表单探针：打开插件详情页，检查配置项、越界拒绝与保存。
 *
 * 覆盖 06-ui §11 的控件形态契约——默认模板是下拉、两个数字字段是「滑块 + 数字输入」双控件
 * 且绑定同一草稿值、模板清单取不到时降级为文本输入且降级可见。控件形态只看静态 DOM 不够，
 * 双控件是否真的同步必须上手改一次值才算证据。
 *
 * 用法：node scripts/ui-config-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser, readTextTable, requireBaseUrl } from './browser.mjs'

/** 模板清单接口；降级路径靠拦截它返回空清单来触发。 */
const TEMPLATES_ROUTE = '**/dsh-prompt-optimizer/templates'

/** 两个数字字段：滑块与数字框各自的 `#dsh-po-config-*` id（探针白名单里的 id 形态）。 */
const NUMBER_FIELDS = ['maxInputChars', 'countdownSeconds']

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

/**
 * 把受控 input 的值改成 `value` 并触发一次 input 事件。
 *
 * React 给 input 的值装了 setter 拦截，直接 `node.value = …` 会被它判成「没变」而不走
 * onChange；必须借原型上的原生 setter 绕过这层拦截，否则探针改的值进不了草稿，
 * 同步判定会永远看到旧值、把真同步误判成没同步。
 */
async function setInputValue(locator, value) {
  await locator.evaluate((node, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(node, next)
    node.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

/** 逐个数字字段改一次滑块、再改一次数字框，记录两侧是否互相跟上。 */
async function collectSync(section) {
  const sync = []
  for (const key of NUMBER_FIELDS) {
    const slider = section.locator(`#dsh-po-config-${key}-slider`)
    const number = section.locator(`#dsh-po-config-${key}`)
    if ((await slider.count()) !== 1 || (await number.count()) !== 1) {
      sync.push({ key, present: false })
      continue
    }
    const min = Number(await slider.getAttribute('min'))
    const toNumber = String(Number.isFinite(min) ? min + 7 : 7)
    await setInputValue(slider, toNumber)
    await page.waitForTimeout(150)
    const afterSlider = await number.inputValue()

    const toSlider = String(Number.isFinite(min) ? min + 3 : 3)
    await number.fill(toSlider)
    await page.waitForTimeout(150)
    const afterNumber = await slider.inputValue()

    sync.push({
      key,
      present: true,
      sliderToNumber: afterSlider === toNumber,
      numberToSlider: afterNumber === toSlider,
      afterSlider,
      afterNumber,
    })
  }
  return sync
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
    evidence.rangeCount = await section.locator('input[type="range"]').count()
    // 两个数字字段各有一对「滑块 + 数字框」，数字框数量应是 2（§11 双控件）。
    evidence.numberInputCount = await section.locator('input[type="number"]').count()
    await page.screenshot({ path: resolve(outDir, 'plugin-config.png'), fullPage: true })

    evidence.sync = await collectSync(section)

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

  // 降级路径：模板清单为空 → 默认模板应退回文本输入，且字段说明里能看到降级提示（§11）。
  await page.route(TEMPLATES_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ templates: [], errors: [] }),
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
    evidence.degradeText = await section.innerText().catch(() => '')
    await page.screenshot({ path: resolve(outDir, 'plugin-config-degrade.png'), fullPage: true })
  }
  await page.unroute(TEMPLATES_ROUTE)

  evidence.logs = logs.slice(-20)
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'config-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
