/**
 * `check-*.mjs` 共用的小工具：读文件、取规格小节、解析 `--root`/`--file`/任意 `--name`、跑 `main`。
 *
 * 这些实现原本在十几个检查器里逐字各写一份（`readOrNull` ×3、`section` ×3、`--root` 块 ×13、
 * 尾块 `try { main() } catch` ×14 …）。抽到这里只为去掉重复，语义一律照抄原样：
 * 缺值/找不到时返回什么、默认根目录怎么算、失败时的文案与退出码，都与原实现逐字一致。
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 读文件，读不到返回 null（缺省/无权限都算读不到，交给调用方报自己的错）。 */
export function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** 当前脚本名（`scripts/check-x.mjs` → `check-x`），给失败文案的 `[前缀]` 用。 */
function toolName() {
  return basename(process.argv[1] ?? '').replace(/\.mjs$/, '')
}

/** 打印一条失败信息并以 1 退出（原 `console.error(...); process.exit(1)` 的收敛）。 */
export function abort(message) {
  console.error(message)
  process.exit(1)
}

/** `problems` 非空时逐条打印并以 1 退出；`advice` 可选，打印在逐条之后。 */
export function failProblems(problems, advice) {
  if (problems.length === 0) return
  const name = toolName()
  for (const problem of problems) console.error(`[${name}] ${problem}`)
  if (advice !== undefined) console.error(advice)
  process.exit(1)
}

/** 读文件；读不到时 `[脚本名] 读不出 <label>：<message>` 后退出（原两个检查器的 readOrFail）。 */
export function readOrFail(path, label) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    abort(`[${toolName()}] 读不出 ${label}：${error.message}`)
  }
}

/** 取某个 `## ...` 小节正文（到下一个二级标题为止）；找不到返回 null。 */
export function section(text, heading) {
  const start = text.indexOf(heading)
  if (start < 0) return null
  const rest = text.slice(start + heading.length)
  const next = rest.search(/\n##\s/)
  return next < 0 ? rest : rest.slice(0, next)
}

/**
 * 仓库根：`--root <dir>` 覆盖（相对 cwd 解析），否则用默认值。
 *
 * `defaultRoot` 由调用方给：多数脚本传 `resolve(dirname(fileURLToPath(import.meta.url)), '..')`，
 * 也有传 `repoRoot` 或 `resolve(scriptDir, '..')` 的——默认值语义各脚本不同，这里不替它猜。
 */
export function rootFromArgv(defaultRoot) {
  const index = process.argv.indexOf('--root')
  const value = index > -1 ? process.argv[index + 1] : undefined
  return value ? resolve(process.cwd(), value) : defaultRoot
}

/** 相对本文件所在目录（`scripts/`）向上一级的仓库根。 */
export function repoRootFromHere() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/**
 * `--name value` 或 `--name=value` 取参数值；都没有返回 `fallback`。
 *
 * `fallback` 缺省就是 `undefined`——调用方需要默认值就自己给（`?? '3099'`、`= undefined` 判断都行）。
 */
export function argValue(name, fallback) {
  const prefix = `--${name}=`
  const equal = process.argv.slice(2).find((one) => one.startsWith(prefix))
  if (equal !== undefined) return equal.slice(prefix.length)
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 || !process.argv[index + 1] ? fallback : process.argv[index + 1]
}

/** `--file <path>` 覆盖（相对 cwd），否则用 `fallback`。 */
export function fileFromArgv(fallback) {
  return argValue('file', fallback)
}

/**
 * 剥掉 `GIT_*` 定位变量，给「与主仓库无关的独立仓库」用（夹具、探针子进程）。
 *
 * husky 钩子在 linked worktree 里会把 `GIT_DIR` 设成 `.git/worktrees/<name>`，它压过 `cwd`：
 * 夹具里 `git init` + `commit` 看似在临时目录，实际全落到真实仓库上（2026-12-21 两次污染
 * 真实分支）。要的是独立仓库，这些变量必须清掉。
 */
export function gitEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) delete env[key]
  }
  return env
}

/**
 * 面向本仓库的 git 子进程环境：与 `gitEnv` 一样剥掉定位变量，但保留 `GIT_INDEX_FILE`。
 *
 * 提交钩子里 `git commit -- <paths>` 会把这次提交的暂存清单放进临时索引并设
 * `GIT_INDEX_FILE`；`check-commit-scope` 的 `diff --cached` 必须看这个索引才判得对。
 */
export function gitRepoEnv(extra = {}) {
  const env = gitEnv(extra)
  const index = process.env.GIT_INDEX_FILE
  if (index !== undefined) env.GIT_INDEX_FILE = index
  return env
}

/** 在指定目录跑一条 git 命令，剥掉全部 `GIT_*`；stdout/stderr 分开返回（`-z` 等原始输出用）。 */
export function gitAt(cwd, args, options = {}) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(), ...options })
}

/**
 * 在夹具目录跑一条 git 命令：非 0 退出立即抛错（带上命令与 stderr），成功返回 trim 过的 stdout。
 *
 * 夹具的 git 失败不能静默：2026-12-21 泄漏事故里 `stdio: 'ignore'` 吞掉了报错，门禁照样
 * 显示通过，写脏真实分支也无人察觉。`run` 只给测试注入失败用，生产调用走默认的 `gitAt`。
 */
export function gitOrThrow(cwd, args, label, run = gitAt) {
  const result = run(cwd, args)
  if (result.status !== 0) {
    throw new Error(`${label} git ${args.join(' ')} 失败：${result.stderr ?? ''}`)
  }
  return (result.stdout ?? '').trim()
}

/** 跑一条 git 命令，拿到 `{ status, output }`（stdout+stderr 合并，调用方自己判 status）。 */
export function gitResult(args, options = {}) {
  const result = spawnSync('git', args, { encoding: 'utf8', env: gitRepoEnv(), ...options })
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** 跑一条 git 命令，失败（非 0）返回 null，成功返回 trim 过的 stdout。 */
export function gitOutput(args, options = {}) {
  const result = spawnSync('git', args, { encoding: 'utf8', env: gitRepoEnv(), ...options })
  if (result.status !== 0) return null
  return result.stdout.trim()
}

/** 跑一条 git 命令，失败（连命令都跑不起来也算失败）返回 null，成功返回 stdout。 */
export function gitQuiet(args, options = {}) {
  const result = spawnSync('git', args, {
    encoding: 'utf8',
    env: gitRepoEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
    ...options,
  })
  return result.status === 0 ? (result.stdout ?? '') : null
}

/**
 * 跑 `main()`，未预期异常统一打印后以 1 退出。
 *
 * 只包同步调用：原来各脚本都是裸 `main()`（有的 `main` 是 async 但没人 await），
 * 这里照样不 await，拒绝路径的行为与改前相同。
 */
export function runMain(main, name) {
  try {
    main()
  } catch (error) {
    console.error(`[${name}] 未预期的失败：${error.stack ?? error.message}`)
    process.exit(1)
  }
}
