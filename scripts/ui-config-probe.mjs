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
    evidence.configFieldCount = await section.locator('[data-dsh-po-config-field]').count()
    evidence.configFieldLabels = await section
      .locator('[data-dsh-po-config-field] > label')
      .allInnerTexts()
      .catch(() => [])
    evidence.modelFieldCount = await section.locator('#dsh-po-config-modelOverride').count()
    evidence.streamFieldCount = await section.locator('#dsh-po-config-stream').count()
    evidence.toggleFieldCount = await section.locator('input[type="checkbox"]').count()
    await page.screenshot({ path: resolve(outDir, 'plugin-config.png'), fullPage: true })
    // 设置卡视觉：单列排布、控件 34px 高、0.5px 边框、圆角 12px（§11 / DESIGN.md）。
    const firstField = section.locator('[data-dsh-po-config-field]').first()
    const card = section.locator('[data-dsh-po-config-card]').first()
    evidence.configCard = await card.count()
    evidence.configFieldHeights = await firstField
      .locator('input, select')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
      .catch(() => [])
    // 单列判定走几何：每个字段的 left / width 全相等（flex 容器的 gridTemplateColumns 恒为 none，判不出）。
    evidence.configFieldRects = await section
      .locator('[data-dsh-po-config-field]')
      .evaluateAll((els) =>
        els.map((el) => {
          const rect = el.getBoundingClientRect()
          return { left: Math.round(rect.left), width: Math.round(rect.width) }
        }),
      )
      .catch(() => [])
    // Chromium 把 0.5px 发丝描边的计算值报为 1px；要区分「0.5px 代码」与「真 1px 代码」，
    // 只能回看样式表规则本身声明的宽度（06-ui §8 / DESIGN.md）。这段必须写在 evaluate 回调内部，
    // 不能在 Node 侧定义后引用（回调会被序列化到页面里执行）。
    // Chromium 把 0.5px 发丝描边的计算值报为 1px；要区分「0.5px 代码」与「真 1px 代码」，
    // 回读插件自己注入的 <style> 文本，找命中选择器的声明（06-ui §8 / DESIGN.md）。
    // 不遍历 document.styleSheets：JS-injected <style> 的 cssRules 在部分构造下不可读。
    evidence.configControlStyle = await firstField
      .locator('input, select')
      .evaluateAll((els) => {
        if (els.length === 0) return null
        const el = els[0]
        const style = getComputedStyle(el)
        const pluginStyle = document.getElementById('dsh-prompt-optimizer-styles')
        const cssText = pluginStyle ? pluginStyle.textContent || '' : ''
        let declaredBorder = ''
        if (cssText) {
          const ruleRe = /([^{}]+)\{([^{}]*)\}/g
          let match
          while ((match = ruleRe.exec(cssText)) !== null) {
            const selector = match[1].trim()
            const body = match[2]
            if (!selector || selector.startsWith('@')) continue
            try {
              if (!el.matches(selector)) continue
            } catch {
              continue
            }
            const border = /border(?:-top)?\s*:\s*(\d*\.?\d+)px/.exec(body)
            if (border) declaredBorder = `${border[1]}px`
          }
        }
        return {
          borderTopWidth: style.borderTopWidth,
          declaredBorder,
          borderRadius: style.borderRadius,
        }
      })
      .catch(() => null)
    await firstField.locator('input, select').first().focus()
    evidence.configFocusRing = await firstField
      .locator('input, select')
      .first()
      .evaluate((el) => {
        const style = getComputedStyle(el)
        return { width: style.outlineWidth, style: style.outlineStyle }
      })
      .catch(() => null)
    await page.keyboard.press('Escape')
    await section
      .locator('[data-dsh-po-config-field]')
      .first()
      .locator('input, select')
      .first()
      .blur()

    evidence.numberFields = await collectNumberFields(section)

    const maxInput = section.locator('#dsh-po-config-maxInputChars')
    if ((await maxInput.count()) === 0) {
      evidence.logs = logs.slice(-20)
    } else {
      await maxInput.fill('200001')
      await section.locator('[data-dsh-po-config-save]').click()
      await page.waitForTimeout(400)
      evidence.invalidMessage = await section
        .locator('[role="alert"], [role="status"]')
        .allInnerTexts()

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
