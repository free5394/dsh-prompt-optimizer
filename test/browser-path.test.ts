import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { playwrightBrowserPaths } from '../scripts/browser.mjs'

test('playwrightBrowserPaths 从 PLAYWRIGHT_BROWSERS_PATH 找 Chromium 与 headless shell', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-browser-'))
  try {
    const chrome = join(root, 'chromium-1259', 'chrome-linux64', 'chrome')
    const shell = join(
      root,
      'chromium_headless_shell-1259',
      'chrome-headless-shell-linux64',
      'chrome-headless-shell',
    )
    mkdirSync(dirname(chrome), { recursive: true })
    writeFileSync(chrome, '')
    mkdirSync(dirname(shell), { recursive: true })
    writeFileSync(shell, '')

    const found = playwrightBrowserPaths({
      env: { PLAYWRIGHT_BROWSERS_PATH: root },
      platform: 'linux',
      home: root,
    })
    assert.deepEqual([...found].sort(), [chrome, shell].sort())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('playwrightBrowserPaths 未设置环境变量时读平台默认缓存', () => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-browser-home-'))
  try {
    const chrome = join(
      home,
      '.cache',
      'ms-playwright',
      'chromium-1260',
      'chrome-linux64',
      'chrome',
    )
    mkdirSync(dirname(chrome), { recursive: true })
    writeFileSync(chrome, '')

    const found = playwrightBrowserPaths({ env: {}, platform: 'linux', home })
    assert.deepEqual(found, [chrome])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
