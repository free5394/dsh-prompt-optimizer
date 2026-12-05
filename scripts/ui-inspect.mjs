import { mkdir } from 'node:fs/promises'
import { openPage } from './lib/browser.mjs'

const baseUrl = process.argv[2]
const outDir = process.argv[3] ?? '.scratch/ui-probe'
await mkdir(outDir, { recursive: true })
const { browser, page } = await openPage()
for (const path of ['settings', 'settings/plugins', 'settings/general']) {
  await page.goto(`${baseUrl.replace(/\/$/, '')}/${path}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(2500)
  const text = await page.evaluate(() => document.body.innerText.slice(-1200))
  console.log(`--- ${path} ---\n${text}\n`)
}
await page.screenshot({ path: `${outDir}/settings.png`, fullPage: true })
await browser.close()
