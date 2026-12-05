/**
 * 探针共用的浏览器启动片段：用本机 Edge 无头启动，默认 1280×900 视口。
 * 仅用于 scripts/ui-*.mjs 的人工探针，不进入发布产物。
 */

import { chromium } from 'playwright-core'

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const VIEWPORT = { width: 1280, height: 900 }

/**
 * 启动浏览器并打开一页。调用方负责在收尾时 browser.close()。
 *
 * @param {{ launch?: object, viewport?: { width: number, height: number } }} [options]
 *   launch 覆盖 chromium.launch 的参数，viewport 覆盖默认视口。
 */
export async function openPage({ launch = {}, viewport = VIEWPORT } = {}) {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, ...launch })
  const page = await browser.newPage({ viewport })
  return { browser, page }
}
