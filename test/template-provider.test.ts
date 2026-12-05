/**
 * `template-provider` 单测：`~` 展开与配置目录切换后的实例重建。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import { createTemplateProvider, expandHome } from '../src/server/template-provider.ts'

const dirs: string[] = []

/** 建一个独立临时目录。 */
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-po-provider-'))
  dirs.push(dir)
  return dir
}

after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('expandHome', () => {
  it('单独的 ~ 展开为家目录', () => {
    assert.equal(expandHome('~'), homedir())
  })

  it('~/ 与 ~\\ 都展开到家目录下的相对路径', () => {
    assert.equal(expandHome('~/templates'), join(homedir(), 'templates'))
    assert.equal(expandHome('~\\templates'), join(homedir(), 'templates'))
  })

  it('其余写法原样返回', () => {
    assert.equal(expandHome('/opt/templates'), '/opt/templates')
    assert.equal(expandHome('C:\\templates'), 'C:\\templates')
    assert.equal(expandHome('~other'), '~other')
  })
})

describe('createTemplateProvider', () => {
  it('目录不变时复用同一个实例', () => {
    const dir = tempDir()
    const provider = createTemplateProvider(() => dir)
    assert.equal(provider(), provider())
  })

  it('目录变化后重建实例并指向新目录', () => {
    const first = tempDir()
    const second = tempDir()
    let current = first
    const provider = createTemplateProvider(() => current)

    const before = provider()
    current = second
    const after = provider()

    assert.notEqual(after, before)
    assert.equal(provider(), after)
  })

  it('目录不存在时仍返回可用实例并报告目录缺失', () => {
    const dir = tempDir()
    rmSync(dir, { recursive: true, force: true })
    const library = createTemplateProvider(() => dir)()
    assert.equal(library.directoryExists(), false)
    assert.deepEqual(library.errors(), [])
  })
})
