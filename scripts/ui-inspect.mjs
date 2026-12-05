/**
 * 打开宿主设置页并打印末尾正文，便于确认插件是否出现在设置里。
 *
 * 用法：node scripts/ui-inspect.mjs <baseUrl> [outDir]
 * 环境：EDGE_PATH 覆盖浏览器路径。
 */

import { mkdir } from 'node:fs/promises'

import { launchBrowser, requireBaseUrl } from './browser.mjs'

const baseUrl = requireBaseUrl().replace(/\/$/, '')
const outDir = process.argv[3] ?? '.scratch/ui-probe'
await mkdir(outDir, { recursive: true })

const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
for (const path of ['settings', 'settings/plugins', 'settings/general']) {
  await page.goto(`${baseUrl}/${path}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(2000)
  const text = await page.evaluate(() => document.body.innerText.slice(-1200))
  console.log(`--- ${path} ---\n${text}\n`)
}
await page.screenshot({ path: `${outDir}/settings.png`, fullPage: true })
await browser.close()
