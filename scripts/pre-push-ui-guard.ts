#!/usr/bin/env -S node --import tsx
/**
 * pre-push 真实宿主验收闸门：本次推送改过前端、服务端路由/宿主契约或验收脚本本身时，
 * 必须跑通真实宿主验收（`verify:ui`，含界面探针与接口冒烟）。
 *
 * 为什么把探针脚本与测试侧的探针断言也算进来：宿主集成证据只由探针产生（单测与 JSDOM
 * 不覆盖），改了它们却不跑，等于让证据自己过期。
 *
 * 为什么服务端也要算进来：`ui-optimize-probe` 与 `ui-config-probe` 会把
 * `/dsh-prompt-optimizer/templates` 拦截成桩响应，只改 `src/index.ts` 或 `src/server/**`
 * 时界面探针照样全绿；0.3.0-rc.4 移除 `connection.requestRejection` 就是这样漏掉的。
 * 现在 `verify:ui` 里的 `host-smoke` 会直连真实路由，所以改服务端路由/鉴权必须一起跑。
 *
 * 为什么不放进 `verify`：`scripts/ui-*.mjs` 需要一台真宿主 + 本机浏览器，CI 上不可得；
 * 但「不可得」不等于「可以不验」——闸门放在有宿主的推送端，缺地址就显式失败，只有
 * `DSH_UI_SKIP=1` 才允许带一条明确的未验证声明跳过。
 *
 * 判定范围是 `merge-base HEAD origin/main` 到 HEAD 的 diff；没有 origin/main 时退化到
 * `main`，两者都没有则跳过并说明。
 */

import { spawnSync } from 'node:child_process'

import { gitQuiet } from './check-lib.mjs'

function baseRef(): string | null {
  const mergeBase = gitQuiet(['merge-base', 'HEAD', 'origin/main'])
  if (mergeBase !== null) return mergeBase.trim()
  const local = gitQuiet(['rev-parse', '--verify', 'main'])
  return local === null ? null : local.trim()
}

const base = baseRef()
if (base === null) {
  console.log('[pre-push:ui] 找不到 origin/main 或 main 作为基点，跳过前端验收（首次推送？）')
  process.exit(0)
}

const diff = gitQuiet(['diff', '--name-only', `${base}...HEAD`])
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
  'test/host-smoke-assert.test.ts',
])

/**
 * 会改变真实宿主 HTTP 路由、鉴权或探针契约的文件。
 *
 * `src/shared/api.ts` 定义路由路径，`src/shared/probes.ts` 定义探针编号——两处变了，
 * `host-smoke` 的断言对象就跟着变，同样必须过真实宿主验收。
 */
function isServerContractFile(path: string): boolean {
  return (
    path === 'src/index.ts' ||
    path.startsWith('src/server/') ||
    path === 'src/shared/api.ts' ||
    path === 'src/shared/probes.ts'
  )
}

const hostFiles = diff
  .split('\n')
  .map((one) => one.trim())
  .filter(
    (one) =>
      one.length > 0 &&
      (one.startsWith('src/client/') ||
        isServerContractFile(one) ||
        one.startsWith('scripts/ui-') ||
        one.startsWith('scripts/host-smoke') ||
        one === 'scripts/verify-ui.ts' ||
        one === 'scripts/verify-ui-host.mjs' ||
        PROBE_ASSERT_TESTS.has(one)),
  )

if (hostFiles.length === 0) {
  process.exit(0)
}

console.log(`[pre-push:ui] 本次推送改动 ${hostFiles.length} 个前端、服务端契约或验收脚本文件：`)
for (const file of hostFiles) console.log(`  ${file}`)

if (process.env.DSH_UI_SKIP === '1') {
  console.warn(
    '[pre-push:ui] DSH_UI_SKIP=1：真实宿主验收本次未验证。请在 PR 描述里写明「ui-probe 未跑」及原因。',
  )
  process.exit(0)
}

if (process.env.DSH_UI_URL === undefined || process.env.DSH_UI_URL.length === 0) {
  console.error(
    [
      '[pre-push:ui] 改过前端、服务端契约或验收脚本但没有宿主地址，拒绝推送。',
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
