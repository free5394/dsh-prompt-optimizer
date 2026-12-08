#!/usr/bin/env node
/**
 * 守住「一个提交只做一类事」的机械半边。
 *
 * `AGENTS.md` 要求行为修复、测试补强、文档/规格分开提交，但 `pre-commit` 只跑
 * `lint-staged`，没有任何一层看得见提交信息。2026-12-08 实测：一次 `docs(spec)`
 * 提交里夹带 `test/card-render.test.ts` 的一行断言改动，六层门禁全绿，只有评审
 * 对 diff 时才看出来。
 *
 * 只机械判两条**无歧义**的越界——其余类别不约束，因为 `feat`/`fix` 提交同时回写
 * `docs/spec/`（规格是活文档）与 `package.json` 是本仓库的常态，把它们判红只会
 * 逼人加 `--no-verify`：
 *
 * 1. `docs` 类提交不得含 `test/**`、`src/**`
 * 2. `test` 类提交不得含 `docs/**`、`src/**`
 *
 * 判不了的边界一律放行，放行原因打到 stdout（不做静默放行，否则读起来像没跑）：
 * `Merge`/`Revert`、`fixup!`/`squash!`、复合类主题（`docs(spec)+chore(gate):`）、无类别前缀。
 *
 * 回放历史不重判：`rebase`/`cherry-pick`/`revert`/`am` 只复用既有提交信息，
 * 历史里已有混类提交（同上那条 `docs(spec)`），对新规则重判会凭空拦住回放。
 * 只要暂存区里的提交处于这些进行中的操作，本脚本直接放行。
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function arg(name) {
  const index = process.argv.indexOf(name)
  return index > -1 ? process.argv[index + 1] : undefined
}

const messageArg = arg('--message')
// commit-msg 钩子把消息文件当首个位置参数传进来；取「首个不以 - 开头的参数」，
// 否则 `--staged-file X` 这种只用 flag 的调用会把 flag 名当文件名、静默按「读不到」放行。
const messageFile =
  messageArg === undefined ? process.argv.slice(2).find((each) => !each.startsWith('-')) : undefined
const stagedFile = arg('--staged-file')
const rootArg = arg('--root')
const root = rootArg === undefined ? repoRoot : resolve(process.cwd(), rootArg)

const CONSTRAINTS = {
  docs: {
    forbidden: [/^test\//, /^src\//],
    rule: '`docs` 类提交只回写文档与规格，测试补强另起 `test:` 提交，行为改动另起 `fix:`/`feat:`',
  },
  test: {
    forbidden: [/^docs\//, /^src\//],
    rule: '`test` 类提交只补强测试，规格回写另起 `docs:` 提交，行为改动另起 `fix:`/`feat:`',
  },
}

const SKIP_SUBJECTS = [/^Merge /, /^Revert /, /^fixup! /, /^squash! /]

const IN_PROGRESS_MARKERS = [
  'rebase-merge',
  'rebase-apply',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'MERGE_HEAD',
]

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** 提交信息的第一行；`commit-msg` 钩子传进来的文件还带注释行，得跳过。 */
function subject() {
  if (messageArg !== undefined) return messageArg.split('\n')[0].trim()
  if (messageFile === undefined) return git(['log', '-1', '--pretty=%s']).output.trim()
  let text
  try {
    text = readFileSync(resolve(process.cwd(), messageFile), 'utf8')
  } catch {
    // 与 stagedPaths() 读失败即 exit(1) 不对称，是有意的：暂存清单读不到说明门禁判据本身
    // 失真（该拦），提交信息读不到只说明「这条判不了」（放行，并打印原因）。
    return ''
  }
  const line = text
    .split(/\r?\n/)
    .map((each) => each.trim())
    .find((each) => each !== '' && !each.startsWith('#'))
  return line ?? ''
}

function stagedPaths() {
  if (stagedFile !== undefined) {
    try {
      return readFileSync(resolve(process.cwd(), stagedFile), 'utf8')
        .split(/\r?\n/)
        .map((each) => each.trim())
        .filter((each) => each !== '')
    } catch (error) {
      console.error(`[check-commit-scope] 读不出暂存清单：${error.message}`)
      process.exit(1)
    }
  }
  // 不给 --diff-filter：删除（D）也要判，否则「docs 提交里顺手删掉 src/ 一行」就漏过去了；
  // 加 --no-renames 让改名拆成 D+A，跨类别改名时两侧路径都出现在清单里。
  const list = git(['diff', '--cached', '--name-only', '--no-renames']).output
  return list
    .split(/\r?\n/)
    .map((each) => each.trim().split('\\').join('/'))
    .filter((each) => each !== '')
}

/** 进行中的回放操作：只复用既有信息，不重判。 */
function inProgress() {
  const detached = git(['symbolic-ref', '-q', 'HEAD']).status !== 0
  const stale = []
  for (const marker of IN_PROGRESS_MARKERS) {
    const where = git(['rev-parse', '--git-path', marker])
    if (where.status !== 0) continue
    const path = resolve(root, where.output.trim())
    if (!existsSync(path)) continue
    // `rebase-merge` 目录可能是中途被打断后留下的：那时 HEAD 已回到分支上，操作早就不在了。
    // 信这个残留会让门禁永久静默放行，所以按 HEAD 是否游离判定。`rebase-apply` 不能这么判：
    // `git am` 用它且 HEAD 一直挂在分支上，判游离会把 am 的回放凭空拦住。
    if (marker === 'rebase-merge' && !detached) {
      stale.push(marker)
      continue
    }
    return marker
  }
  return stale.length > 0 ? { stale } : null
}

function main() {
  // 夹具模式（显式给了暂存清单）不读环境里的 git 状态：自检必须与「此刻是否在回放」无关。
  if (stagedFile === undefined) {
    const inFlight = inProgress()
    if (typeof inFlight === 'string') {
      console.log(
        `[check-commit-scope] 检测到进行中的 ${inFlight}，按既有提交信息回放，跳过类别判据`,
      )
      return
    }
    if (inFlight !== null) {
      console.log(
        `[check-commit-scope] 忽略 ${inFlight.stale.join('、')} 残留（HEAD 在分支上，说明操作已结束）；` +
          '清理用 `git rebase --quit`',
      )
    }
  }

  const line = subject()
  if (line === '') {
    console.log('[check-commit-scope] 读不到提交信息，跳过')
    return
  }
  if (SKIP_SUBJECTS.some((pattern) => pattern.test(line))) {
    console.log(`[check-commit-scope] 放行非普通提交：${line}`)
    return
  }

  const header = line.split(':')[0] ?? ''
  const types = [...header.matchAll(/([a-z]+)(?:\([^)]*\))?!?/g)].map((match) => match[1])
  if (types.length > 1) {
    console.log(`[check-commit-scope] 放行复合类主题（${types.join(' + ')}）：${line}`)
    return
  }
  const type = types[0]
  const constraint = CONSTRAINTS[type]
  if (constraint === undefined) {
    console.log(`[check-commit-scope] 放行无类别约束的主题：${line}`)
    return
  }

  const paths = stagedPaths()
  if (paths.length === 0) {
    console.log('[check-commit-scope] 暂存区为空，跳过')
    return
  }

  const violations = paths.filter((path) => constraint.forbidden.some((rule) => rule.test(path)))
  if (violations.length > 0) {
    for (const path of violations) {
      console.error(`[check-commit-scope] ${type} 类提交不该含 ${path}`)
    }
    console.error(`[check-commit-scope] ${constraint.rule}；提交信息是「${line}」。`)
    console.error('[check-commit-scope] 真要一次做完，先拆提交；这条只判路径类别，不看改动大小。')
    process.exit(1)
  }

  console.log(`[check-commit-scope] ${type} 类提交的 ${paths.length} 个路径都在类别内`)
}

try {
  main()
} catch (error) {
  console.error(`[check-commit-scope] 未预期的失败：${error.stack ?? error.message}`)
  process.exit(1)
}
