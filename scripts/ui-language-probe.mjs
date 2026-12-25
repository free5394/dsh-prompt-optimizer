/**
 * 真实宿主语言切换探针：模拟优化接口并打开卡片，验证 AC-27 与 08-acceptance §4 第 8 条。
 *
 * 流程：中文开卡（mock optimize 返回确定性 SSE）→ 用宿主账号菜单打开设置 → 切到英文：
 * 入口按钮 aria-label 即时变英文，已打开的卡片仍保持挂载时中文（文案、模板名与继续优化
 * 设置都不重渲染）→ 关设置不关卡片 → 关卡片后重新打开才全界面英文、模板名英文 → 切回中文复原。
 *
 * 卡片是 modal，backdrop 盖住整页，只能用 DOM 打开宿主账号菜单；开设置对话框后其 backdrop
 * 在卡片之上、可正常点击，用对话框自己的关闭按钮关设置，不用 Escape（Card 的全局 Escape
 * 会顺带关卡片）。插件元素一律走 `data-dsh-po-*` 锚点；宿主账号菜单与设置菜单项不在插件
 * 锚点清单内，只能按宿主 aria-label / 菜单文案定位，文案走 TEXT 表（`--text` 可覆盖）。
 *
 * 用法：node scripts/ui-language-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  dismissBlockingDialogs,
  openProbePage,
  probeDir,
  readTextTable,
  requireBaseUrl,
} from './browser.mjs'

const baseUrl = requireBaseUrl()
const outDir = probeDir('.scratch/ui-probe')

/** 插件文案从 locale 词典取，探针不另抄一份整句。 */
const ZH = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
const EN = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
const ZH_REGION = ZH['result.optimizeRegion']
const EN_REGION = EN['result.optimizeRegion']

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  workspace: '选择工作区',
  pluginTitle: 'dsh-prompt-optimizer',
  accountMenu: '账号菜单',
  accountMenuEn: 'account menu',
  settings: '设置',
  settingsEn: 'Settings',
  general: '通用设置',
  generalEn: 'General',
  close: '关闭',
  closeEn: 'Close',
  chinese: '中文',
  english: 'English',
})

/** 优化请求：语言探针只关心卡片文案，用确定性 SSE 响应，不依赖真实模型。 */
const OPTIMIZE_ROUTE = '**/dsh-prompt-optimizer/optimize'
const RESULT_TEXT = '语言探针模拟结果'
const SSE_BODY = [
  'event: start',
  `data: ${JSON.stringify({ requestId: 'language_1', templateId: 'user-basic', mode: 'user', model: { provider: 'probe', model: 'mock' } })}`,
  '',
  'event: delta',
  `data: ${JSON.stringify({ requestId: 'language_1', text: RESULT_TEXT })}`,
  '',
  'event: done',
  `data: ${JSON.stringify({ requestId: 'language_1', text: RESULT_TEXT, durationMs: 1 })}`,
  '',
  '',
].join('\n')

await mkdir(outDir, { recursive: true })
const { browser, page, logs } = await openProbePage({
  pageOptions: { viewport: { width: 1280, height: 900 } },
})
const evidence = {}

/** 卡片是 modal：用 DOM 点宿主账号菜单，再点菜单里的「设置」；找不到就显性失败。 */
async function openSettingsViaDom() {
  const openedMenu = await page.evaluate(
    ({ labels }) => {
      const re = new RegExp(labels.join('|'), 'i')
      const button = [...document.querySelectorAll('button')].find((one) =>
        re.test(one.getAttribute('aria-label') ?? ''),
      )
      if (button === undefined) return false
      button.click()
      return true
    },
    { labels: [TEXT.accountMenu, TEXT.accountMenuEn] },
  )
  if (!openedMenu) {
    throw new Error(`未找到宿主账号菜单按钮（${TEXT.accountMenu} / ${TEXT.accountMenuEn}）`)
  }
  await page.waitForTimeout(400)
  const result = await page.evaluate(
    ({ labels }) => {
      // dsh 0.3.0-rc.5 的账号菜单「设置」项会附带 shortcut（如「设置 Ctrl+,」或「设置Ctrl+,」），
      // 仅按整串 ^(设置|Settings)$ 匹配会漏掉带快捷键的菜单项。
      const re = new RegExp(`^(${labels.join('|')})(\\s|Ctrl|Cmd|Alt|Shift|⌘|⌃|$)`, 'i')
      const items = [...document.querySelectorAll('[role="menuitem"]')]
      const item = items.find((one) => re.test((one.textContent ?? '').trim()))
      if (item === undefined) {
        return { ok: false, seen: items.map((one) => (one.textContent ?? '').trim()) }
      }
      item.click()
      return { ok: true, seen: [] }
    },
    { labels: [TEXT.settings, TEXT.settingsEn] },
  )
  if (!result.ok) {
    throw new Error(
      `未找到宿主设置菜单项（${TEXT.settings} / ${TEXT.settingsEn}），实际 menuitem：${JSON.stringify(result.seen)}`,
    )
  }
  await page.waitForTimeout(700)
  // dsh 0.3.0-rc.5 登录态打开设置弹窗后默认停在「账号与余额」，需切到「通用设置」才能看到语言下拉。
  const generalTab = page
    .locator('[role="dialog"] button, [role="dialog"] [role="tab"]')
    .filter({ hasText: new RegExp(`^(${TEXT.general}|${TEXT.generalEn})`, 'i') })
    .first()
  if ((await generalTab.count()) > 0) {
    await generalTab.click()
    await page.waitForTimeout(400)
  }
}

/** 找不到菜单或语言控件时截图并输出页面状态诊断，避免 30s 盲等。 */
async function dumpLanguageDebug(tag, reason) {
  const diag = await page
    .evaluate(() => ({
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      tabs: [...document.querySelectorAll('[role="dialog"] [role="tab"], [role="dialog"] button')]
        .map((el) => (el.textContent ?? '').trim())
        .filter((text) => text.length > 0)
        .slice(0, 12),
      menuButtons: [...document.querySelectorAll('button[aria-haspopup="menu"]')].map((b) => ({
        text: (b.textContent ?? '').trim(),
        aria: b.getAttribute('aria-label') ?? '',
        inDialog: Boolean(b.closest('[role="dialog"]')),
      })),
    }))
    .catch(() => ({ error: 'evaluate failed' }))
  await page
    .screenshot({ path: resolve(outDir, `language-${tag}-debug.png`), fullPage: true })
    .catch(() => undefined)
  throw new Error(`${reason}；诊断：${JSON.stringify(diag)}`)
}

/** 在设置对话框里把语言从 fromText 切到 toText（不依赖 .last() 顺序，避免命中已挂载的其他 dialog）。 */
async function pickLanguage(fromText, toText) {
  const trigger = page
    .locator('[role="dialog"] button[aria-haspopup="menu"]')
    .filter({ hasText: fromText })
    .first()
  const ready = await trigger
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (!ready) {
    await dumpLanguageDebug('pick', `未找到语言按钮(${fromText})`)
  }
  await trigger.click()
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: toText, exact: true }).first().click({ timeout: 8000 })
  await page.waitForTimeout(600)
}

/** 用设置对话框自己的关闭按钮关设置，不用 Escape（Card 的全局 Escape 会顺带关卡片）。 */
async function closeSettings() {
  const dialog = page
    .locator('[role="dialog"]')
    .filter({ has: page.locator('button[aria-haspopup="menu"]') })
    .first()
  const closeRe = new RegExp(`^(${TEXT.close}|${TEXT.closeEn})$`, 'i')
  const byAria = dialog
    .locator(`button[aria-label="${TEXT.close}"], button[aria-label="${TEXT.closeEn}"]`)
    .first()
  const button =
    (await byAria.count()) > 0
      ? byAria
      : dialog.locator('button').filter({ hasText: closeRe }).first()
  await button.click()
  await page.waitForTimeout(400)
}

/** 读取当前卡片文本、模板下拉选项与页面语言。 */
async function cardSnapshot() {
  return page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    return {
      text: card?.innerText ?? '',
      options: [
        ...document.querySelectorAll('[data-dsh-po-card] [data-dsh-po-template] option'),
      ].map((one) => one.textContent?.trim() ?? ''),
      lang: document.documentElement.lang,
    }
  })
}

/** 打开继续优化设置对话框、读它的整段文本，再关掉对话框。 */
async function readIterateModal() {
  await page.locator('[data-dsh-po-action="continueOptimize"]').click()
  const modal = page.locator('[data-dsh-po-modal]')
  await modal.waitFor({ timeout: 10_000 })
  const text = await modal.innerText()
  await page.locator('[data-dsh-po-action="closeIterate"]').click()
  await modal.waitFor({ state: 'detached', timeout: 10_000 })
  return text
}

/** 失败路径兜底：把 profile 的语言偏好切回中文，避免下一次起点落在英文。 */
async function restoreChinese() {
  if (evidence.langRestored !== undefined) return
  try {
    if ((await page.evaluate(() => document.documentElement.lang)).startsWith('zh')) return
    const settingsDialog = page
      .locator('[role="dialog"]')
      .filter({ has: page.locator('button[aria-haspopup="menu"]') })
    if ((await settingsDialog.count()) > 0) await closeSettings()
    await openSettingsViaDom()
    await pickLanguage(TEXT.english, TEXT.chinese)
    await closeSettings()
    await page.waitForTimeout(300)
    evidence.labelRestored = await entry.getAttribute('aria-label')
    evidence.langRestored = await page.evaluate(() => document.documentElement.lang)
  } catch (error) {
    console.error('[ui-language-probe] 复原中文失败', error)
  }
}

const entry = page.locator('[data-dsh-po-entry]').first()
const card = page.locator('[data-dsh-po-card]')

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await dismissBlockingDialogs(page, TEXT.continue)

  // 起点保证中文（上一轮失败可能把 preference 留成 en）；先恢复语言，再找工作区入口。
  if (!(await page.evaluate(() => document.documentElement.lang)).startsWith('zh')) {
    await openSettingsViaDom()
    await pickLanguage(TEXT.english, TEXT.chinese)
    await closeSettings()
    await page.waitForTimeout(300)
  }

  const chooseWorkspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.pluginTitle, exact: true })
    if (await item.count()) await item.first().click()
    await page.waitForTimeout(600)
  }
  evidence.startLang = await page.evaluate(() => document.documentElement.lang)

  await page.route(OPTIMIZE_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: SSE_BODY,
    }),
  )

  const editor = page.locator('[data-composer-input][contenteditable="true"]')
  await editor.waitFor({ timeout: 20_000 })
  await editor.click()
  await page.keyboard.type('帮我写一封给客户的邮件，说明项目延期一周。')
  await page.waitForTimeout(300)

  await entry.waitFor({ timeout: 15_000 })
  evidence.labelBefore = await entry.getAttribute('aria-label')
  await entry.click()
  await card.waitFor({ timeout: 15_000 })
  await page.waitForFunction(
    (text) => (document.querySelector('[data-dsh-po-card]')?.textContent ?? '').includes(text),
    RESULT_TEXT,
    { timeout: 20_000 },
  )
  const before = await cardSnapshot()
  evidence.langBefore = before.lang
  evidence.cardBeforeZh = before.text.includes(ZH_REGION) && !before.text.includes(EN_REGION)
  evidence.optionsBeforeZh = before.options

  await openSettingsViaDom()
  await pickLanguage(TEXT.chinese, TEXT.english)

  const after = await cardSnapshot()
  evidence.labelAfter = await entry.getAttribute('aria-label')
  evidence.langAfter = after.lang
  evidence.cardAfterStillZh = after.text.includes(ZH_REGION) && !after.text.includes(EN_REGION)
  evidence.optionsAfterZh = after.options
  await page.screenshot({ path: resolve(outDir, 'language-en-open.png'), fullPage: true })

  await closeSettings()
  evidence.cardStillOpen = (await card.first().isVisible()) ? 1 : 0

  const iterateAfter = await readIterateModal()
  evidence.iterateAfterStillZh =
    iterateAfter.includes(ZH['iterate.title']) &&
    iterateAfter.includes(ZH['iterate.submit']) &&
    !iterateAfter.includes(EN['iterate.title']) &&
    !iterateAfter.includes(EN['iterate.submit'])

  await page.locator('[data-dsh-po-action="closeCard"]').click()
  await page.waitForTimeout(300)
  await entry.click()
  await card.waitFor({ timeout: 15_000 })
  await page.waitForTimeout(500)
  const reopened = await cardSnapshot()
  evidence.labelReopened = await entry.getAttribute('aria-label')
  evidence.cardReopenedEn = reopened.text.includes(EN_REGION) && !reopened.text.includes(ZH_REGION)
  evidence.optionsEn = reopened.options
  await page.screenshot({ path: resolve(outDir, 'language-en-reopened.png'), fullPage: true })

  const iterateEn = await readIterateModal()
  evidence.iterateReopenedEn =
    iterateEn.includes(EN['iterate.title']) &&
    iterateEn.includes(EN['iterate.submit']) &&
    !iterateEn.includes(ZH['iterate.title']) &&
    !iterateEn.includes(ZH['iterate.submit'])

  // 复原中文，避免把测试 profile 的 preference 留在英文。
  await page.locator('[data-dsh-po-action="closeCard"]').click()
  await page.waitForTimeout(300)
  await openSettingsViaDom()
  await pickLanguage(TEXT.english, TEXT.chinese)
  await closeSettings()
  await page.waitForTimeout(300)
  evidence.labelRestored = await entry.getAttribute('aria-label')
  evidence.langRestored = await page.evaluate(() => document.documentElement.lang)
} catch (error) {
  console.error('[ui-language-probe] ERROR', error)
  console.error(logs.slice(-20).join('\n'))
  await restoreChinese()
  process.exitCode = 1
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'language-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
