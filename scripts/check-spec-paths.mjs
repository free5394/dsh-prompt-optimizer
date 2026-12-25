#!/usr/bin/env node
/**
 * 校验编号规格里点名的仓库路径真实存在。
 *
 * 起因：历史实施计划（现已移除）的「产出」列写的是设计阶段的设想路径
 * （`src/templates/loader.ts`、`src/server/model.ts`、`test/server.test.ts` …），
 * 实现时按实际分层落在了别处（`src/server/template-library.ts`、
 * `src/server/pipeline.ts`、`test/routes.test.ts` …），但计划表一直没人回写。
 * 结果是照着规格找文件找不到，只能靠记忆或全文搜索。这类漂移没有任何门禁能发现。
 *
 * 检查面：`docs/spec/*.md` 里反引号包住的 `src/`、`test/`、`scripts/` 路径。
 * 含通配符（`*`）的条目跳过——它们描述的是集合，不是某个文件。
 * 目录引用跳过——本检查只管文件是否存在，不判目录；以 `/` 结尾的直接忽略，
 * 不带斜杠但解析到目录的（如 `src/client`）按 `statSync().isFile()` 跳过、不计入检查项。
 *
 * 免检通道与反向校验：
 * - 路径所在反引号之后（到下一个反引号或行尾）含 `（未创建）` 或 `（计划）`：
 *   该路径是尚未落地的计划，只跳过这一个 code span；但若该路径此刻**文件已存在**，
 *   说明计划已落地、标记过期，直接报错要求移除标记——否则陈旧标记永远无人回收。
 * - 路径带行号后缀（`src/index.ts:42`、`src/index.ts#L42`）：剥掉后缀再判。
 *
 * 只看 `docs/spec/`：那是随代码一起演进的活规格。`docs/dev/plans/`、`docs/dev/reviews/` 是某一次工作的记录，其中的路径反映当时状态，不该被后来者改写。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { failProblems, repoRootFromHere, rootFromArgv, runMain } from './check-lib.mjs'

const repoRoot = rootFromArgv(repoRootFromHere())

/** 只有这三棵树在检查范围内：`docs/` 里的自引用会互相递归，`locale/`、`icon/` 由构建校验。 */
const CHECKED_PREFIXES = ['src/', 'test/', 'scripts/']

/** 免检标记：写在某个 code span 之后，只跳过那一个路径。 */
const PLANNED_MARKERS = ['（未创建）', '（计划）']

const CODE_SPAN = /`([^`\n]+)`/g

/** 行号后缀（`:42`、`:42-58`、`#L42`、`#L42-L58`）不属于文件名。 */
const LINE_SUFFIX = /(?::\d+(?:-\d+)?|#L\d+(?:-L?\d+)?)$/

function candidatePaths(line) {
  const found = []
  CODE_SPAN.lastIndex = 0
  let match
  while ((match = CODE_SPAN.exec(line)) !== null) {
    const raw = match[1].trim()
    // 免检标记只作用于紧跟其后的这一个 code span，不能顺手放过同一行里的真实路径。
    const trailingText = line.slice(match.index + match[0].length).split('`')[0]
    const marker = PLANNED_MARKERS.find((item) => trailingText.includes(item))
    // 按空白分词以覆盖 `pnpm run test:one test/foo.test.ts`、`node scripts/bar.mjs` 等命令内路径。
    for (const part of raw.split(/\s+/)) {
      const token = part.replace(/^['"]+|['",;]+$/g, '')
      if (!CHECKED_PREFIXES.some((prefix) => token.startsWith(prefix))) continue
      if (token.includes('*')) continue
      if (token.endsWith('/')) continue
      found.push({ path: token.replace(LINE_SUFFIX, ''), marker })
    }
  }
  return found
}

function listSpecMarkdownFiles(dir, prefix = '') {
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...listSpecMarkdownFiles(full, rel))
    else if (entry.isFile() && entry.name.endsWith('.md')) found.push(rel)
  }
  return found.sort()
}

function main() {
  const specDir = join(repoRoot, 'docs', 'spec')
  const files = listSpecMarkdownFiles(specDir)

  const problems = []
  let checked = 0

  for (const name of files) {
    const lines = readFileSync(join(specDir, name), 'utf8').split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]

      for (const { path, marker } of candidatePaths(line)) {
        const full = join(repoRoot, path)
        const exists = existsSync(full)
        const isFile = exists && statSync(full).isFile()
        if (marker !== undefined) {
          // 计划标记却文件已存在：实现已落地、标记过期，必须回收。
          if (isFile) {
            problems.push(
              `docs/spec/${name}:${index + 1} 把 ${path} 标为${marker}，但该文件已存在；请移除该标记`,
            )
          }
          continue
        }
        if (!exists) {
          problems.push(`docs/spec/${name}:${index + 1} 指向 ${path}，但该文件不存在`)
          continue
        }
        // 目录引用（如 `src/client`）不是源码文件，不算一处检查项。
        if (!isFile) continue
        checked += 1
      }
    }
  }

  failProblems(
    problems,
    '[check-spec-paths] 规格与代码布局漂移了：路径不存在就改成实际位置（确实尚未创建才加「（未创建）」标记）；' +
      '带「（未创建）」/「（计划）」标记但文件已存在的，请移除该标记。',
  )

  console.log(
    `[check-spec-paths] docs/spec 下 ${files.length} 篇规格里的 ${checked} 处源码路径全部存在`,
  )
}

runMain(main, 'check-spec-paths')
