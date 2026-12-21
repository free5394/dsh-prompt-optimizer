/**
 * `scripts/check-lib.mjs` 的 git 环境工具口径：夹具子进程必须剥掉 `GIT_*` 定位变量，
 * 否则钩子里的 `GIT_DIR` 会压过 cwd、把夹具提交写进真实仓库；而提交钩子里的
 * `GIT_INDEX_FILE` 必须保留，否则 `git commit -- <paths>` 的暂存清单会被判错。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { gitEnv, gitRepoEnv } from '../scripts/check-lib.mjs'

function withGitEnv(vars: Record<string, string>, run: () => void): void {
  const saved: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(vars)) {
    saved[key] = process.env[key]
    process.env[key] = value
  }
  try {
    run()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('gitEnv 剥掉全部 GIT_* 定位变量，保留额外传入的变量', () => {
  withGitEnv({ GIT_DIR: '/tmp/elsewhere/.git', GIT_WORK_TREE: '/tmp/elsewhere' }, () => {
    const env = gitEnv({ FORCE_COLOR: '0' })
    assert.equal(env.GIT_DIR, undefined)
    assert.equal(env.GIT_WORK_TREE, undefined)
    assert.equal(env.FORCE_COLOR, '0')
  })
})

test('gitRepoEnv 保留 GIT_INDEX_FILE，其余 GIT_* 仍被剥掉', () => {
  withGitEnv(
    {
      GIT_DIR: '/tmp/elsewhere/.git',
      GIT_INDEX_FILE: '/tmp/elsewhere/.git/index.lock',
    },
    () => {
      const env = gitRepoEnv()
      assert.equal(env.GIT_DIR, undefined)
      assert.equal(env.GIT_INDEX_FILE, '/tmp/elsewhere/.git/index.lock')
    },
  )
})

test('没有 GIT_INDEX_FILE 时 gitRepoEnv 不凭空补一个', () => {
  withGitEnv({ GIT_INDEX_FILE: '' }, () => {
    delete process.env.GIT_INDEX_FILE
    assert.equal(gitRepoEnv().GIT_INDEX_FILE, undefined)
  })
})
