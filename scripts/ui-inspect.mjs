import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const baseUrl = process.argv[2]
const outDir = process.argv[3] ?? '.scratch/ui-probe'
await mkdir(outDir, { recursive: true })
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
for (const path of ['settings', 'settings/plugins', 'settings/general']) {
  await page.goto(`${baseUrl.replace(/\/$/, '')}/${path}`, { waitUntil: 'networkidle' })
  await page.waitForTimeout(2500)
  const text = await page.evaluate(() => document.body.innerText.slice(-1200))
  console.log(`--- ${path} ---\n${text}\n`)
}
await page.screenshot({ path: `${outDir}/settings.png`, fullPage: true })
await browser.close()
