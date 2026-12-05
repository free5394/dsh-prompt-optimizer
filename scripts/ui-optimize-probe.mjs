/**
 * 真实宿主手工验收：打开卡片 → 开始优化 → 校验 SSE 结果 → 关闭中止。
 *
 * 用法：node scripts/ui-optimize-probe.mjs <baseUrl> [outDir] [--text=<键>=<值>]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser, readTextTable, requireBaseUrl } from './browser.mjs'

const baseUrl = requireBaseUrl()
const outDir = resolve(process.argv[3] ?? '.scratch/ui-optimize')

/** 宿主界面文案；宿主改文案时用 `--text=<键>=<值>` 覆盖。 */
const TEXT = readTextTable({
  continue: '继续',
  workspace: '选择工作区',
  pluginTitle: 'dsh-prompt-optimizer',
  start: '开始优化',
  close: '关闭',
  done: '已完成',
  copy: '复制',
  copied: '已复制',
  replace: '替换',
  replaced: '已替换',
})

await mkdir(outDir, { recursive: true })

/**
 * 归一化空白后再比对。
 *
 * 两处平台差异与产品行为无关：剪贴板在 Windows 上回读为 `\r\n`；输入框
 * 是 Lexical 富文本，`innerText` 会给每个段落之间补空行（连续换行可能有
 * 三四个）。`collapseWhitespace` 把任意空白串压成单个空格，只用来回答
 * 「写回去的是不是同一段文字」，不承担逐字节相等的断言。
 */
function normalizeText(text) {
  return text
    .replaceAll('\r\n', '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

function collapseWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim()
}

const browser = await launchBrowser()
// 复制按钮走 navigator.clipboard，需要显式授予读写权限才能回读校验。
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  permissions: ['clipboard-read', 'clipboard-write'],
})
const page = await context.newPage()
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
    await page.evaluate((continueText) => {
      const dialog = document.querySelector('[role="dialog"]')
      if (dialog === null) return
      const buttons = [...dialog.querySelectorAll('button')]
      const target = buttons.find((b) => b.textContent?.trim() === continueText) ?? buttons.at(-1)
      target?.click()
    }, TEXT.continue)
    await page.waitForTimeout(700)
  }

  const chooseWorkspace = page.getByRole('button', { name: TEXT.workspace, exact: true })
  if (await chooseWorkspace.count()) {
    await chooseWorkspace.first().click()
    const item = page.getByRole('menuitem', { name: TEXT.pluginTitle, exact: true })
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

  const start = page.getByRole('button', { name: TEXT.start, exact: true })
  evidence.startEnabled = await start.isEnabled()
  await start.click()

  await page.waitForFunction(
    (doneText) => {
      const card = document.querySelector('[data-dsh-po-card]')
      return card !== null && card.textContent?.includes(doneText)
    },
    TEXT.done,
    { timeout: 90_000 },
  )
  evidence.doneText = await page.locator('.dsh-po-preview--result').innerText()
  evidence.doneStatus = await page.locator('.dsh-po-status').last().innerText()
  evidence.actions = await page.locator('.dsh-po-actions button').allTextContents()
  evidence.optimizeResponse =
    responses.filter((item) => item.url.includes('/optimize')).at(-1) ?? null
  // 上下对照结构：原始在上、结果在下，中间一条分隔线。
  evidence.compare = await page.evaluate(() => {
    const card = document.querySelector('[data-dsh-po-card]')
    if (card === null) return null
    const original = card.querySelector('pre.dsh-po-preview--original')
    const result = card.querySelector('pre.dsh-po-preview--result')
    return {
      originalText: original?.textContent?.slice(0, 80) ?? null,
      resultText: result?.textContent?.slice(0, 80) ?? null,
      hasDivider: card.querySelector('.dsh-po-compare__divider') !== null,
      originalBeforeResult:
        original !== null && result !== null
          ? Boolean(original.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING)
          : null,
      footerButtons: [...card.querySelectorAll('.dsh-po-card__footer button')].map((button) =>
        button.textContent?.trim(),
      ),
    }
  })
  await page.screenshot({ path: resolve(outDir, 'card-done.png'), fullPage: true })

  // 复制：写入剪贴板并回显「已复制」，内容等于当前选中版本全文。
  await page.getByRole('button', { name: TEXT.copy, exact: true }).click()
  await page.waitForTimeout(300)
  evidence.copiedLabel = await page
    .getByRole('button', { name: TEXT.copied, exact: true })
    .allTextContents()
  evidence.clipboard = await page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText()
    } catch (error) {
      return `error: ${String(error)}`
    }
  })
  evidence.clipboardMatchesResult =
    normalizeText(evidence.clipboard) === normalizeText(evidence.doneText)

  // 替换：把当前选中版本整段写回输入框，卡片仍停在 DONE 并回显「已替换」。
  await page.getByRole('button', { name: TEXT.replace, exact: true }).click()
  await page.waitForTimeout(600)
  // 三条断言强度不同，保留是为了区分失败原因：MatchesResult 按探针自身的换行
  // 归一化算严格相等；TextEqualsResult 连行内空白一起压平，回答「内容是否一致
  // 但排版不同」；ContainsResult 只要求写回文本包含结果全文，回答「是否整段写
  // 回而非截断」。
  evidence.composerAfterReplace = (await editor.innerText()).trim()
  evidence.composerMatchesResult =
    normalizeText(evidence.composerAfterReplace) === normalizeText(evidence.doneText)
  evidence.composerTextEqualsResult =
    collapseWhitespace(evidence.composerAfterReplace) === collapseWhitespace(evidence.doneText)
  evidence.composerContainsResult = normalizeText(evidence.composerAfterReplace).includes(
    normalizeText(evidence.doneText),
  )
  evidence.footerButtonsAfterReplace = await page
    .locator('.dsh-po-card__footer button')
    .allTextContents()
  evidence.replacedLabel = await page
    .getByRole('button', { name: TEXT.replaced, exact: true })
    .allTextContents()
  await page.screenshot({ path: resolve(outDir, 'card-after-replace.png'), fullPage: true })

  // 关闭即中止：重新打开并开始，随即关闭，确认卡片消失且无错误弹层。
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
  await page.waitForTimeout(400)
  evidence.cardAfterClose = await page.locator('[data-dsh-po-card]').count()
  await entry.first().click()
  await page.waitForSelector('[data-dsh-po-card]', { timeout: 10_000 })
  await page.getByRole('button', { name: TEXT.start, exact: true }).click()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: TEXT.close, exact: true }).last().click()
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
  const emptyStart = page.getByRole('button', { name: TEXT.start, exact: true })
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
