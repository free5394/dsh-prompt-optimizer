#!/usr/bin/env node
/**
 * 校验 pnpm 的 peer 依赖解析结果：bad / missing / conflicts 必须全空。
 *
 * 起因：`pnpm install` 的 peer 警告只在安装时出现，之后跑 verify 不会再看一眼。
 * 补 4 个 DSH devDependencies 之前基线有 3 条 WARN，当时 lint / typecheck / test
 * 全绿，问题只留在安装日志里。这里把 `pnpm peers check --json` 接进 verify，
 * 只要解析结果里出现 bad、missing 或 conflicts 就失败。
 *
 * `--input <json>` 用于 `probe:quality` 注入夹具 JSON；缺省运行真实 pnpm。
 */

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import {
  abort,
  argValue,
  failProblems,
  readOrFail,
  repoRootFromHere,
  runMain,
} from './check-lib.mjs'

const repoRoot = repoRootFromHere()

/** 取 pnpm 的 JSON 报告；`--input` 只给夹具用。 */
function loadReport() {
  const input = argValue('input')
  if (input !== undefined) {
    const path = resolve(process.cwd(), input)
    const text = readOrFail(path, '--input JSON')
    try {
      return JSON.parse(text)
    } catch (error) {
      abort(`[check-peers] 解析 --input JSON 失败：${error.message}`)
    }
  }

  const result = spawnSync('pnpm', ['peers', 'check', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  if (result.error !== undefined) {
    abort(`[check-peers] 无法执行 pnpm peers check：${result.error.message}`)
  }
  const raw = (result.stdout ?? '').trim()
  if (raw === '') {
    const detail = (result.stderr ?? '').trim()
    abort(
      `[check-peers] pnpm peers check 没有输出 JSON（exit=${String(result.status)}）${detail === '' ? '' : `：${detail}`}`,
    )
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    abort(`[check-peers] pnpm peers check 的 JSON 解析失败：${error.message}`)
  }
}

function main() {
  const report = loadReport()
  const problems = []

  for (const [project, result] of Object.entries(report)) {
    for (const [name, detail] of Object.entries(result?.bad ?? {})) {
      problems.push(`${project} 的 peer ${name} 版本不符：${JSON.stringify(detail)}`)
    }
    for (const [name, detail] of Object.entries(result?.missing ?? {})) {
      problems.push(`${project} 缺少 peer ${name}：${JSON.stringify(detail)}`)
    }
    for (const conflict of result?.conflicts ?? []) {
      problems.push(`${project} 的 peer 冲突：${JSON.stringify(conflict)}`)
    }
  }

  failProblems(
    problems,
    '[check-peers] peer 依赖有 bad / missing / conflicts：补齐 devDependencies 或调整 package.json 的 peer 范围。',
  )

  console.log(`[check-peers] peer 依赖干净：${Object.keys(report).length} 个项目`)
}

runMain(main, 'check-peers')
