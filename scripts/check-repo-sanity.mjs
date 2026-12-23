#!/usr/bin/env node
/**
 * 仓库健康 fail-fast 检查：在跑质量门前先确认仓库本身没被改坏。
 *
 * 2026-12-21 夹具泄漏把主仓库 `.git/config` 写成 `core.bare = true`、`user.name = probe`，
 * 之后所有需要工作树的命令都报「该操作必须在一个工作区中运行」——门禁还没开始跑就
 * 已经不可用了。这条检查不修任何东西，只在第一秒拒绝继续，把爆炸半径限制在
 * 「已经坏了」而不是「在坏掉的仓库上再写一轮提交」。
 *
 * 不放进 lint 链（它查的是仓库环境而不是代码），挂在 `.husky/pre-push` 最前与 CI 的
 * `verify` 之前。
 */

import { realpathSync } from 'node:fs'

import { failProblems, gitAt, repoRootFromHere, rootFromArgv, runMain } from './check-lib.mjs'

const root = rootFromArgv(repoRootFromHere())

function main() {
  const problems = []
  const run = (args) => gitAt(root, args)

  const inside = run(['rev-parse', '--is-inside-work-tree'])
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
    problems.push(`当前目录不是 git 工作区：${inside.stderr.trim() || 'git rev-parse 失败'}`)
  }

  const top = run(['rev-parse', '--show-toplevel'])
  if (top.status !== 0) {
    problems.push(`算不出仓库根：${top.stderr.trim() || 'git rev-parse 失败'}`)
  } else {
    const actual = realpathSync(top.stdout.trim())
    const expected = realpathSync(root)
    if (actual !== expected) {
      problems.push(`仓库根落到了 ${actual}，不是 ${expected}`)
    }
  }

  const bare = run(['config', '--local', '--get', 'core.bare'])
  if (bare.status === 0 && bare.stdout.trim() === 'true') {
    problems.push('core.bare 为 true：主仓库被当成裸仓库，工作树命令全部不可用')
  }

  const userName = run(['config', '--local', '--get', 'user.name'])
  if (userName.status === 0 && userName.stdout.trim() === 'probe') {
    problems.push('本地 user.name 为 probe：夹具泄漏的残留身份')
  }

  failProblems(
    problems,
    '[check-repo-sanity] 仓库状态异常，先修复仓库再跑后续门禁（见 docs/development/reviews/ 2026-12-21 事故记录）。',
  )
  console.log(`[check-repo-sanity] 仓库健康：${root}`)
}

runMain(main, 'check-repo-sanity')
