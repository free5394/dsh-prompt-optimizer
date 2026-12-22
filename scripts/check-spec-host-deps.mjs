#!/usr/bin/env node
/**
 * 校验规格里的 Node 与 peerDependencies 版本矩阵和 package.json 一致。
 *
 * 起因：版本范围在 package.json、00-overview §2、NFR-07、AC-37、04-api §9.1
 * 各写一份。只改 package.json 时，规格仍会停在旧范围；NFR-07 / AC-37 曾只写
 * dsh 与 cordis，漏掉 dsh-tools / dsh-error；00-overview 的 Node 下限也落后于
 * 宿主 engines。这类漂移此前只有 Spec 评审能发现。
 *
 * 检查面（真值来源是 package.json）：
 * - 00-overview §2 的宿主/宿主依赖/Node 行；
 * - 01-requirements.md 的 NFR-07 行；
 * - 08-acceptance.md 的 AC-37 行；
 * - 04-api.md §9.1 的 manifest 示例。
 *
 * 规格里的写法约定：`@deepseek-ai/<包>@<范围>`，Node 写反引号包住的范围；
 * 表格里的 `\|` 视为 `|`。只判集合与每个包的精确范围，不判行文顺序。
 *
 * `--root <dir>` 覆盖仓库根，便于 `probe:quality` 造夹具验证检查器本身。
 */

import { join } from 'node:path'
import {
  abort,
  failProblems,
  readOrFail,
  repoRootFromHere,
  rootFromArgv,
  runMain,
  section,
} from './check-lib.mjs'

const repoRoot = rootFromArgv(repoRootFromHere())
const PEER_TOKEN = /`(@deepseek-ai\/[a-z0-9-]+)@([^`]+)`/g
const BACKTICK_TOKEN = /`([^`]+)`/g

/** 表格里的 `\|` 是转义后的竖线；解析范围前还原。 */
function normalize(text) {
  return text.replaceAll('\\|', '|')
}

/** 收集一段文字里的 `@deepseek-ai/<包>@<范围>`。 */
function peerTokens(text) {
  const map = new Map()
  for (const match of normalize(text).matchAll(PEER_TOKEN)) {
    map.set(match[1], match[2].trim())
  }
  return map
}

/** 收集一段文字里的所有反引号内容。 */
function backtickTokens(text) {
  return [...normalize(text).matchAll(BACKTICK_TOKEN)].map((match) => match[1].trim())
}

/** 比对一个规格位置的 peer 集合与范围。 */
function comparePeers(label, actual, expected) {
  const problems = []
  for (const [name, range] of Object.entries(expected)) {
    if (!actual.has(name)) {
      problems.push(`${label} 缺少 ${name} 的 peer 版本`)
    } else if (actual.get(name) !== range) {
      problems.push(`${label} 的 ${name} 写 ${actual.get(name)}，package.json 是 ${range}`)
    }
  }
  for (const name of actual.keys()) {
    if (!(name in expected)) problems.push(`${label} 多出 ${name}（package.json 没有该 peer）`)
  }
  return problems
}

/** 判断某个规格位置是否写了 engines.node。 */
function requireNode(label, text, expected) {
  if (backtickTokens(text).includes(expected)) return []
  return [`${label} 未写 engines.node ${expected}`]
}

/** 从 04-api 的 manifest 示例里读 engines 与 peerDependencies。 */
function compareManifest(manifest, nodeRange, peers) {
  const text = normalize(manifest)
  const problems = []

  const engines = /"engines"\s*:\s*\{\s*"node"\s*:\s*"([^"]+)"/.exec(text)
  if (engines === null) {
    problems.push('04-api §9.1 找不到 engines.node')
  } else if (engines[1] !== nodeRange) {
    problems.push(`04-api §9.1 的 engines.node 写 ${engines[1]}，package.json 是 ${nodeRange}`)
  }

  const peersBlock = /"peerDependencies"\s*:\s*\{([\s\S]*?)\n\s*\}/.exec(text)
  if (peersBlock === null) {
    problems.push('04-api §9.1 找不到 peerDependencies')
    return problems
  }
  const actual = new Map()
  for (const match of peersBlock[1].matchAll(/"(@deepseek-ai\/[^"]+)"\s*:\s*"([^"]+)"/g)) {
    actual.set(match[1], match[2])
  }
  problems.push(...comparePeers('04-api §9.1 peerDependencies', actual, peers))
  return problems
}

function main() {
  const pkg = JSON.parse(readOrFail(join(repoRoot, 'package.json'), 'package.json'))
  const nodeRange = pkg.engines?.node
  if (typeof nodeRange !== 'string' || nodeRange === '') {
    abort('[check-spec-host-deps] package.json 缺少 engines.node')
  }
  const peers = pkg.peerDependencies ?? {}
  if (Object.keys(peers).length === 0) {
    abort('[check-spec-host-deps] package.json 缺少 peerDependencies')
  }

  const problems = []

  const overview = readOrFail(join(repoRoot, 'docs', 'spec', '00-overview.md'), '00-overview.md')
  const sec2 = section(overview, '## 2. 运行环境')
  if (sec2 === null) {
    problems.push('00-overview.md 找不到「## 2. 运行环境」小节')
  } else {
    problems.push(...comparePeers('00-overview §2', peerTokens(sec2), peers))
    const nodeRow = sec2.split('\n').find((line) => /^\|\s*Node\s*\|/.test(line))
    if (nodeRow === undefined) {
      problems.push('00-overview §2 找不到 Node 行')
    } else {
      problems.push(...requireNode('00-overview §2 Node', nodeRow, nodeRange))
    }
  }

  const requirements = readOrFail(
    join(repoRoot, 'docs', 'spec', '01-requirements.md'),
    '01-requirements.md',
  )
  const nfr07 = requirements.split('\n').find((line) => /^\|\s*NFR-07\s*\|/.test(line))
  if (nfr07 === undefined) {
    problems.push('01-requirements.md 找不到 NFR-07 行')
  } else {
    problems.push(...comparePeers('01-requirements NFR-07', peerTokens(nfr07), peers))
    problems.push(...requireNode('01-requirements NFR-07', nfr07, nodeRange))
  }

  const acceptance = readOrFail(
    join(repoRoot, 'docs', 'spec', '08-acceptance.md'),
    '08-acceptance.md',
  )
  const ac37 = acceptance.split('\n').find((line) => /^\|\s*AC-37\s*\|/.test(line))
  if (ac37 === undefined) {
    problems.push('08-acceptance.md 找不到 AC-37 行')
  } else {
    problems.push(...comparePeers('08-acceptance AC-37', peerTokens(ac37), peers))
    problems.push(...requireNode('08-acceptance AC-37', ac37, nodeRange))
  }

  const api = readOrFail(join(repoRoot, 'docs', 'spec', '04-api.md'), '04-api.md')
  problems.push(...compareManifest(api, nodeRange, peers))

  failProblems(
    problems,
    '[check-spec-host-deps] 规格里的 Node / peerDependencies 版本矩阵和 package.json 不一致：改版本后回写四处规格。',
  )

  console.log(
    `[check-spec-host-deps] 版本矩阵一致：Node ${nodeRange}，${Object.keys(peers).length} 个 peer（00 §2 / 01 NFR-07 / 08 AC-37 / 04 §9.1）`,
  )
}

runMain(main, 'check-spec-host-deps')
