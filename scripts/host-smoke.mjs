/**
 * 真实宿主接口冒烟：不经浏览器，直连插件注册在宿主上的 HTTP 路由。
 *
 * 为什么需要它：`ui-optimize-probe` 与 `ui-config-probe` 都用路由拦截把
 * `/dsh-prompt-optimizer/templates` 桩成固定响应，`verify:ui` 从未真正访问过
 * 插件路由。宿主鉴权契约一变（0.3.0-rc.4 移除 `connection.requestRejection`），
 * 界面探针照样全绿，模板接口却 503。
 *
 * 本脚本只记录证据，判定由配对的 `host-smoke-assert` 模块做：
 * 1. 未带会话访问 `/templates` 与 `/probe` 都应被宿主挡下（401）；
 * 2. 用启动地址里的 `?token=` 换会话 cookie；
 * 3. 带会话访问 `/templates` 应 200 且 `templates.length > 0`（内置模板真的读得到）；
 * 4. 带会话访问 `/probe` 应 200，各探针项由断言判定（`llmModels` 允许 fail）。
 *
 * 用法：node scripts/host-smoke.mjs <带 ?token= 的宿主地址> [outDir]
 * 证据写到 `<outDir>/host-smoke-evidence.json`（默认 `.scratch/ui-probe`）。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/** 插件注册的两条只读路由（与 `src/index.ts` 的路径常量一致）。 */
const TEMPLATES_PATH = '/dsh-prompt-optimizer/templates'
const PROBE_PATH = '/dsh-prompt-optimizer/probe'
const MODELS_PATH = '/dsh-prompt-optimizer/models'

/** 单次请求超时：宿主无响应时让 verify:ui 尽快失败，而不是永久挂住。 */
const TIMEOUT_MS = 10_000

const EVIDENCE_FILE = 'host-smoke-evidence.json'

const baseUrl = process.argv[2]
const outDir = resolve(process.argv[3] ?? '.scratch/ui-probe')
const evidence = {}

/** 发一次 GET；redirect 固定 manual，鉴权跳转与 401 都按原样记录。 */
function get(url, headers = {}) {
  return fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
}

try {
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error('缺少宿主地址：node scripts/host-smoke.mjs <带 ?token= 的宿主地址> [outDir]')
  }
  let target
  try {
    target = new URL(baseUrl)
  } catch {
    throw new Error(`宿主地址不是合法 URL：${baseUrl}`)
  }
  const token = target.searchParams.get('token')
  if (token === null || token.length === 0) {
    throw new Error('宿主地址缺少 ?token=：接口冒烟要用启动令牌换会话 cookie')
  }
  const origin = target.origin

  // 1. 未带会话：宿主应在进入插件 handler 之前拒绝。
  evidence.unauthTemplatesStatus = (await get(new URL(TEMPLATES_PATH, origin))).status
  evidence.unauthProbeStatus = (await get(new URL(PROBE_PATH, origin))).status
  evidence.unauthModelsStatus = (await get(new URL(MODELS_PATH, origin))).status

  // 2. 用启动令牌换会话。宿主回 303 + Set-Cookie（HttpOnly）；Node fetch 不保存 cookie，手工带。
  //    证据只记「有没有换到」，不写 cookie 值。
  const login = await get(target)
  const setCookies = login.headers.getSetCookie?.() ?? []
  const session = setCookies.find((one) => one.startsWith('dsh-auth-'))
  evidence.sessionCookie = session !== undefined
  const headers = session === undefined ? {} : { cookie: session.split(';', 1)[0] }

  // 3. 带会话访问模板接口：必须真的拿到内置模板，而不是探针桩出来的空清单。
  const templatesRes = await get(new URL(TEMPLATES_PATH, origin), headers)
  evidence.templatesStatus = templatesRes.status
  const templatesText = await templatesRes.text()
  if (templatesRes.status === 200) {
    try {
      const body = JSON.parse(templatesText)
      evidence.templatesCount = Array.isArray(body?.templates) ? body.templates.length : null
    } catch (error) {
      evidence.templatesError = `200 响应不是 JSON：${String(error?.message ?? error)}`
    }
  } else {
    // 非 200 时留一小段响应原文供人工排查（401 的 body 是 `unauthorized`）。
    evidence.templatesBodySnippet = templatesText.slice(0, 200)
  }

  // 4. 带会话访问模型清单接口：必须 200 且返回 providers 数组（允许为空，宿主没配模型时）。
  const modelsRes = await get(new URL(MODELS_PATH, origin), headers)
  evidence.modelsStatus = modelsRes.status
  const modelsText = await modelsRes.text()
  if (modelsRes.status === 200) {
    try {
      const body = JSON.parse(modelsText)
      evidence.modelsProvidersCount = Array.isArray(body?.providers) ? body.providers.length : null
      evidence.modelsFailuresCount = Array.isArray(body?.failures) ? body.failures.length : null
    } catch (error) {
      evidence.modelsError = `200 响应不是 JSON：${String(error?.message ?? error)}`
    }
  } else {
    evidence.modelsBodySnippet = modelsText.slice(0, 200)
  }

  // 5. 带会话访问探针接口：探针项原样记录，逐项判定在 host-smoke-assert。
  const probeRes = await get(new URL(PROBE_PATH, origin), headers)
  evidence.probeStatus = probeRes.status
  const probeText = await probeRes.text()
  if (probeRes.status === 200) {
    try {
      const body = JSON.parse(probeText)
      evidence.probes = Array.isArray(body?.probes)
        ? body.probes.map((one) => ({ id: one?.id, status: one?.status, evidence: one?.evidence }))
        : null
    } catch (error) {
      evidence.probeError = `200 响应不是 JSON：${String(error?.message ?? error)}`
    }
  } else {
    evidence.probeBodySnippet = probeText.slice(0, 200)
  }
} catch (error) {
  evidence.fatalError = String(error?.message ?? error)
  process.exitCode = 1
} finally {
  await mkdir(outDir, { recursive: true })
  const payload = JSON.stringify(evidence, null, 2)
  await writeFile(resolve(outDir, EVIDENCE_FILE), payload, 'utf8')
  process.stdout.write(`${payload}\n`)
}
