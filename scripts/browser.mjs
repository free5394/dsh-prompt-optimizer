/**
 * 探针脚本共用的浏览器启动器与文案表。
 *
 * 浏览器路径按 `EDGE_PATH` → 各平台默认 Edge 位置 → Playwright 缓存里的 Chromium
 * 顺序解析；找不到可执行文件时以退出码 2 结束并打印候选路径，避免四个探针脚本各写
 * 一份路径常量。
 *
 * 宿主文案同理：调用方给出默认表，`--text=<值>` 覆盖「继续」，`--text=<键>=<值>`
 * 覆盖其余条目。
 */

import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DEFAULT_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/microsoft-edge',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]

/** 文件存在且不是目录；默认路径被目录占住时也视为不可用。 */
function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** 平台默认的 Playwright 浏览器缓存根。 */
function defaultPlaywrightCacheRoot(platform, env, home) {
  if (platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright')
  if (platform === 'win32') {
    return join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'ms-playwright')
  }
  return join(home, '.cache', 'ms-playwright')
}

/** 某个 Playwright 浏览器目录下，按平台可能的可执行文件相对路径。 */
function playwrightExecutablePaths(platform, headlessShell) {
  if (platform === 'win32') {
    return headlessShell
      ? ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-win/headless_shell.exe']
      : ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']
  }
  if (platform === 'darwin') {
    return headlessShell
      ? ['chrome-mac/headless_shell', 'chrome-mac-arm64/headless_shell']
      : [
          'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
          'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
        ]
  }
  return headlessShell
    ? ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']
    : ['chrome-linux64/chrome', 'chrome-linux/chrome']
}

function browserVersion(name) {
  return Number(name.slice(name.lastIndexOf('-') + 1))
}

/**
 * 扫描 Playwright 缓存里的 Chromium；`PLAYWRIGHT_BROWSERS_PATH=0` 时看包内缓存。
 *
 * 只返回真实存在的可执行文件，按版本号从新到旧；目录不存在或无权限时返回空数组，
 * 交给 `resolveBrowserPath` 汇总成完整的候选清单。
 */
export function playwrightBrowserPaths({
  env = process.env,
  platform = process.platform,
  home = homedir(),
} = {}) {
  const configured = env.PLAYWRIGHT_BROWSERS_PATH
  let roots
  if (configured === undefined || configured === '') {
    roots = [defaultPlaywrightCacheRoot(platform, env, home)]
  } else if (configured === '0') {
    roots = [join(process.cwd(), 'node_modules', 'playwright-core', '.local-browsers')]
  } else {
    roots = [resolve(configured)]
  }

  const found = []
  for (const root of roots) {
    let entries
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    const browserDirs = entries
      .filter((entry) => entry.isDirectory() && /^chromium(_headless_shell)?-\d+$/.test(entry.name))
      .sort((left, right) => browserVersion(right.name) - browserVersion(left.name))
    for (const dir of browserDirs) {
      const base = join(root, dir.name)
      const headlessShell = dir.name.startsWith('chromium_headless_shell-')
      for (const relative of playwrightExecutablePaths(platform, headlessShell)) {
        const candidate = join(base, relative)
        if (isFile(candidate)) found.push(candidate)
      }
    }
  }
  return found
}

/** 解析浏览器可执行文件；缺失时退出码 2。 */
export function resolveBrowserPath() {
  const candidates = [
    ...new Set(
      [process.env.EDGE_PATH, ...DEFAULT_PATHS, ...playwrightBrowserPaths()].filter(
        (candidate) => typeof candidate === 'string' && candidate.length > 0,
      ),
    ),
  ]
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate
  }
  console.error(
    `找不到浏览器可执行文件，候选：\n${candidates.map((one) => `  ${one}`).join('\n')}\n用 EDGE_PATH=<路径> 指向本机 Edge/Chromium，或把 Playwright Chromium 放进默认缓存目录。`,
  )
  process.exit(2)
}

/** 启动无头浏览器。 */
export function launchBrowser(options = {}) {
  return chromium.launch({ executablePath: resolveBrowserPath(), headless: true, ...options })
}

/** 读取 `--text=` 覆盖项；无键名时按「继续」处理。 */
export function readTextTable(base) {
  const table = { ...base }
  for (const arg of process.argv.slice(2)) {
    if (!arg.startsWith('--text=')) continue
    const rest = arg.slice('--text='.length)
    const eq = rest.indexOf('=')
    if (eq < 0) table.continue = rest
    else table[rest.slice(0, eq)] = rest.slice(eq + 1)
  }
  return table
}

/** 取第一个位置参数作为 baseUrl；缺失时退出码 2。 */
export function requireBaseUrl() {
  const baseUrl = process.argv[2]
  if (baseUrl === undefined) {
    console.error('缺少 baseUrl。用法：node scripts/<脚本>.mjs <baseUrl> [outDir] [--text=继续]')
    process.exit(2)
  }
  return baseUrl
}

/** 第二个位置参数作为探针输出目录（缺省用 defaultDir），相对 cwd 解析。 */
export function probeDir(defaultDir) {
  return resolve(process.argv[3] ?? defaultDir)
}

/**
 * 开一个探针页面：起浏览器、建页面/上下文、挂 console 与 pageerror 日志，返回 `{ browser, page, logs }`。
 *
 * `contextOptions` 给了就 `newContext`（需要剪贴板权限时），没给就 `browser.newPage`；
 * `pageOptions` 一律传给新建的页面。调用方自己写 evidence、收尾写文件与关浏览器。
 */
export async function openProbePage({ launchOptions = {}, contextOptions, pageOptions = {} }) {
  const browser = await launchBrowser(launchOptions)
  const logs = []
  let page
  if (contextOptions === undefined) {
    page = await browser.newPage(pageOptions)
  } else {
    const context = await browser.newContext(contextOptions)
    page = await context.newPage(pageOptions)
  }
  page.on('console', (message) => logs.push(`${message.type()}: ${message.text()}`))
  page.on('pageerror', (error) => logs.push(`pageerror: ${error.message}`))
  return { browser, page, logs }
}

/**
 * 关掉启动阶段的阻塞对话框（如全新 profile 的「预览版说明」）：优先点 continueText 按钮，
 * 找不到就点最后一个按钮；直到不再有对话框为止。返回关掉的对话框数量。
 *
 * 只在启动阶段、打开被测卡片/对话框之前调用——之后出现的对话框属于被测对象。
 */
export async function dismissBlockingDialogs(page, continueText = '继续', budgetMs = 30_000) {
  const deadline = Date.now() + budgetMs
  const firstDeadline = Date.now() + 5_000
  let dismissed = 0
  while (Date.now() < deadline) {
    const dialog = page.locator('[role="dialog"]').first()
    if ((await dialog.count()) === 0) {
      if (dismissed > 0 || Date.now() > firstDeadline) break
      await page.waitForTimeout(300)
      continue
    }
    const buttons = dialog.locator('button')
    const total = await buttons.count()
    if (total === 0) {
      await page.waitForTimeout(300)
      continue
    }
    let index = total - 1
    for (let i = 0; i < total; i += 1) {
      const label = ((await buttons.nth(i).innerText()) || '').trim()
      if (label === continueText) {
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
