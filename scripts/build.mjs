/**
 * 构建脚本：服务端入口输出 ESM，客户端入口输出宿主可加载的 CJS 包装。
 *
 * 客户端包装形态与官方 bundle 一致：
 * `window.__ModuleLoader__.load({ id, factory: (require) => { ...; return module.exports } })`。（示意宿主加载形态）check-commented-code: allow
 * `require` 只接受宿主壳白名单里的模块，其余一律打进 bundle。
 */

import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')

const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

/**
 * 宿主提供的运行时包：必须 external，由宿主自定义 loader 解析。
 * `dsh-tools` / `dsh-error` 与 `dsh` 同源，打进 bundle 会拿到第二份定义，
 * `instanceof HarnessError` 之类的判断会失效。
 */
const SERVER_EXTERNALS = [
  '@deepseek-ai/dsh',
  '@deepseek-ai/cordis',
  '@deepseek-ai/schemastery',
  '@deepseek-ai/dsh-error',
  '@deepseek-ai/dsh-tools',
]

async function buildServer() {
  await build({
    entryPoints: [resolve(root, 'src/index.ts')],
    outfile: resolve(dist, 'index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    external: SERVER_EXTERNALS,
    sourcemap: false,
    logLevel: 'info',
  })
}

async function buildClient() {
  const result = await build({
    entryPoints: [resolve(root, 'src/client/index.tsx')],
    outfile: resolve(dist, 'client.bundle.js'),
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    external: CLIENT_EXTERNALS,
    define: { 'process.env.NODE_ENV': '"production"' },
    sourcemap: false,
    logLevel: 'info',
  })
  const body = result.outputFiles[0]?.text
  if (body === undefined) throw new Error('客户端 bundle 为空')
  const wrapped = [
    '/* dsh-prompt-optimizer client bundle */',
    'window.__ModuleLoader__.load({',
    '  id: "dsh-prompt-optimizer",',
    '  factory: (require) => {',
    '    var module = { exports: {} };',
    '    var exports = module.exports;',
    body,
    '    return module.exports;',
    '  },',
    '});',
    '',
  ].join('\n')
  await writeFile(resolve(dist, 'client.js'), wrapped, 'utf8')
}

const MAX_JS_BUNDLE_BYTES = 256 * 1024

/**
 * 零运行时依赖是 `NFR-10` 与「不把宿主包再打一份进 bundle」的前提：
 * 宿主包由 external 解析，其余一切打进产物，`dependencies` 一旦出现就是漏装或版本漂移源。
 */
async function assertZeroRuntimeDependencies() {
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  const runtimeDeps = Object.keys(pkg.dependencies ?? {})
  if (runtimeDeps.length > 0) {
    throw new Error(
      `NFR-10 要求零运行时依赖，但 package.json 的 dependencies 含：${runtimeDeps.join(', ')}`,
    )
  }
}

async function assertBundleBudget() {
  const files = ['index.js', 'client.js']
  const entries = await Promise.all(
    files.map(async (name) => ({ name, bytes: (await stat(resolve(dist, name))).size })),
  )
  const total = entries.reduce((sum, item) => sum + item.bytes, 0)
  if (total > MAX_JS_BUNDLE_BYTES) {
    const detail = entries.map((item) => `dist/${item.name}=${item.bytes} B`).join('，')
    throw new Error(
      `运行时 JS 产物合计 ${total} B，超过 NFR-10 上限 ${MAX_JS_BUNDLE_BYTES} B（256 KiB）：${detail}`,
    )
  }
  const detail = entries.map((item) => `${item.name}=${item.bytes} B`).join(', ')
  process.stdout.write(
    `构建完成：${detail}（合计 ${total} / ${MAX_JS_BUNDLE_BYTES} B，不含 .d.ts）\n`,
  )
}

async function main() {
  await mkdir(dist, { recursive: true })
  await buildServer()
  await buildClient()
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  if (pkg.name !== 'dsh-prompt-optimizer') throw new Error('package.json name 不匹配')
  await assertZeroRuntimeDependencies()
  await assertBundleBudget()
}

await main()
