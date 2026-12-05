#!/usr/bin/env node
/**
 * Markdown 排版入口：给文件就只排这些文件，不给才全仓。
 *
 * 起因：`format:md` 原本把两个 glob 写死在 package.json 里，于是任何一次「排一下
 * 我改的这份文档」都会顺带重排全仓——2026-12-05 就因此误改了两份无关的计划与
 * 评审文档，只能用 `git show HEAD:<path>` 按字节还原。全仓重排应当是显式动作，
 * 不是改一份文档的副作用。
 *
 * 用法：
 *   pnpm run format:md                     全仓（`*.md` 与 `docs/**\/*.md`）
 *   pnpm run format:md -- docs/spec/04-api.md   只排指定文件
 *   pnpm run format:md:check               只读校验，同上支持传文件
 *
 * 参数固定两项：`--prose-wrap preserve`（段落内换行一字不动）、
 * `--embedded-language-formatting off`（围栏内示例代码不改）。忽略清单用自包含的
 * `.prettierignore.md`，与 lint-staged 的 Markdown 条目共用同一套参数——
 * 三处（钩子、`format:md`、`format:md:check`）排出同一种结果。
 */

import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const REPO_GLOBS = ['*.md', 'docs/**/*.md']

const FIXED_ARGS = [
  '--ignore-path',
  '.prettierignore.md',
  '--prose-wrap',
  'preserve',
  '--embedded-language-formatting',
  'off',
]

function resolvePrettier() {
  try {
    return require.resolve('prettier/bin/prettier.cjs')
  } catch {
    const pkgDir = dirname(require.resolve('prettier/package.json'))
    return resolve(pkgDir, 'bin/prettier.cjs')
  }
}

const args = process.argv.slice(2)
const check = args[0] === '--check'
const targets = check ? args.slice(1) : args
const files = targets.length > 0 ? targets : REPO_GLOBS

const result = spawnSync(
  process.execPath,
  [resolvePrettier(), check ? '--check' : '--write', ...FIXED_ARGS, ...files],
  { cwd: repoRoot, stdio: 'inherit', env: { ...process.env, FORCE_COLOR: '0' } },
)

process.exit(result.status ?? 1)
