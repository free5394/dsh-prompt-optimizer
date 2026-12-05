/**
 * 探针脚本共用的浏览器启动器与文案表。
 *
 * Edge 路径按 `EDGE_PATH` → 各平台默认位置的顺序解析；找不到可执行文件时以退出码 2
 * 结束并打印候选路径，避免四个探针脚本各写一份路径常量。
 *
 * 宿主文案同理：调用方给出默认表，`--text=<值>` 覆盖「继续」，`--text=<键>=<值>`
 * 覆盖其余条目。
 */

import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

const DEFAULT_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/microsoft-edge',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]

/** 解析浏览器可执行文件；缺失时退出码 2。 */
export function resolveBrowserPath() {
  const candidates = [process.env.EDGE_PATH, ...DEFAULT_PATHS].filter(
    (candidate) => typeof candidate === 'string' && candidate.length > 0,
  )
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  console.error(
    `找不到浏览器可执行文件，候选：\n${candidates.map((one) => `  ${one}`).join('\n')}\n用 EDGE_PATH=<路径> 指向本机 Edge/Chromium。`,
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
