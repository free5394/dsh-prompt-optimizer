/**
 * `scripts/check-lib.mjs` 的 git 环境工具口径：夹具子进程必须剥掉 `GIT_*` 定位变量，
 * 否则钩子里的 `GIT_DIR` 会压过 cwd、把夹具提交写进真实仓库；而提交钩子里的
 * `GIT_INDEX_FILE` 必须保留，否则 `git commit -- <paths>` 的暂存清单会被判错。
 *
 * `gitOrThrow` 是夹具 git 调用的统一判错包装：失败必须抛错（不能像 2026-12-21 事故
 * 那样静默通过），成功返回 trim 过的 stdout。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { gitEnv, gitOrThrow, gitRepoEnv } from '../scripts/check-lib.mjs'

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

test('gitOrThrow 在 git 非 0 退出时抛错，错误里带标签、命令与 stderr', () => {
  const calls: string[][] = []
  const run = (_cwd: string, args: string[]) => {
    calls.push(args)
    return { status: 1, stdout: '', stderr: 'fatal: boom' }
  }
  assert.throws(
    () => gitOrThrow('/tmp/nowhere', ['init', '-q'], '夹具仓库', run),
    /夹具仓库 git init -q 失败：fatal: boom/,
  )
  assert.deepEqual(calls, [['init', '-q']])
})

test('gitOrThrow 成功时返回 trim 过的 stdout', () => {
  const run = () => ({ status: 0, stdout: '  abc123\n', stderr: '' })
  assert.equal(gitOrThrow('/tmp/nowhere', ['rev-parse', 'HEAD'], '夹具仓库', run), 'abc123')
})

test('gitOrThrow 默认走 gitAt：非仓库目录直接抛错', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-po-git-or-throw-'))
  try {
    assert.throws(
      () => gitOrThrow(dir, ['rev-parse', '--show-toplevel'], '夹具仓库'),
      /夹具仓库 git rev-parse --show-toplevel 失败/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('gitOrThrow 在空仓库里 rev-parse --verify HEAD 抛错（没有提交就没有 HEAD）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-po-git-or-throw-empty-'))
  try {
    gitOrThrow(dir, ['init', '-q'], '诱饵仓库')
    assert.throws(
      () => gitOrThrow(dir, ['rev-parse', '--verify', 'HEAD'], '诱饵仓库'),
      /诱饵仓库 git rev-parse --verify HEAD 失败/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
