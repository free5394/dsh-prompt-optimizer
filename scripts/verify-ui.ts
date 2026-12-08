#!/usr/bin/env -S node --import tsx
/**
 * 真实宿主界面验收的强制入口：跑 `ui-optimize-probe`，再用 `ui-probe-assert` 判定证据。
 *
 * 探针本身只记录；退出码由本脚本决定——证据有一条不成立就以 1 退出，避免「脚本跑完
 * 了、JSON 里全是 false、CI/人却都以为过了」。
 *
 * 用法：DSH_UI_URL=http://127.0.0.1:3099/?token=... node --import tsx scripts/verify-ui.ts
 *       node --import tsx scripts/verify-ui.ts --url=<url> [--out=<dir>]
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import { evaluateOptimizeEvidence, type OptimizeEvidence } from './ui-probe-assert.ts'

const DEFAULT_OUT = '.scratch/ui-probe/verify'

/** 以指定退出码结束，但不直接 `process.exit`——浏览器/网络句柄仍未关闭时会触发 libuv 断言。 */
class Veto extends Error {
  readonly code: number

  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

function fail(message: string, code = 2): never {
  throw new Veto(code, message)
}

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`
  const hit = process.argv.slice(2).find((one) => one.startsWith(prefix))
  return hit === undefined ? undefined : hit.slice(prefix.length)
}

/** 取 HEAD 短 sha 作为证据目录名，方便把证据对回提交。 */
function headSha(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

/** `dist/client.js` 必须比 `src/client` 下最新文件更新，否则探针验的是旧产物。 */
function assertFreshBundle(): void {
  const bundle = resolve('dist/client.js')
  if (!existsSync(bundle)) {
    fail('dist/client.js 不存在：先 `pnpm run build`（`pnpm run verify:ui` 已包含 build）')
  }
  const bundleTime = statSync(bundle).mtimeMs
  const sources = execFileSync('git', ['ls-files', 'src/client'], { encoding: 'utf8' })
    .split('\n')
    .filter((one) => one.endsWith('.ts') || one.endsWith('.tsx'))
  for (const source of sources) {
    if (!existsSync(source)) continue
    if (statSync(source).mtimeMs > bundleTime) {
      fail(`${source} 比 dist/client.js 新：产物过期，先执行 pnpm run build`)
    }
  }
}

async function main(): Promise<void> {
  const url = argValue('url') ?? process.env.DSH_UI_URL
  if (url === undefined || url.length === 0) {
    fail(
      [
        '缺少宿主地址。先起真实宿主再跑：',
        '  pnpm run build',
        '  dsh plugin --profile po-web add .',
        '  dsh --profile po-web --port 3099 --no-open   # 输出里的 ?token= 一并带上',
        '  DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>" pnpm run verify:ui',
      ].join('\n'),
    )
  }

  assertFreshBundle()

  // 先探活：宿主没起时不要浪费一次 90s 超时的浏览器启动。
  // `?token=` 会先回 303 换 cookie 再跳应用页；Node fetch 不保存 cookie，因此只要求
  // 「服务端在应答」——200 或 3xx 都算就绪，真正的鉴权由 playwright 的浏览器上下文完成。
  const probeUrl = new URL(url)
  try {
    const response = await fetch(probeUrl, { redirect: 'manual' })
    if (response.status >= 400) {
      fail(`宿主未就绪：GET ${probeUrl.origin} 返回 ${response.status}`)
    }
  } catch (error) {
    if (error instanceof Veto) throw error
    fail(`连不上宿主 ${probeUrl.origin}：${String(error)}`)
  }

  const outDir = resolve(argValue('out') ?? `${DEFAULT_OUT}-${headSha()}`)
  console.log(`[verify-ui] 宿主 ${probeUrl.origin}，证据目录 ${outDir}`)

  const probe = spawnSync(process.execPath, ['scripts/ui-optimize-probe.mjs', url, outDir], {
    stdio: 'inherit',
  })

  const evidencePath = resolve(outDir, 'evidence.json')
  if (!existsSync(evidencePath)) {
    fail(`探针未写出 ${evidencePath}（退出码 ${String(probe.status)}）：界面可能在启动阶段就失败`)
  }

  let evidence: OptimizeEvidence
  try {
    evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) as OptimizeEvidence
  } catch (error) {
    fail(`evidence.json 解析失败：${String(error)}`)
  }

  const result = evaluateOptimizeEvidence(evidence)
  for (const failure of result.failures) console.error(`[verify-ui] FAIL ${failure}`)
  if (probe.status !== 0) {
    console.error(`[verify-ui] FAIL 探针退出码 ${String(probe.status)}（见 ${outDir} 截图与日志）`)
  }
  if (!result.ok || probe.status !== 0) {
    process.exitCode = 1
    return
  }
  console.log(`[verify-ui] PASS 关键界面行为全部成立；证据 ${evidencePath}`)
}

try {
  await main()
} catch (error) {
  if (error instanceof Veto) {
    console.error(`[verify-ui] ${error.message}`)
    process.exitCode = error.code
  } else {
    console.error(`[verify-ui] 未预期错误：${String(error)}`)
    process.exitCode = 1
  }
}
