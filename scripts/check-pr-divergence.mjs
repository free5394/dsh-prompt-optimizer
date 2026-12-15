#!/usr/bin/env node
/**
 * 推送前报一下分支相对主线的分叉量。
 *
 * 起因：PR #89 开出来是 57 个提交、52 个文件，而那一轮任务只占最上面 11 个提交。
 * 从 commit 到 push 到 `gh pr create`，没有任何一环把「这个数字」说出来：分支上叠着
 * 好几轮没合并的活，reviewer 打开 PR 才看见一片不相关的 diff。
 *
 * 只告警不阻断——长分支常常是本意，拦下来只会教人加 `--no-verify`。阈值就在下面
 * 两个常量里，觉得吵就改这里。
 */

import { spawnSync } from 'node:child_process'

/** 超过这个提交数就提醒。 */
const COMMIT_WARN = 10

/** 超过这个改动文件数就提醒。 */
const FILE_WARN = 20

/** 跑一条 git 命令，失败返回 null（调用方自己决定是跳过还是记 0）。 */
function git(...args) {
  const result = spawnSync('git', args, { encoding: 'utf8' })
  if (result.status !== 0) return null
  return result.stdout.trim()
}

/** 优先比 origin/main；没有远端时就退到本地 main。 */
function resolveBase() {
  for (const candidate of ['origin/main', 'main']) {
    const commit = git('rev-parse', '--verify', '--quiet', `${candidate}^{commit}`)
    if (commit !== null && commit !== '') return candidate
  }
  return null
}

function main() {
  const base = resolveBase()
  if (base === null) {
    console.log('[check-pr-divergence] 找不到 origin/main 与 main，跳过分叉量统计')
    return
  }
  const ahead = Number(git('rev-list', '--count', `${base}..HEAD`) ?? '0')
  const behind = Number(git('rev-list', '--count', `HEAD..${base}`) ?? '0')
  const changed = git('diff', '--name-only', `${base}...HEAD`)
  const files = changed === null || changed === '' ? 0 : changed.split('\n').length
  const behindNote = behind > 0 ? `，落后 ${behind} 个提交` : ''
  console.log(
    `[check-pr-divergence] 分支相对 ${base}：领先 ${ahead} 个提交、改动 ${files} 个文件${behindNote}`,
  )
  if (ahead > COMMIT_WARN || files > FILE_WARN) {
    console.error(
      `[check-pr-divergence] 提醒：这条分支已经比 ${base} 多出 ${ahead} 个提交、${files} 个文件，` +
        'PR 会把它们一起带进合并。是几轮活叠在一起，就在这里说清楚；不是本意，先收口再推。',
    )
  }
}

main()
