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

/** 优化接口；保存模型与等级后驱动入口按钮，拦截请求体取证（AC-M3）。 */
const OPTIMIZE_ROUTE = '**/dsh-prompt-optimizer/optimize'

/** 驱动入口按钮时往输入框里打的草稿。 */
const OPTIMIZE_PROBE_PROMPT =
  '帮我写一封给客户的邮件，说明项目延期一周，语气诚恳并给出新的交付时间。'

/** 数字字段：一个数字输入框，用 `#dsh-po-config-*` 定位（探针白名单里的 id 形态）。 */
const NUMBER_FIELDS = ['maxInputChars']

const baseUrl = requireBaseUrl()
const outDir = probeDir('.scratch/ui-probe')

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  pluginsTab: '插件',
  pluginTitle: '提示词优化器',
  workspace: '选择工作区',
  workspaceItem: 'dsh-prompt-optimizer',
})

await mkdir(outDir, { recursive: true })
const { browser, page, logs } = await openProbePage({
  pageOptions: { viewport: { width: 1280, height: 900 } },
})
const evidence = {}

/** 关掉引导弹窗：优先点「继续」，没有就点最后一个按钮。 */
async function dismissDialogs() {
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
}

/**
 * 打开会话页、驱动入口按钮打开卡片并拦截 `/optimize` 请求体。
 * 请求由探针用一次性 JSON 结果拦下，不会真的调模型；取不到请求体时返回 null。
 *
 * `slot` 是可选的取值容器：需要连续采两次（保存配置后、恢复默认后）时由调用方
 * 复用同一个路由拦截，每次请求都写进 `slot.body`，避免第二次挂路由与首次的
 * 处理函数互相覆盖。
 */
async function captureOptimizeRequest(slot) {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await dismissDialogs()

  const chooseWorkspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.workspaceItem, exact: true })
    if (await item.count()) await item.first().click()
    await page.waitForTimeout(600)
  }

  const editor = page.locator('[data-composer-input][contenteditable="true"]')
  await editor.waitFor({ timeout: 20_000 })
  await editor.click()
  await page.keyboard.type(OPTIMIZE_PROBE_PROMPT)
  await page.waitForTimeout(400)

  let resolveBody
  const captured = new Promise((resolve) => {
    resolveBody = resolve
  })
  if (slot !== undefined && slot.route !== undefined) await page.unroute(OPTIMIZE_ROUTE, slot.route)
  const handler = async (route) => {
    let body = null
    try {
      body = route.request().postDataJSON()
    } catch {
      body = null
    }
    if (slot !== undefined) slot.body = body
    resolveBody(body)
    const mode = typeof body?.mode === 'string' ? body.mode : 'user'
    const templateId = typeof body?.templateId === 'string' ? body.templateId : ''
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        requestId: 'probe_optimize',
        templateId,
        mode,
        text: '探针拦截的优化结果',
        durationMs: 1,
        model: { provider: 'probe', model: 'mock' },
      }),
    })
  }
  if (slot !== undefined) slot.route = handler
  await page.route(OPTIMIZE_ROUTE, handler)

  const entry = page.locator('[data-dsh-po-entry]')
  await entry.first().waitFor({ timeout: 15_000 })
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 15_000 })
  const timeout = new Promise((resolve) => setTimeout(() => resolve(undefined), 20_000))
  const optimizeRequestBody = (await Promise.race([captured, timeout])) ?? null
  await page.waitForTimeout(300)
  await page.unroute(OPTIMIZE_ROUTE)
  return { optimizeRequestBody }
}

/** 关掉引导弹窗、进「插件」页并打开本插件详情，返回配置区 locator。 */
async function openConfig() {
  await dismissDialogs()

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

    // 模型与等级仍处于已保存状态：驱动入口按钮，拦截真实宿主 /optimize 请求体（AC-M3）。
    if (typeof evidence.savedEffortValue === 'string' && evidence.savedEffortValue !== '') {
      const capture = {}
      const first = await captureOptimizeRequest(capture)
      evidence.optimizeRequestBody = first.optimizeRequestBody

      // 回设置页切回「跟随主会话默认」并保存，把配置恢复默认再走降级路径。
      await page.goto(baseUrl, { waitUntil: 'networkidle' })
      const restored = await openConfig()
      if ((await restored.count()) > 0) {
        const restoredSection = restored.first()
        const restoredModel = restoredSection.locator('#dsh-po-config-modelOverride')
        if ((await restoredModel.count()) === 1) {
          await restoredModel.selectOption('')
          await page.waitForTimeout(80)
          await restoredSection.locator('[data-dsh-po-config-save]').click()
          await page.waitForTimeout(400)
          evidence.restoredModelValue = await restoredModel.inputValue().catch(() => null)
          evidence.restoredEffortValue = await restoredSection
            .locator('#dsh-po-config-reasoningEffort')
            .inputValue()
            .catch(() => null)
        }
      }

      // 恢复默认后必须真的回到「跟随主会话」：再驱动一次入口按钮采请求体，
      // 断言它不再带配置的等级与模型（AC-M4）。只回写空值不足以证明语义生效。
      const restoredRequest = await captureOptimizeRequest(capture)
      evidence.restoredOptimizeRequestBody = restoredRequest.optimizeRequestBody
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

  // 加载中：模型清单挂起不返回，设置页应同时渲染模型与等级两个禁用下拉
  // （06-ui §11「两个下拉禁用」；总审核报告 M-3 / P-2）。
  const pendingModels = []
  await page.route(MODELS_ROUTE, (route) => {
    pendingModels.push(route)
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  const loading = await openConfig()
  evidence.loadingSection = await loading.count()
  if (evidence.loadingSection > 0) {
    const section = loading.first()
    evidence.loadingModelTag = await section
      .locator('#dsh-po-config-modelOverride')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.loadingEffortTag = await section
      .locator('#dsh-po-config-reasoningEffort')
      .evaluate((node) => node.tagName)
      .catch(() => null)
    evidence.loadingModelDisabled = await section
      .locator('#dsh-po-config-modelOverride')
      .isDisabled()
      .catch(() => null)
    evidence.loadingEffortDisabled = await section
      .locator('#dsh-po-config-reasoningEffort')
      .isDisabled()
      .catch(() => null)
    evidence.loadingModelOptions = await section
      .locator('#dsh-po-config-modelOverride option')
      .allInnerTexts()
      .catch(() => [])
    await page.screenshot({ path: resolve(outDir, 'plugin-config-loading.png'), fullPage: true })
  }
  for (const route of pendingModels) await route.abort().catch(() => undefined)
  await page.unroute(MODELS_ROUTE)

  evidence.logs = logs.slice(-20)
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'config-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
