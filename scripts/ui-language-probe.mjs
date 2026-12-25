/**
 * 真实宿主语言切换探针：模拟优化接口并打开卡片，验证 AC-27 与 08-acceptance §4 第 8 条。
 *
 * 流程：中文开卡（mock optimize 返回确定性 SSE）→ 用宿主账号菜单打开设置 → 切到英文：
 * 入口按钮 aria-label 即时变英文，已打开的卡片仍保持挂载时中文（文案、模板名与继续优化
 * 设置都不重渲染）→ 关设置不关卡片 → 关卡片后重新打开才全界面英文、模板名英文 → 切回中文复原。
 *
 * 卡片是 modal，backdrop 盖住整页，只能用 DOM 打开宿主账号菜单；开设置对话框后其 backdrop
 * 在卡片之上、可正常点击，用对话框自己的关闭按钮关设置，不用 Escape（Card 的全局 Escape
 * 会顺带关卡片）。
 *
 * 用法：node scripts/ui-language-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { openProbePage, probeDir, readTextTable, requireBaseUrl } from './browser.mjs'

const baseUrl = requireBaseUrl()
const outDir = probeDir('.scratch/ui-probe')

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  workspace: '选择工作区',
  pluginTitle: 'dsh-prompt-optimizer',
  accountMenu: '账号菜单',
  accountMenuEn: 'account menu',
  settings: '设置',
  settingsEn: 'Settings',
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

/** 全新 profile 首跑会弹「预览版说明」，它把应用根节点置为 inert，卡片入口一律点不动。 */
async function dismissBlockingDialogs(budgetMs = 30_000) {
  const deadline = Date.now() + budgetMs
  let dismissed = 0
  while (Date.now() < deadline) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) {
      if (dismissed > 0) break
      await page.waitForTimeout(500)
      continue
    }
    const buttons = dialog.locator('button')
    const total = await buttons.count()
    if (total === 0) {
      await page.waitForTimeout(500)
      continue
    }
    let index = total - 1
    for (let i = 0; i < total; i += 1) {
      const label = ((await buttons.nth(i).innerText()) || '').trim()
      if (label === TEXT.continue) {
        index = i
        break
      }
    }
    const before = await page.locator('[role="dialog"]').count()
    try {
      await buttons.nth(index).click({ timeout: 5_000 })
    } catch {
      await page.waitForTimeout(300)
      continue
    }
    await page.waitForTimeout(400)
    const after = await page.locator('[role="dialog"]').count()
    if (after < before) dismissed += 1
  }
  return dismissed
}

/** 卡片是 modal：用 DOM 点宿主账号菜单，再点菜单里的「设置」。 */
async function openSettingsViaDom() {
  await page.evaluate(
    ({ labels }) => {
      const re = new RegExp(labels.join('|'), 'i')
      const button = [...document.querySelectorAll('button')].find((one) =>
        re.test(one.getAttribute('aria-label') ?? ''),
      )
      button?.click()
    },
    { labels: [TEXT.accountMenu, TEXT.accountMenuEn] },
  )
  await page.waitForTimeout(400)
  await page.evaluate(
    ({ labels }) => {
      const re = new RegExp(`^(${labels.join('|')})$`)
      const item = [...document.querySelectorAll('[role="menuitem"]')].find((one) =>
        re.test((one.textContent ?? '').trim()),
      )
      item?.click()
    },
    { labels: [TEXT.settings, TEXT.settingsEn] },
  )
  await page.waitForTimeout(700)
}

/** 在设置对话框里把语言从 fromText 切到 toText。 */
async function pickLanguage(fromText, toText) {
  const dialog = page.locator('[role="dialog"]').last()
  const trigger = dialog
    .locator('button[aria-haspopup="menu"]')
    .filter({ hasText: fromText })
    .first()
  await trigger.click()
  await page.waitForTimeout(300)
  await page.getByRole('menuitem', { name: toText, exact: true }).first().click()
  await page.waitForTimeout(600)
}

/** 用设置对话框自己的关闭按钮关设置，不用 Escape（Card 的全局 Escape 会顺带关卡片）。 */
async function closeSettings() {
  const dialog = page.locator('[role="dialog"]').last()
  const button = dialog
    .locator('button')
    .filter({ hasText: new RegExp(`^(${TEXT.close}|${TEXT.closeEn})$`) })
    .first()
  await button.click()
  await page.waitForTimeout(400)
}

/** 读取当前卡片文本并判断是否中文/英文（按 locale 词典的 key 文案，不写死整句）。 */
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

const entry = page.locator('[data-dsh-po-entry]').first()
const card = page.locator('[data-dsh-po-card]')

try {
  await page.goto(baseUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await dismissBlockingDialogs()

  const chooseWorkspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.pluginTitle, exact: true })
    if (await item.count()) await item.first().click()
    await page.waitForTimeout(600)
  }

  // 起点保证中文（上一轮失败可能把 preference 留成 en）。
  if (!(await page.evaluate(() => document.documentElement.lang)).startsWith('zh')) {
    await openSettingsViaDom()
    await pickLanguage(TEXT.english, TEXT.chinese)
    await closeSettings()
    await page.waitForTimeout(300)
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
  evidence.cardBeforeZh = before.text.includes('优化工作区')

  await openSettingsViaDom()
  await pickLanguage(TEXT.chinese, TEXT.english)

  const after = await cardSnapshot()
  evidence.labelAfter = await entry.getAttribute('aria-label')
  evidence.langAfter = after.lang
  evidence.cardAfterStillZh =
    after.text.includes('优化工作区') && !after.text.includes('Optimize workspace')
  await page.screenshot({ path: resolve(outDir, 'language-en-open.png'), fullPage: true })

  await closeSettings()
  evidence.cardStillOpen = await card.count()

  await page.locator('[data-dsh-po-action="closeCard"]').click()
  await page.waitForTimeout(300)
  await entry.click()
  await card.waitFor({ timeout: 15_000 })
  await page.waitForTimeout(500)
  const reopened = await cardSnapshot()
  evidence.labelReopened = await entry.getAttribute('aria-label')
  evidence.cardReopenedEn =
    reopened.text.includes('Optimize workspace') && !reopened.text.includes('优化工作区')
  evidence.optionsEn = reopened.options
  await page.screenshot({ path: resolve(outDir, 'language-en-reopened.png'), fullPage: true })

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
  process.exitCode = 1
} finally {
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, 'language-evidence.json'), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
  await browser.close()
}
