#!/usr/bin/env node
/**
 * 一条命令跑完真实宿主 verify:ui：准备 profile → 启动宿主 → 取 token → verify:ui → 停并 remove。
 *
 * 手工流程里最贵的是重复三件事：新建 profile 要补 dsh-web-app、bundles 与
 * pnpm-workspace 的 dangerouslyAllowAllBuilds；宿主 token 只在 stdout 横幅出现一次；
 * 收口时的 remove 要带包名（只写 remove 会报 ERR_PNPM_MUST_REMOVE_SOMETHING）。
 * 这里按 CONTRIBUTING「宿主界面探针」把整套流程串起来。
 *
 * 用法：pnpm run verify:ui:host -- [--profile=po-<worktree 后缀>] [--port=3099] [--keep]
 * 省略 profile 时按当前 worktree 目录名推导（dsh-<后缀> → po-<后缀>）。
 * `--keep` 只做诊断：不停止宿主也不 remove 插件，留着给手工探针用；带 token 的地址在
 * `.scratch/verify-ui-host.log`。
 */

import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveBrowserPath } from './browser.mjs'
import { argValue } from './check-lib.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const logDir = join(repoRoot, '.scratch')
const hostLog = join(logDir, 'verify-ui-host.log')
const hostErrLog = join(logDir, 'verify-ui-host.err.log')
const dsh = process.env.DSH_CLI ?? 'dsh'
const WINDOWS = process.platform === 'win32'

function defaultProfile() {
  const name = basename(repoRoot)
  return name.startsWith('dsh-') ? `po-${name.slice(4)}` : `po-${name}`
}

const profile = argValue('profile') ?? defaultProfile()
const portArg = argValue('port') ?? '3099'
const keep = process.argv.includes('--keep')
const port = Number.parseInt(portArg, 10)
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error(`[verify-ui-host] 非法端口：${portArg}`)
  process.exit(2)
}

function log(message) {
  console.log(`[verify-ui-host] ${message}`)
}

function run(command, args, options = {}) {
  const rendered = [command, ...args].join(' ')
  log(`$ ${rendered}`)
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: WINDOWS,
    ...options,
  })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) throw new Error(`命令失败（exit ${result.status}）：${rendered}`)
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

/**
 * 取当前安装的 dsh 版本。
 *
 * profile 里补的 `@deepseek-ai/dsh-web-app` 必须与宿主同版本：写死 0.2.2-rc.5 时，
 * 宿主升到 0.3.0-rc.4 会因 `dsh-shell-env` 版本不符直接禁用 web-runtime，宿主起不来。
 */
function hostVersion() {
  const out = spawnSync(dsh, ['--version'], { encoding: 'utf8', shell: WINDOWS })
  const version = (out.stdout ?? '').trim().split(/\r?\n/).pop()?.trim() ?? ''
  if (out.status !== 0 || !/^\d+\.\d+\.\d+/.test(version)) {
    throw new Error(`读不出 dsh 版本：${(out.stderr ?? '').trim() || version || '无输出'}`)
  }
  return version
}

/** 把 profile 的 package.json 补齐为真实宿主可启动的样子（手改过的字段原样保留）。 */
function patchProfilePackage(profileDir) {
  const pkgPath = join(profileDir, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.dependencies ??= {}
  const version = hostVersion()
  const previous = pkg.dependencies['@deepseek-ai/dsh-web-app']
  if (previous !== undefined && previous !== version) {
    log(`@deepseek-ai/dsh-web-app ${previous} → ${version}（跟随宿主版本）`)
  }
  pkg.dependencies['@deepseek-ai/dsh-web-app'] = version
  pkg.dependencies['dsh-update-checker'] ??= '^1.8.0'
  pkg.dependencies['dsh-prompt-optimizer'] = `file:${repoRoot.replaceAll('\\', '/')}`
  pkg.dsh ??= {}
  pkg.dsh.profile ??= {}
  const bundles = pkg.dsh.profile.bundles ?? []
  for (const one of ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-prompt-optimizer']) {
    if (!bundles.includes(one)) bundles.push(one)
  }
  pkg.dsh.profile.bundles = bundles
  pkg.pnpm ??= {}
  const built = pkg.pnpm.onlyBuiltDependencies ?? []
  for (const one of ['koffi', 'esbuild']) {
    if (!built.includes(one)) built.push(one)
  }
  pkg.pnpm.onlyBuiltDependencies = built
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)
}

/** 新建 profile 默认不带 dangerouslyAllowAllBuilds，koffi 的原生构建会被拦。 */
function patchPnpmWorkspace(profileDir) {
  const path = join(profileDir, 'pnpm-workspace.yaml')
  const text = existsSync(path) ? readFileSync(path, 'utf8') : 'packages:\n  - .\n'
  // 顶层键必须顶格：带前导空格会被 YAML 当成上一行标量的续行，pnpm 报 invalid boolean。
  const existing = /^[ \t]*dangerouslyAllowAllBuilds:.*$/m
  if (existing.test(text)) {
    const repaired = text.replace(existing, 'dangerouslyAllowAllBuilds: true')
    if (repaired !== text) writeFileSync(path, repaired)
    return
  }
  writeFileSync(path, `${text.trimEnd()}\n\ndangerouslyAllowAllBuilds: true\n`)
}

function prepareProfile() {
  const profileDir = join(homedir(), '.dsh', 'profiles', profile)
  const pkgPath = join(profileDir, 'package.json')
  if (existsSync(pkgPath)) {
    log(`profile 已存在：${profileDir}（直接补字段）`)
  } else {
    log(`初始化 profile ${profile}（${profileDir}）`)
    run(dsh, ['plugin', '--profile', profile, 'add', repoRoot], { cwd: repoRoot })
  }
  patchProfilePackage(profileDir)
  patchPnpmWorkspace(profileDir)
  run('pnpm', ['install'], { cwd: profileDir })
  return profileDir
}

function startHost() {
  mkdirSync(logDir, { recursive: true })
  writeFileSync(hostLog, '')
  writeFileSync(hostErrLog, '')
  const out = openSync(hostLog, 'w')
  const err = openSync(hostErrLog, 'w')
  log(`启动宿主：${dsh} --profile ${profile} --port ${port} --no-open（stdout → ${hostLog}）`)
  const child = spawn(dsh, ['--profile', profile, '--port', String(port), '--no-open'], {
    cwd: repoRoot,
    stdio: ['ignore', out, err],
    shell: WINDOWS,
    windowsHide: true,
  })
  closeSync(out)
  closeSync(err)
  return child
}

const ANSI_COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

async function waitForToken(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(hostLog)) {
      const text = readFileSync(hostLog, 'utf8').replaceAll(ANSI_COLOR, '')
      const match = text.match(new RegExp(`https?://[^\\s]+:${port}/\\?token=[^\\s]+`))
      if (match !== null) return match[0]
    }
    await sleep(200)
  }
  throw new Error(`等不到宿主 token（${timeoutMs}ms）：看 ${hostLog} 与 ${hostErrLog}`)
}

async function waitForHttp(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (response.status < 500) return
    } catch {
      // 还没监听，继续等。
    }
    await sleep(200)
  }
  throw new Error(`宿主地址 ${url.split('?')[0]} 在 ${timeoutMs}ms 内没有响应`)
}

function listenerPids() {
  if (WINDOWS) {
    const command = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess }`
    const out = spawnSync('pwsh', ['-NoProfile', '-Command', command], { encoding: 'utf8' })
    return [...new Set(out.stdout.split(/\r?\n/).map((one) => Number.parseInt(one, 10)))].filter(
      (one) => Number.isInteger(one) && one > 0,
    )
  }
  const out = spawnSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
  return out.stdout
    .split(/\s+/)
    .filter(Boolean)
    .map((one) => Number.parseInt(one, 10))
}

async function stopHost(child) {
  if (child !== undefined) {
    try {
      if (WINDOWS && child.pid !== undefined) {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        child.kill('SIGTERM')
      }
    } catch {
      // 已经退出就继续。
    }
  }
  for (const pid of listenerPids()) {
    try {
      process.kill(pid)
      log(`已停止端口 ${port} 的监听进程 PID ${pid}`)
    } catch {
      // 已经退出就继续。
    }
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    if (listenerPids().length === 0) return
    await sleep(200)
  }
  throw new Error(`端口 ${port} 仍被监听，停不下来`)
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(
      '用法：pnpm run verify:ui:host -- [--profile=po-<worktree 后缀>] [--port=3099] [--keep]',
    )
    console.log(
      '  --keep  不停止宿主、不移除插件，留给手工探针；token 在 .scratch/verify-ui-host.log',
    )
    return
  }

  // 浏览器缺失时在准备 profile/起宿主之前就失败，别等 verify:ui 跑到探针才报。
  resolveBrowserPath()

  let child
  let exitCode = 0
  try {
    const occupied = listenerPids()
    if (occupied.length > 0) {
      log(`端口 ${port} 已被 PID ${occupied.join(', ')} 占用，先停掉旧监听者`)
      for (const pid of occupied) {
        try {
          process.kill(pid)
        } catch {
          // 已经退出就继续。
        }
      }
      await sleep(500)
    }

    prepareProfile()
    child = startHost()
    const url = await waitForToken()
    await waitForHttp(url)
    log('已取到宿主 token，开始 pnpm run verify:ui（不打印 token）')
    const verify = spawnSync('pnpm', ['run', 'verify:ui'], {
      cwd: repoRoot,
      env: { ...process.env, DSH_UI_URL: url },
      stdio: 'inherit',
      shell: WINDOWS,
    })
    exitCode = verify.status ?? 1
  } catch (error) {
    console.error(`[verify-ui-host] ${error instanceof Error ? error.message : String(error)}`)
    exitCode = 1
  } finally {
    if (keep) {
      if (child !== undefined) {
        log(
          `--keep：宿主继续运行在端口 ${port}（带 token 的地址在 ${hostLog}），未停止宿主、未移除插件`,
        )
      }
    } else {
      try {
        await stopHost(child)
      } catch (error) {
        console.error(
          `[verify-ui-host] 停止宿主失败：${error instanceof Error ? error.message : String(error)}`,
        )
        exitCode = exitCode === 0 ? 1 : exitCode
      }
      try {
        log('收口：移除 profile 里的 dsh-prompt-optimizer 插件')
        run(dsh, ['plugin', '--profile', profile, 'remove', 'dsh-prompt-optimizer'], {
          cwd: repoRoot,
        })
      } catch (error) {
        console.error(
          `[verify-ui-host] remove 失败：${error instanceof Error ? error.message : String(error)}`,
        )
        exitCode = exitCode === 0 ? 1 : exitCode
      }
    }
  }
  process.exitCode = exitCode
}

await main()
