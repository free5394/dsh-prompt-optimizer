# 贡献指南

<!-- gate-counts: gates=19 probes=132 steps=6 -->

面向人类开发者的入口。规格写在 `docs/spec/`，实施计划写在 `docs/dev/plans/`，工程规范由 `AGENTS.md` 统一约束。

按目的找：

- **要开工** → [环境要求](#环境要求)、[在 worktree 里开工前先装依赖](#在-worktree-里开工前先装依赖)、[常用命令](#常用命令)、[目录结构](#目录结构)
- **要改门禁、配置或规格，或验证宿主行为** → [门禁脚本](#门禁脚本)、[宿主界面探针](#宿主界面探针)；细则按需读 [docs/ops/gates.md](docs/ops/gates.md) 与 [docs/ops/host-probe.md](docs/ops/host-probe.md)
- **要评审、提交或合入** → [提交与评审](#提交与评审)；钩子、CI 与加依赖细则见 [docs/ops/gates.md](docs/ops/gates.md)

## 环境要求

| 项   | 要求                                                             |
| ---- | ---------------------------------------------------------------- |
| Node | `^24.22.3 \|\| >=26.13.1`（见 `package.json` 的 `engines`）      |
| pnpm | `12.26.0`（见 `packageManager`，建议用 corepack 对齐）           |
| 系统 | Windows 需 Git for Windows 提供的 `sh.exe`（husky 钩子靠它执行） |

为什么 devDependencies 里有宿主包、格式边界与加依赖细则见 [docs/ops/gates.md](docs/ops/gates.md)。

## 在 worktree 里开工前先装依赖

`git worktree add` 只复制被跟踪的文件，**不带 `node_modules`**。新开的 worktree 里直接跑 `pnpm run verify` 会从 `format:check` 一路报缺包，或者更糟——`oxlint`、`tsc` 通过 `npx` 临时下载了别的版本，报出一堆与仓库无关的错。第一步永远是：

```sh
pnpm install
```

装完再跑门禁。worktree 里也不共享 `.scratch/`、`dist/`、`.husky/_`（钩子由 `pnpm install` 的 `prepare` 重新生成）。

**开工前先把 worktree 快进到 `origin/main`**：worktree 的检出点停在创建时的 `main`，之后 `main` 再往前走，worktree 不会自己跟上：

```sh
git fetch origin
git merge --ff-only origin/main
```

`--ff-only` 是关键：分支上已有本地提交时它会显式失败，这时停下来确认，不要改用 `git rebase` 或 `git reset` 去凑（历史改写另议）。

装好后一律走 `pnpm run` / `pnpm exec`，不要用 `npx`：worktree 的上级目录里可能有别人的 `node_modules`，`npx` 会解析到错误位置（实测报 `MODULE_NOT_FOUND`）。临时脚本放 `.scratch/`，不要写在仓库根（`.scratch/` 已在 `.gitignore` 与 `.prettierignore` 里）。软链 `node_modules`、PowerShell 引号/替换陷阱与按行号切片的教训见 [docs/ops/gates.md](docs/ops/gates.md)「worktree 依赖与脚本陷阱」。

## 常用命令

| 命令                        | 作用                                                                   | 量级     |
| --------------------------- | ---------------------------------------------------------------------- | -------- |
| `pnpm run verify`           | 一次跑完全部门禁（步骤以 `package.json` 的 `verify` 为准）             | 约 6 s   |
| `pnpm run verify:full`      | `verify` + 门禁自检，与 CI 的完整序列一致                              | 约 9 s   |
| `pnpm run format`           | 全量格式化（按 `.prettierignore` 限定范围）                            | 约 1 s   |
| `pnpm run format:check`     | 只检查不修改，CI 与 `verify` 用的就是它                                | 约 1.5 s |
| `pnpm run format:all`       | 代码与 Markdown 一起格式化（`format` + `format:md`）                   | 约 2 s   |
| `pnpm run format:all:check` | 代码与 Markdown 一起只读校验，已并入 `verify`                          | 约 2.5 s |
| `pnpm run format:md`        | 排版 Markdown；给路径只排这些文件，不给则全仓                          | 约 1 s   |
| `pnpm run format:md:check`  | 只读校验 Markdown 排版，已并入 `verify`                                | 约 1 s   |
| `pnpm run lint`             | 门禁自检（逐条见下文「门禁脚本」）+ oxlint（`src`、`test`、`scripts`） | 约 1 s   |
| `pnpm run probe:quality`    | 门禁自检：造违规夹具逐层验证「拦得住」                                 | 约 3 s   |
| `pnpm run typecheck`        | `tsc --noEmit`                                                         | 约 1 s   |
| `pnpm test`                 | `node --test` 跑 `test/*.test.ts`，只打进度点（失败仍打印完整断言）    | 约 0.8 s |
| `pnpm run test:list`        | 同上，逐条列用例名；要看 `tests/pass/fail` 汇总总数也用它              | 约 0.8 s |
| `pnpm run test:one <file>`  | 只跑指定测试文件，例如 `pnpm run test:one test/card.test.ts`           | 约 0.3 s |
| `pnpm run test:dot`         | 同上，只打进度点；失败仍打印完整断言与位置                             | 约 0.8 s |
| `pnpm run build`            | `dist/index.js` 与 `dist/client.js`                                    | 约 1.9 s |

`pnpm run verify` 是唯一需要记住的基线命令：本地钩子、CI 与人工验收都以它为基础。步骤顺序以 `package.json` 里 `verify` 的定义为准（本文与 `AGENTS.md` 只做摘要，改顺序请只改 `package.json`，避免多处漂移）。`pre-push` 跑 `verify:full`（`verify` + 门禁自检），与 CI 完整序列一致。代码与 Markdown 是两套格式化；不确定改了哪类时跑 `pnpm run format:all`，只读校验用 `pnpm run format:all:check`。

测试命令的 reporter 差异、失败排查与 jsdom 预加载细节见 [docs/ops/gates.md](docs/ops/gates.md)「测试报告与失败排查」「jsdom 测试的 DOM 全局」。

## 提交与评审

- **pre-commit** 只处理暂存文件（`oxlint --fix` + `prettier --write`）；**commit-msg** 判「一个提交一类事」（`docs` 类提交不得含 `test/**`、`src/**`，`test` 类不得含 `docs/**`、`src/**`）；**pre-push** 先跑 `check-repo-sanity` 再跑 `verify:full`。不要用 `--no-verify` 绕过。
- 钩子未生效（`git config --get core.hooksPath` 为空）时跑一次 `pnpm exec husky`；`core.hooksPath` 的副作用与回滚见 [docs/ops/gates.md](docs/ops/gates.md)。
- 代码评审（`/code-review`）分 Standards 与 Spec 两轴。需求文档改动（`docs/spec/`）的评审并入 Spec 轴；模板见 `docs/agents/code-review.md`。判断类标准（含测试区分度）集中在根目录 `CODING_STANDARDS.md`；机器可判定的部分由 `lint` 与 `verify` 覆盖，不在那里重复。
- 提交钩子底层细节、CI 序列、`gh pr checks` 排查与加依赖说明见 [docs/ops/gates.md](docs/ops/gates.md)。

## 门禁脚本

`pnpm run lint` 串起下面这些自检脚本（最后两条不进 `lint` 链：`check-commit-scope.mjs` 只挂在 `.husky/commit-msg`，`mutate.mjs` 是手工调用的红验工具），各有各的失败模式。还有两条不进 `lint` 链、也不占下表的位置：`scripts/check-pr-divergence.mjs` 只挂在 `pre-push`、只报数字不判定（恒退出 0），报的是「这条分支比 `origin/main` 多出多少提交、多少文件」——PR #89 就是开出 57 个提交时才有人发现几轮没合并的活叠在了一起；`scripts/check-repo-sanity.mjs` 挂在 `pre-push` 最前与 CI `verify` 之前，查仓库本身是否健康（不是工作区、`core.bare=true`、本地 `user.name=probe` 直接拒绝），是 2026-12-21 夹具泄漏事故的 fail-fast 层。

| 脚本                              | 管什么                                                                                                                                                                                                                                                                                                                                                                                    | 漏了会怎样                                                                                                                                                                                                            | 对应规格条款                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `check-lint-rules.mjs`            | 配置里每条规则都要写插件前缀（`eslint/eqeqeq`、`typescript/ban-ts-comment`），且插件在 `plugins` 里（`eslint` 除外）                                                                                                                                                                                                                                                                      | oxlint 漏列插件时规则可见但不触发；裸规则名直接报错。`categories` 展开的规则不在自检范围                                                                                                                              | —（`.oxlintrc.json`）                       |
| `check-host-deps.mjs`             | `src/` 里**值导入**的 `@deepseek-ai/*` 必须同时是 peerDependency（非 optional）、devDependency 和 `scripts/build.mjs` 的 `SERVER_EXTERNALS` 成员                                                                                                                                                                                                                                          | 「缺包时悄悄跑起来」或「打包带进第二份宿主代码」。`import type` 与 `export type … from` 不计；内联 `import { type X }` 混写按值导入处理                                                                               | 01 §NFR-07、07 §9                           |
| `check-spec-paths.mjs`            | `docs/spec/`、`AGENTS.md` 与 `docs/agents/` 里反引号包住的 `src/`、`test/`、`scripts/` 路径必须存在（含通配符的条目除外），并核对代理文档中 `` `docs/spec/xx.md` §N `` / `` `xx.md` §N.M `` 章节引用（裸文件名仅匹配 `docs/spec/` 内规格）                                                                                                                                                | 规格与代理文档是活文档，实现换了分层或章节改号没回写就找不到目标。「（未创建）」只放过紧邻它的那一个路径，不放过同一行其它路径；标记过期会报错要求移除                                                                | docs/spec/** 全仓路径与代理文档引用         |
| `check-spec-config.mjs`           | `03-data-model.md` §1、`01-requirements.md` FR-24、`06-ui.md` §11 的配置键集合 == `src/shared/config.ts` 的 `CONFIG_KEYS`                                                                                                                                                                                                                                                                 | 改配置项漏回写三处规格（#49 移除 `autoStart` 后的漂移靠人工才发现）                                                                                                                                                   | 03 §1、01 FR-24、06 §11                     |
| `check-spec-host-deps.mjs`        | `package.json` 的 `engines.node` 与 `peerDependencies` == `00-overview.md` §2、`01-requirements.md` NFR-07、`08-acceptance.md` AC-37、`04-api.md` §9.1 的 manifest 示例                                                                                                                                                                                                                   | 版本范围只改 `package.json`，规格仍停在旧范围；NFR-07 / AC-37 曾只写 dsh 与 cordis，漏掉 dsh-tools / dsh-error；Node 下限也曾落后于宿主 engines                                                                       | 00 §2、01 §NFR-07、08 §AC-37                |
| `check-spec-card-state.mjs`       | `03-data-model.md` §2 的 `CardState`/`PendingRun`/`DraftSnapshot` 字段集与 `CardPhase` 字面量 == `src/shared/card.ts`                                                                                                                                                                                                                                                                     | 状态模型字段漂移，规格读起来像另一套实现                                                                                                                                                                              | 03 §2                                       |
| `check-spec-errors.mjs`           | `ERROR_CODES` 项数 == `03` §5、`04` §6 表行数，并与 `00` S-09 / `01` FR-27 的「N 个错误码」一致                                                                                                                                                                                                                                                                                           | 三处口径互斥（曾有「六类/7 码」并存）                                                                                                                                                                                 | 03 §5、04 §6、00 S-09、01 FR-27             |
| `check-spec-tables.mjs`           | `docs/spec/**/*.md` 里的表格没有只剩表头与分隔行的空表，也没有两块表之间只隔空行/表格标题（渲染成两张表）                                                                                                                                                                                                                                                                                 | 删表格行留下空行，整张表被 GFM 劈成两张；`check-locale-keys`、`check-docs-counts` 全绿，#79 靠人工评审才发现                                                                                                          | docs/spec/** 表格                           |
| `check-spec-card-transitions.mjs` | `02-flows.md` §8 状态迁移表里出现的相位（只取「起始」「终止」两栏）与 `card.ts` 的 `CardPhase` 恰好互相覆盖：代码有而表里没写或表里写了代码没有，都拦                                                                                                                                                                                                                                     | `check-spec-card-state` 只比 `03-data-model.md` 的字段定义，不管迁移；改了迁移表却没同步状态机时它仍然全绿                                                                                                            | 02 §8                                       |
| `check-styles-indent.mjs`         | `src/client/styles.ts` 的 `STYLES` 模板字符串只允许 0/2 空格缩进                                                                                                                                                                                                                                                                                                                          | Prettier 与 `.editorconfig` 都不进模板字符串，缩进没人管                                                                                                                                                              | 06 §8                                       |
| `check-styles-spec.mjs`           | `STYLES` 符合 `06-ui.md` §8：禁硬编码十六进制色值、动画仅淡入淡出/按钮回显（`animation` 只认 `fade`）、时长 ≤ 150 ms、`height` 过渡必须在 `prefers-reduced-motion: reduce` 下把同一选择器的过渡时长归零                                                                                                                                                                                   | 同一处模板字符串，Prettier 与 oxlint 都不进；`transition: transform` 这类规格外动画曾一路绿到评审；§8 的 reduce 例外曾只写在规格里，把兜底整块删掉也全绿                                                              | 06 §8                                       |
| `check-locale-keys.mjs`           | `locale/zh.json` 每个键登记进 `06-ui.md`、中英成对、§7 表中英文案与词典逐字一致；每个键在 `src`/`test`/`scripts` 至少一处被引用（死键），且扫描根是闭集；`scripts/locale-retired.json` 里的退役键豁免死键（仍须在词典与 §7 表里、不得被 `src`/`test` 引用）；反方向——`src/` 里 `t('a.b')` / `translate('a.b')` 的整条字面量键必须在词典里（`ConfigForm.tsx` 收的是 `translate` 这个别名） | 键在文案写错、退役键借 pending 名义留在规格里，或删了调用点却没删文案（#58）；`t('a.b')` 引用了不存在的键时界面原样显示 `a.b`、所有测试全绿（2026-12-08 复盘实测）                                                    | 06 §7、06 §13                               |
| `check-docs-counts.mjs`           | 顶部 `<!-- gate-counts -->` 块的三个数字 == `package.json` 的 lint 链条数、`verify` 步数与 `scripts/quality-probe.mjs` 的 `check(` 条数                                                                                                                                                                                                                                                   | 计数漂移，只能靠人眼发现                                                                                                                                                                                              | 本文件 gate-counts 块                       |
| `check-plan-probes.mjs`           | 本分支新增的 `docs/dev/plans/*.md` 必须带 `<!-- risk-probe: none -->` 或 `<!-- risk-probe: table -->`；选 table 时那张四列（假设/最小验证脚本/实测结果/计划是否改道）表至少一行、每列非空且无「【待填】」。只看新增，不追溯存量                                                                                                                                                           | 计划模板早就要填这一格，但全靠自觉：23 份计划只有 3 份真填。2026-12-21 复盘里三处只有上真机才暴露的返工（`locale/` 被当展示清单扫、探针采样落到 textarea、未定义 `var()` 的假设连错三次）都属「5 分钟最小脚本能验掉」 | `docs/ops/gates.md`「计划文档与开工前核对」 |
| `check-jsdom-preload.mjs`         | 测试命令都带 `--import ./test/jsdom.ts`；import 了 `react`/`react-dom` 的测试文件必须同时 import `./jsdom.ts` 且位置在前                                                                                                                                                                                                                                                                  | React 退回 IE9 `propertychange` polyfill，测试仍绿但每次输入刷 `attachEvent` 报错，dot reporter 还会把噪音吞掉                                                                                                        | —（`test/jsdom.ts` 约定）                   |
| `check-commented-code.mjs`        | `src/`、`test/`、`scripts/` 的块注释里不得出现断言调用、`expect` 括号、箭头函数、孤立的收尾括号行；示例行尾写 `check-commented-code: allow` 放行                                                                                                                                                                                                                                          | 注释对 tsc/oxlint/prettier 都是惰性的；实测四行测试残片躺在块注释里，六层门禁全绿，只由评审人眼发现                                                                                                                   | CODING_STANDARDS.md                         |
| `check-probe-route.mjs`           | `scripts/ui-*.mjs` 里 `page.route`/`page.unroute` 的 pattern 必须是绝对 URL 或以 `**` 开头的 glob；变量形式解析同文件 `const` 定义再判                                                                                                                                                                                                                                                    | Playwright 对裸路径静默不命中，注入的响应从未出现而探针全绿（2026-12-08 实测：改成 `**/…` 前真实 `E_MODEL_FAILED` 直接回到页面）                                                                                      | docs/spikes/host-contract-probes.md         |
| `check-probe-selectors.mjs`       | `scripts/ui-*.mjs` 里 `locator` / `querySelector` / `querySelectorAll` / `waitForSelector` 的字符串实参不得含 `.dsh-po-` 类名选择器；`test/*.test.ts` 里 `findButton` / `findButtonIn` / `clickLabel` 不得传 `action.*` / `history.*` / `iterate.*` 文案键。`#dsh-po-config-*` 这类 id 放行（`<label htmlFor>` 绑定）；动作按钮改用 `data-dsh-po-action` 与 `findAction` / `clickAction`  | 探针按类名定位，改一个 BEM 修饰符就让证据指向空气，失败只报「找不到」；测试按文案找按钮，删掉按钮后 `?.click()` 静默跳过，用例假绿。`data-dsh-po-*` 锚点见 `GLOSSARY.md`「探针锚点」                                  | GLOSSARY.md「探针锚点」                     |
| `check-evidence-coverage.mjs`     | 探针写进 `evidence.json` 的每个键都必须在配对的判定模块里被读到；历史欠账按探针登记在脚本里的 `RECORD_ONLY`，某个键一旦被判定要求同步删登记                                                                                                                                                                                                                                               | `evidence.running.heads` 这类键一直在采集、判定侧从不读：检查看着对、实际不生效（上一轮两区头不同帧只能靠人翻 PNG 才看出来）                                                                                          | —（`scripts/verify-ui.ts`）                 |
| `mutate.mjs`                      | 手工红验工具（不进 `lint` 链、不进 `verify`）：`node scripts/mutate.mjs --file <path> --find <原文> --replace <新文> --cmd <命令>`，字面量替换可成对重复，默认唯一命中（`--nth N` 选第 N 次）；替换未命中直接失败不跑 `--cmd`，`--cmd` 退出 0 记为「变异未被抓住」并以 1 退出，无论成败都还原文件。不覆盖菱形依赖、并发与语义级变异                                                       | 红验靠手工 `cp` 备份 + 改字 + 还原：替换未命中时会得出「测试没抓住」的假结论，改坏的文件还可能留在工作区（2026-12-21 复盘）                                                                                           | CODING_STANDARDS.md「测试区分度」           |
| `check-commit-scope.mjs`          | `.husky/commit-msg` 钩子（不进 lint 链）：`docs` 类提交不得含 `test/**`、`src/**`，`test` 类不得含 `docs/**`、`src/**`，删除与改名同样判（`--no-renames`）；回放、Merge、复合类主题放行                                                                                                                                                                                                   | 提交信息没有任何门禁看得见；实测 `docs(spec)` 提交夹带一行测试断言，全靠评审读 diff 才发现                                                                                                                            | —（`.husky/commit-msg`）                    |

## 宿主界面探针

- 一条命令（worktree 里）：`pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099`；省略 `--profile` 时按 worktree 目录名推导（`dsh-<后缀>` → `po-<后缀>`），`--port` 默认 3099。
- **`verify:full` 全绿不等于 UI 验收**：改过前端、服务端路由/宿主契约、验收脚本或其判定单测的推送必须另跑 `verify:ui:host`（或带 `DSH_UI_URL` 的 `verify:ui`）。
- 手工步骤、token 获取、profile/版本对齐、`koffi` 构建、瞬态 `READY` 采样、跨相位几何折算与断言口径见 [docs/ops/host-probe.md](docs/ops/host-probe.md)。

## 目录结构

| 路径                                    | 内容                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/server`                            | 服务端：HTTP 路由、优化流程、探针                                                                                  |
| `src/client`                            | 浏览器端：卡片、配置表单、API 封装                                                                                 |
| `src/shared`                            | 两端共享：事件、渲染、配置、错误                                                                                   |
| `test`                                  | `node:test` 测试，`*.test.ts`；jsdom 环境统一走 `test/jsdom.ts`（见 `docs/ops/gates.md`「jsdom 测试的 DOM 全局」） |
| `scripts`                               | 构建脚本、门禁自检（清单见上文「门禁脚本」表）、`format-md.mjs`、`quality-probe.mjs`、宿主探针                     |
| `docs/spec`、`docs/dev/plans`           | 编号体系的产品规格与执行计划                                                                                       |
| `docs/ops`                              | 低频操作细则：宿主界面探针、门禁/格式/提交细则（按需读，平时不必加载）                                             |
| `docs/dev/reviews`、`docs/dev/analysis` | 审核记录与勘察结论                                                                                                 |
| `docs/dev/retros`、`docs/dev/reports`   | 复盘记录与验收/测试报告                                                                                            |
