#!/usr/bin/env -S node --import tsx
/**
 * pre-push 前端验收闸门：本次推送改过 `src/client/**` 或探针本身时，必须跑通真实宿主界面验收。
 *
 * 为什么把探针脚本与测试侧的探针断言也算进来：宿主集成证据只由探针产生（单测与 JSDOM
 * 不覆盖），改了它们却不跑，等于让证据自己过期。
 *
 * 为什么不放进 `verify`：`scripts/ui-*.mjs` 需要一台真宿主 + 本机浏览器，CI 上不可得；
 * 但「不可得」不等于「可以不验」——闸门放在有宿主的推送端，缺地址就显式失败，只有
 * `DSH_UI_SKIP=1` 才允许带一条明确的未验证声明跳过。
 *
 * 判定范围是 `merge-base HEAD origin/main` 到 HEAD 的 diff；没有 origin/main 时退化到
 * `main`，两者都没有则跳过并说明。
 */

import { execFileSync, spawnSync } from 'node:child_process'

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

function baseRef(): string | null {
  const mergeBase = git(['merge-base', 'HEAD', 'origin/main'])
  if (mergeBase !== null) return mergeBase.trim()
  const local = git(['rev-parse', '--verify', 'main'])
  return local === null ? null : local.trim()
}

const base = baseRef()
if (base === null) {
  console.log('[pre-push:ui] 找不到 origin/main 或 main 作为基点，跳过前端验收（首次推送？）')
  process.exit(0)
}

const diff = git(['diff', '--name-only', `${base}...HEAD`])
if (diff === null) {
  console.log('[pre-push:ui] git diff 失败，跳过前端验收')
  process.exit(0)
}

/**
 * 探针判定单测必须一起算进来：它们改了口径却不跑真实宿主，等于让证据自己过期。
 * 用显式清单而不是 `test/ui-` 前缀——前缀会把将来任何名字凑巧带 ui- 的单测都拉进
 * 「必须跑宿主」的范围，那是放宽判定，不是收紧。
 */
const PROBE_ASSERT_TESTS = new Set([
  'test/ui-probe-assert.test.ts',
  'test/ui-config-assert.test.ts',
])

const uiFiles = diff
  .split('\n')
  .map((one) => one.trim())
  .filter(
    (one) =>
      one.length > 0 &&
      (one.startsWith('src/client/') ||
        one.startsWith('scripts/ui-') ||
        PROBE_ASSERT_TESTS.has(one)),
  )

if (uiFiles.length === 0) {
  process.exit(0)
}

console.log(`[pre-push:ui] 本次推送改动 ${uiFiles.length} 个前端或探针文件：`)
for (const file of uiFiles) console.log(`  ${file}`)

if (process.env.DSH_UI_SKIP === '1') {
  console.warn(
    '[pre-push:ui] DSH_UI_SKIP=1：前端界面行为本次未验证。请在 PR 描述里写明「ui-probe 未跑」及原因。',
  )
  process.exit(0)
}

if (process.env.DSH_UI_URL === undefined || process.env.DSH_UI_URL.length === 0) {
  console.error(
    [
      '[pre-push:ui] 改过前端或探针但没有宿主地址，拒绝推送。',
      '一条命令（准备 profile → 起宿主 → 取 token → verify:ui → 停并 remove）：',
      '  node scripts/verify-ui-host.mjs --profile po-<worktree 后缀> --port 3099',
      '或手工起宿主后带上 ?token= 重推：',
      '  pnpm run build',
      '  dsh plugin --profile po-<worktree 后缀> add .',
      '  dsh --profile po-<worktree 后缀> --port 3099 --no-open',
      '  后台起宿主时横幅会被吞：stdout 重定向到 .scratch/host3099.log，再 grep token= 取值（只出现一次）',
      '  DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>" git push',
      '确无宿主可用时显式跳过（会留下未验证记录）：DSH_UI_SKIP=1 git push',
    ].join('\n'),
  )
  process.exit(1)
}

console.log('[pre-push:ui] 开始真实宿主界面验收…')
const run = spawnSync('pnpm', ['run', 'verify:ui'], { stdio: 'inherit', shell: true })
process.exit(run.status ?? 1)
