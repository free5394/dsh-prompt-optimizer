# 贡献指南

<!-- gate-counts: gates=20 probes=124 steps=6 -->

面向人类开发者的入口。规格写在 `docs/specs/`，实施计划写在 `docs/plans/`，工程规范由 `AGENTS.md` 统一约束。

按目的找：

- **要开工** → [环境要求](#环境要求)、[常用命令](#常用命令)、[目录结构](#目录结构)
- **要改门禁、配置或规格，或验证宿主行为** → [门禁脚本](#门禁脚本)、[门禁自检](#门禁自检)、[格式边界](#格式边界)、[加依赖](#加依赖)、[宿主界面探针](#宿主界面探针)
- **要评审、提交或合入** → [评审](#评审)、[提交时会发生什么](#提交时会发生什么)、[CI 与合入](#ci-与合入)

## 环境要求

| 项   | 要求                                                             |
| ---- | ---------------------------------------------------------------- |
| Node | `^24.22.3 \|\| >=26.13.1`（见 `package.json` 的 `engines`）      |
| pnpm | `12.26.0`（见 `packageManager`，建议用 corepack 对齐）           |
| 系统 | Windows 需 Git for Windows 提供的 `sh.exe`（husky 钩子靠它执行） |

**为什么 devDependencies 里有宿主包**：`@deepseek-ai/dsh-tools` 运行时需要一组宿主 peer（`dsh-llm`、`dsh-agent`、`dsh-session`、`dsh-scope`、`dsh-system-prompt`、`dsh-user-approval`、`cordis`）。这些包由宿主在运行时解析，插件本身不打包它们；但测试要 `import` 插件入口（如 `test/probe-routes.test.ts`）时，Node 没有宿主 loader，只能靠 devDependencies 把它们装齐。它们是**测试用依赖**，不改变插件的 peer 声明。宿主侧的解析链路（为什么 profile 的 `node_modules` 里没有这些包、插件却 import 得到）见 `docs/analysis/dsh-plugin-api.md` §1.1。

### 在 worktree 里开工前先装依赖

`git worktree add` 只复制被跟踪的文件，**不带 `node_modules`**。新开的 worktree 里直接跑 `pnpm run verify` 会从 `format:check` 一路报缺包，或者更糟——`oxlint`、`tsc` 通过 `npx` 临时下载了别的版本，报出一堆与仓库无关的错。第一步永远是：

```sh
pnpm install
```

装完再跑门禁。同理，worktree 里也不共享 `.scratch/`、`dist/`、`.husky/_`（钩子由 `pnpm install` 的 `prepare` 重新生成）。

**没网或不想装时**：软链一个已装好的同级 worktree 的 `node_modules`（`ln -s ../<另一个 worktree>/node_modules node_modules`）。这一步**必须**先确认 `.gitignore` 里有一行**无斜杠**的 `node_modules`——带斜杠的 `node_modules/` 只匹配目录、不匹配符号链接，一次 `git add -A` 就会把它带进索引（2026-12-20 实测，之后另用一次提交才从树里移除）。

**开工前先把 worktree 快进到 `origin/main`。** worktree 的检出点是创建那一刻的 `main`，之后 `main` 再往前走，worktree 不会自己跟上——读到的是旧树。2026-12-08 就是这样读了落后 30 个提交的 `Card.tsx`，半小时后才发现白读一遍。装依赖后、动手前先做这一步：

```sh
git fetch origin
git merge --ff-only origin/main
```

`--ff-only` 是关键：分支上已有本地提交时它会显式失败，这时停下来确认，不要改用 `git rebase` 或 `git reset` 去凑——改写历史是另一件事，得单独决定。要让 worktree 与 `main` 脱钩（长期特性分支），就跳过这一步，改用 `git show origin/main:<path>` 读最新版本。

装好后一律走 `pnpm run` / `pnpm exec`，不要用 `npx`：worktree 的上级目录里可能有别人的 `node_modules`，`npx` 会解析到错误位置（实测报 `MODULE_NOT_FOUND`）。例如格式化用 `pnpm exec prettier --write <file>`，不要用 `npx prettier`。

**临时脚本放 `.scratch/`，不要写在仓库根。** `.scratch/` 已在 `.gitignore` 与 `.prettierignore` 里；写成 `.tmp-xxx.cjs` 这类仓库根文件时，一次忘记删除就会让 `verify:full` 的 `format:check` 直接失败（2026-12-07 实测发生过）。

**带反引号、正则或 `$` 的脚本不要用 `node -e`。** PowerShell 会吞掉反引号，脚本报 `SyntaxError: Unterminated regexp literal`，看着像语法错、其实是引号被吃掉（2026-12-07 至少踩了两次）。写成 `.scratch/x.cjs` 再 `node .scratch/x.cjs`。

**改文件不要用 `-replace` / `.Replace()` 拼多行串。** PowerShell 的替换串里 `` `r`n `` 不一定被解释，`-replace` 还按正则会误伤元字符；用 `.Replace()` 时缩进与行尾只要差一个字符就静默不命中，看起来「改了但没生效」。要改源码或夹具，优先用编辑器的定点替换；批量实验写成 `.scratch/x.cjs` 用 Node 读写，一次 `.scratch/x.cjs` 调用内完成「改 → 跑 → 还原」，别拆成多次 shell 调用（中间态被下次调用覆盖时很难查）。

**不要按行号切片改代码。** `Select-String` 的 `LineNumber` 是 1-based、数组索引是 0-based，差一位就删错行；再把整段 `Set-Content` 写回去，缩进与尾随换行也一并变形。2026-12-08 实测三次误删，其中一次删掉了组件的收尾标签与括号，靠 `test:one` 才暴露。改源码一律 read 定位 + 定点替换；要整段重写就先 read 全文，别从切片结果拼。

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

`verify` 里的测试用 `test:dot`：通过时只输出进度点，失败时仍打印完整断言与位置。`pnpm test` 与它同参数（同为 dot reporter），想逐条看用例名用 `pnpm run test:list`；只想跑一个文件用 `pnpm run test:one test/<name>.test.ts`（不要直接 `node --test`：`.ts` 里的 JSON 导入会报 `ERR_IMPORT_ATTRIBUTE_MISSING`，`.tsx` 还会报 `ERR_UNKNOWN_FILE_EXTENSION`）。三条命令都带 `--test-timeout=30000`：挂死的用例会在 30 秒后变成一条明确的失败，而不是拖到十几分钟再抛 `RangeError`。

`test:one` 的默认 reporter 在失败时就会打出 `AssertionError` 的 message 与 actual/expected 对照，不需要另加 reporter 开关（2026-12-08 用一条故意失败的夹具实测：输出含断言标记、实际值、期望值与源码位置）。看不到断言原文，问题出在管道末端——`Select-Object -First N` / `-Last N` 会把中间的失败段切掉，只剩无关残片。查失败时把输出整段写文件再 grep，不要截断：`pnpm run test:one test/x.test.ts *> .scratch/out.txt` 然后 `Select-String -Path .scratch/out.txt -Pattern "AssertionError" -Context 0,6`。

实测记录（2026-12-08，夹具只有一行断言 `assert.equal('actual-value', 'expected-value', '断言原文标记 PROBE-MESSAGE-42')`，跑完即删；任何人可以照着重跑）：

```
not ok 1 - 故意失败
  error: 'actual-value' !== 'expected-value'
      AssertionError: 断言原文标记 PROBE-MESSAGE-42
        + actual-value
        - expected-value
        at TestContext.<anonymous> (file:///.../.scratch/fail.test.ts:5:10)
```

`verify:full` 在 `verify` 之后追加 `probe:quality`，与 CI 的完整序列一致；改过门禁脚本或 `.oxlintrc.json` 时必须跑它，否则「检查器自己失效」不会被发现。

### jsdom 测试的 DOM 全局

`react-dom` 在**模块求值那一刻**就判定 `canUseDOM`；判定失败会退回 IE9 的 `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用 jsdom 不提供的 `attachEvent`/`detachEvent`，每次输入都往 stderr 刷 `TypeError`。

测试命令都用 `--import ./test/jsdom.ts` 预加载 `test/jsdom.ts`：它在任何测试文件之前执行，把 `window`、`document` 与常用构造函数装到全局，顺序问题不存在。`test/jsdom.ts` 同时被测试文件当句柄导入（`import { dom } from './jsdom.ts'`），预加载已执行过时那次导入是 no-op；保留它可让直接 `node --test test/x.test.ts` 也能拿到 DOM。

不要改成「靠 import 声明顺序」：顺序被打乱后测试**仍然全绿**，只是噪音回来，而 `verify` 只跑 dot reporter 会把噪音吞掉——退化不可见。

## 提交时会发生什么

**pre-commit** 只处理暂存文件（`lint-staged.config.mjs`）：先 `oxlint --fix` 修可修项，再 `prettier --write` 收口格式，改好的内容会被重新暂存。

- 纯格式问题：自动修好，提交继续。
- 语义类问题（如 `eqeqeq` 的 `==`、`no-var`）：不可自动修，直接拦下并打印位置；手动改完重新 `git add` 再 `git commit`。
- 钩子未生效（`git config --get core.hooksPath` 为空）：跑一次 `pnpm exec husky`。

**commit-msg** 判「一个提交一类事」的路径类别（`scripts/check-commit-scope.mjs`）：`docs` 类提交不得含 `test/**`、`src/**`，`test` 类不得含 `docs/**`、`src/**`。`feat`/`fix`/`refactor` 不约束——规格回写与源码同提交是本仓库常态；`Merge`/`Revert`/`fixup!`/`squash!` 与复合类主题（`docs(spec)+chore(gate):`）放行。

- `rebase`/`cherry-pick`/`revert`/`am` 回放复用既有提交信息、钩子照跑，脚本在检出进行中的回放状态时直接放行：历史里已有混类提交（`docs(spec)` 夹带一行测试断言），对回放重判会凭空拦住 rebase。
- 判定用 `git rev-parse --git-path <marker>`，**不要拼 `.git/<marker>`**：worktree 里 `.git` 是文件，拼出来的路径永远不存在（实测据此误判「rebase 状态消失」）。残留的 `rebase-merge/` 用 `git rebase --quit` 清理，别手删。
- `rebase --continue` 每次落提交都要跑 `pre-commit`，可能卡数十秒：命令超时就把超时放大，不要 kill——被打断后 HEAD 会停在半途、`rebase-merge/` 留在 git dir 里。

**pre-push** 先跑 `node scripts/check-repo-sanity.mjs`（仓库健康 fail-fast：不是工作区、`core.bare=true`、本地 `user.name=probe` 直接拒绝），再跑 `pnpm run verify:full`（门禁 + 门禁自检），任一环节失败就不推送。

三个钩子入口都会先 `unset GIT_DIR GIT_WORK_TREE …` 清掉 git 传给钩子的定位变量：worktree 推送时 `GIT_DIR` 会压过 `cwd`，子进程里的 git 会越过临时目录命中真实仓库（2026-12-21 夹具泄漏事故）。`pre-commit`/`commit-msg` 保留 `GIT_INDEX_FILE`——`git commit -- <paths>` 的暂存清单在临时索引里；`pre-push` 连它一起清。

不要用 `--no-verify` 绕过；确有必要时先在 PR 或提交说明里讲清原因。

### 钩子安装会改一处 Git 配置

`package.json` 的 `"prepare": "husky"` 会把**仓库级** `core.hooksPath` 指向 `.husky/_`。这是本仓库唯一会动 Git 配置的地方，且只影响当前克隆：

- 不想装：`HUSKY=0 pnpm install`（CI 就是这么跑的）。
- 想撤掉：`git config --unset core.hooksPath`；再从 `package.json` 删掉 `"prepare": "husky"`，最后删 `.husky/`。三步顺序反过来会留下失效的钩子路径。
- 副作用披露与回滚方式写在规格 D16，此处是最短操作版。

`git blame` 想跳过格式化提交，需要一次性配置忽略文件：

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## 评审

代码评审（`/code-review`）分 Standards 与 Spec 两轴。改动 `docs/requirements.md` 时加派需求文档轴，核对条目验收与单源是否仍成立，模板见 `docs/agents/code-review.md`。判断类标准（含测试区分度）集中在根目录 `CODING_STANDARDS.md`；机器可判定的部分由 `lint` 与 `verify` 覆盖，不在那里重复。

## 门禁脚本

`pnpm run lint` 串起下面这些自检脚本（末行那条只挂在 `.husky/commit-msg` 里，不进 `lint` 链），各有各的失败模式。还有两条不进 `lint` 链、也不占下表的位置：`scripts/check-pr-divergence.mjs` 只挂在 `pre-push`、只报数字不判定（恒退出 0），报的是「这条分支比 `origin/main` 多出多少提交、多少文件」——PR #89 就是开出 57 个提交时才有人发现几轮没合并的活叠在了一起；`scripts/check-repo-sanity.mjs` 挂在 `pre-push` 最前与 CI `verify` 之前，查仓库本身是否健康（不是工作区、`core.bare=true`、本地 `user.name=probe` 直接拒绝），是 2026-12-21 夹具泄漏事故的 fail-fast 层。

| 脚本                              | 管什么                                                                                                                                                                                                                                                                                                                                                                                    | 漏了会怎样                                                                                                                                                                                                            | 对应规格条款                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `check-lint-rules.mjs`            | 配置里每条规则都要写插件前缀（`eslint/eqeqeq`、`typescript/ban-ts-comment`），且插件在 `plugins` 里（`eslint` 除外）                                                                                                                                                                                                                                                                      | oxlint 漏列插件时规则可见但不触发；裸规则名直接报错。`categories` 展开的规则不在自检范围                                                                                                                              | —（`.oxlintrc.json`）                    |
| `check-host-deps.mjs`             | `src/` 里**值导入**的 `@deepseek-ai/*` 必须同时是 peerDependency（非 optional）、devDependency 和 `scripts/build.mjs` 的 `SERVER_EXTERNALS` 成员                                                                                                                                                                                                                                          | 「缺包时悄悄跑起来」或「打包带进第二份宿主代码」。`import type` 与 `export type … from` 不计；内联 `import { type X }` 混写按值导入处理                                                                               | 01 §NFR-07、07 §9                        |
| `check-spec-paths.mjs`            | `docs/spec/*.md` 里反引号包住的 `src/`、`test/`、`scripts/` 路径必须存在（含通配符的条目除外）                                                                                                                                                                                                                                                                                            | 规格是活文档，实现换了分层没回写就找不到文件。「（未创建）」只放过紧邻它的那一个路径，不放过同一行其它路径；标记过期会报错要求移除                                                                                    | docs/spec/** 全仓路径                    |
| `check-requirements.mjs`          | `docs/requirements.md`：UR ID 唯一、编号连续（删除需在变更记录写「UR-xxx 移除」）、每条含验收与单源、单源路径与符号命中、无行号与章节锚点、`docs/spec` 仅文档头关系声明行、待确认与第 12 节台账一致                                                                                                                                                                                       | 需求文档重写后条目缺验收、单源指向已改名符号或又把旧规格当依据，只能靠评审逐条核对才发现（2026-12-23 漂移重写复盘）                                                                                                   | docs/requirements.md §14                 |
| `check-spec-config.mjs`           | `03-data-model.md` §1、`01-requirements.md` FR-24、`06-ui.md` §11 的配置键集合 == `src/shared/config.ts` 的 `CONFIG_KEYS`                                                                                                                                                                                                                                                                 | 改配置项漏回写三处规格（#49 移除 `autoStart` 后的漂移靠人工才发现）                                                                                                                                                   | 03 §1、01 FR-24、06 §11                  |
| `check-spec-host-deps.mjs`        | `package.json` 的 `engines.node` 与 `peerDependencies` == `00-overview.md` §2、`01-requirements.md` NFR-07、`08-acceptance.md` AC-37、`04-api.md` §9.1 的 manifest 示例                                                                                                                                                                                                                   | 版本范围只改 `package.json`，规格仍停在旧范围；NFR-07 / AC-37 曾只写 dsh 与 cordis，漏掉 dsh-tools / dsh-error；Node 下限也曾落后于宿主 engines                                                                       | 00 §2、01 §NFR-07、08 §AC-37             |
| `check-spec-card-state.mjs`       | `03-data-model.md` §2 的 `CardState`/`PendingRun`/`DraftSnapshot` 字段集与 `CardPhase` 字面量 == `src/shared/card.ts`                                                                                                                                                                                                                                                                     | 状态模型字段漂移，规格读起来像另一套实现                                                                                                                                                                              | 03 §2                                    |
| `check-spec-errors.mjs`           | `ERROR_CODES` 项数 == `03` §5、`04` §6 表行数，并与 `00` S-09 / `01` FR-27 / `09` T-19 的「N 个错误码」一致                                                                                                                                                                                                                                                                               | 三处口径互斥（曾有「六类/7 码」并存）                                                                                                                                                                                 | 03 §5、04 §6、00 S-09、01 FR-27、09 T-19 |
| `check-spec-tables.mjs`           | `docs/spec/**/*.md` 里的表格没有只剩表头与分隔行的空表，也没有两块表之间只隔空行/表格标题（渲染成两张表）                                                                                                                                                                                                                                                                                 | 删表格行留下空行，整张表被 GFM 劈成两张；`check-locale-keys`、`check-docs-counts` 全绿，#79 靠人工评审才发现                                                                                                          | docs/spec/** 表格                        |
| `check-spec-card-transitions.mjs` | `02-flows.md` §8 状态迁移表里出现的相位（只取「起始」「终止」两栏）与 `card.ts` 的 `CardPhase` 恰好互相覆盖：代码有而表里没写或表里写了代码没有，都拦                                                                                                                                                                                                                                     | `check-spec-card-state` 只比 `03-data-model.md` 的字段定义，不管迁移；改了迁移表却没同步状态机时它仍然全绿                                                                                                            | 02 §8                                    |
| `check-styles-indent.mjs`         | `src/client/styles.ts` 的 `STYLES` 模板字符串只允许 0/2 空格缩进                                                                                                                                                                                                                                                                                                                          | Prettier 与 `.editorconfig` 都不进模板字符串，缩进没人管                                                                                                                                                              | 06 §8                                    |
| `check-styles-spec.mjs`           | `STYLES` 符合 `06-ui.md` §8：禁硬编码十六进制色值、动画仅淡入淡出/按钮回显（`animation` 只认 `fade`）、时长 ≤ 150 ms、`height` 过渡必须在 `prefers-reduced-motion: reduce` 下把同一选择器的过渡时长归零                                                                                                                                                                                   | 同一处模板字符串，Prettier 与 oxlint 都不进；`transition: transform` 这类规格外动画曾一路绿到评审；§8 的 reduce 例外曾只写在规格里，把兜底整块删掉也全绿                                                              | 06 §8                                    |
| `check-locale-keys.mjs`           | `locale/zh.json` 每个键登记进 `06-ui.md`、中英成对、§7 表中英文案与词典逐字一致；每个键在 `src`/`test`/`scripts` 至少一处被引用（死键），且扫描根是闭集；`scripts/locale-retired.json` 里的退役键豁免死键（仍须在词典与 §7 表里、不得被 `src`/`test` 引用）；反方向——`src/` 里 `t('a.b')` / `translate('a.b')` 的整条字面量键必须在词典里（`ConfigForm.tsx` 收的是 `translate` 这个别名） | 键在文案写错、退役键借 pending 名义留在规格里，或删了调用点却没删文案（#58）；`t('a.b')` 引用了不存在的键时界面原样显示 `a.b`、所有测试全绿（2026-12-08 复盘实测）                                                    | 06 §7、06 §13                            |
| `check-docs-counts.mjs`           | 顶部 `<!-- gate-counts -->` 块的三个数字 == `package.json` 的 lint 链条数、`verify` 步数与 `scripts/quality-probe.mjs` 的 `check(` 条数                                                                                                                                                                                                                                                   | 计数漂移，只能靠人眼发现                                                                                                                                                                                              | 本文件 gate-counts 块                    |
| `check-plan-probes.mjs`           | 本分支新增的 `docs/plans/*.md` 必须带 `<!-- risk-probe: none -->` 或 `<!-- risk-probe: table -->`；选 table 时那张四列（假设/最小验证脚本/实测结果/计划是否改道）表至少一行、每列非空且无「【待填】」。只看新增，不追溯存量                                                                                                                                                               | 计划模板早就要填这一格，但全靠自觉：23 份计划只有 3 份真填。2026-12-21 复盘里三处只有上真机才暴露的返工（`locale/` 被当展示清单扫、探针采样落到 textarea、未定义 `var()` 的假设连错三次）都属「5 分钟最小脚本能验掉」 | `docs/agents/plan-template.md`           |
| `check-jsdom-preload.mjs`         | 测试命令都带 `--import ./test/jsdom.ts`；import 了 `react`/`react-dom` 的测试文件必须同时 import `./jsdom.ts` 且位置在前                                                                                                                                                                                                                                                                  | React 退回 IE9 `propertychange` polyfill，测试仍绿但每次输入刷 `attachEvent` 报错，dot reporter 还会把噪音吞掉                                                                                                        | —（`test/jsdom.ts` 约定）                |
| `check-commented-code.mjs`        | `src/`、`test/`、`scripts/` 的块注释里不得出现断言调用、`expect` 括号、箭头函数、孤立的收尾括号行；示例行尾写 `check-commented-code: allow` 放行                                                                                                                                                                                                                                          | 注释对 tsc/oxlint/prettier 都是惰性的；实测四行测试残片躺在块注释里，六层门禁全绿，只由评审人眼发现                                                                                                                   | CODING_STANDARDS.md                      |
| `check-probe-route.mjs`           | `scripts/ui-*.mjs` 里 `page.route`/`page.unroute` 的 pattern 必须是绝对 URL 或以 `**` 开头的 glob；变量形式解析同文件 `const` 定义再判                                                                                                                                                                                                                                                    | Playwright 对裸路径静默不命中，注入的响应从未出现而探针全绿（2026-12-08 实测：改成 `**/…` 前真实 `E_MODEL_FAILED` 直接回到页面）                                                                                      | docs/spikes/host-contract-probes.md      |
| `check-probe-selectors.mjs`       | `scripts/ui-*.mjs` 里 `locator` / `querySelector` / `querySelectorAll` / `waitForSelector` 的字符串实参不得含 `.dsh-po-` 类名选择器；`test/*.test.ts` 里 `findButton` / `findButtonIn` / `clickLabel` 不得传 `action.*` / `history.*` / `iterate.*` 文案键。`#dsh-po-config-*` 这类 id 放行（`<label htmlFor>` 绑定）；动作按钮改用 `data-dsh-po-action` 与 `findAction` / `clickAction`  | 探针按类名定位，改一个 BEM 修饰符就让证据指向空气，失败只报「找不到」；测试按文案找按钮，删掉按钮后 `?.click()` 静默跳过，用例假绿。`data-dsh-po-*` 锚点见 `GLOSSARY.md`「探针锚点」                                  | GLOSSARY.md「探针锚点」                  |
| `check-evidence-coverage.mjs`     | 探针写进 `evidence.json` 的每个键都必须在配对的判定模块里被读到；历史欠账按探针登记在脚本里的 `RECORD_ONLY`，某个键一旦被判定要求同步删登记                                                                                                                                                                                                                                               | `evidence.running.heads` 这类键一直在采集、判定侧从不读：检查看着对、实际不生效（上一轮两区头不同帧只能靠人翻 PNG 才看出来）                                                                                          | —（`scripts/verify-ui.ts`）              |
| `check-commit-scope.mjs`          | `.husky/commit-msg` 钩子（不进 lint 链）：`docs` 类提交不得含 `test/**`、`src/**`，`test` 类不得含 `docs/**`、`src/**`，删除与改名同样判（`--no-renames`）；回放、Merge、复合类主题放行                                                                                                                                                                                                   | 提交信息没有任何门禁看得见；实测 `docs(spec)` 提交夹带一行测试断言，全靠评审读 diff 才发现                                                                                                                            | —（`.husky/commit-msg`）                 |

## 门禁自检

`pnpm run probe:quality` 在 `os.tmpdir()/dsh-quality-probe/<pid>/` 里造夹具（仓库之外，误落最多弄脏临时目录），逐层确认门禁真的拦得住，任何一项不合预期就退出码 1：逐项见 `scripts/quality-probe.mjs` 里的 `check(` 调用（夹具跑的是仓库自己的 `.prettierrc.json`、`.oxlintrc.json` 和继承根 `tsconfig.json` 的临时配置——验的是「配置能不能拦住问题」，不是工具自身的正确性）。

三项仍无自动证据：`test` 与 `build`（输入是本仓库的测试与源码，造必失败的断言只能证明 `node --test` 自己会红）、`pre-commit` 只改暂存文件与 `commit-msg` 是否真被挂上、CI 命令序列——后两条要真跑 git 提交，属集成行为，靠流程与 CI 现场保证。`check-commit-scope.mjs` 的判据本身有夹具覆盖（显式给暂存清单，不读环境里的 git 状态）。夹具全在系统临时目录下（仓库外、不入库；`scripts/quality-probe.mjs` 的 `git` 子进程一律经 `check-lib.mjs` 的 `gitEnv`/`gitAt` 剥掉 `GIT_*`），跑完自删。夹具隔离层另有两项自检：以诱饵仓库当 `GIT_DIR` 运行夹具，断言夹具仍落在临时目录、诱饵 HEAD 不变。

CI 在 `verify` 之后单独跑这一步，所以「门禁在 CI 上也能咬住」有证据，而不是只在本地口头确认；并再以 `GIT_DIR`/`GIT_WORK_TREE` 指向真实仓库的环境复跑一遍 `probe:quality`，断言 HEAD 与工作区未变（钩子环境端到端回归）。

## 宿主界面探针

**一条命令**（worktree 里；会先检查浏览器，再依次准备 profile、启动宿主、取 token、跑 `verify:ui`，最后停宿主并 `remove` 插件）：

```pwsh
pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099
```

`--profile` 省略时按 worktree 目录名推导（`dsh-<后缀>` → `po-<后缀>`）；`--port` 默认 3099。脚本会先解析浏览器路径（找不到立即以退出码 2 报候选路径，不等宿主起完），再补齐 profile 的 `@deepseek-ai/dsh-web-app`（版本取 `dsh --version`，与宿主对齐）、bundles 与 `pnpm-workspace.yaml` 的 `dangerouslyAllowAllBuilds: true`，`pnpm install` 后从日志里取 token（不打印），`finally` 里停监听并带包名 `remove dsh-prompt-optimizer`（不删 profile 目录）。

等价的手工步骤（排查脚本失败时逐段照做，`<DIR>` 是 worktree 绝对路径）：

```pwsh
dsh plugin --profile po-<worktree 后缀> add <DIR>          # 把该 profile 的安装指向本 worktree 的构建产物
dsh --profile po-<worktree 后缀> --port 3099 --no-open     # 启动宿主，token 只在横幅里出现一次
$env:DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>"; pnpm run verify:ui
```

端口被上一次的宿主占住（`EADDRINUSE`）时先收掉监听者，别换端口——`DSH_UI_URL` 与 PR 证据都按 3099 记：

```pwsh
Get-NetTCPConnection -LocalPort 3099 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

`scripts/ui-*.mjs` 用本机浏览器打开真实宿主页面做验收，不进发布产物，也不进 `verify`（CI 上没有宿主与浏览器）。但**改过前端、服务端路由/宿主契约、验收脚本或其判定单测的推送必须过 `verify:ui`**（完整触发面见下方 `pre-push-ui-guard.ts` 条目）：

```bash
pnpm run build
dsh plugin --profile po-<worktree 后缀> add .
dsh --profile po-<worktree 后缀> --port 3099 --no-open
DSH_UI_URL="http://127.0.0.1:3099/?token=<TOKEN>" pnpm run verify:ui
```

**后台起宿主时拿不到 token**：`?token=` 只在 `dsh` 的启动横幅里出现一次，横幅走 stdout，被后台任务的日志吞掉就再也拿不到。把 stdout 重定向到文件再读：

```pwsh
Start-Process -FilePath node.exe -ArgumentList '…\dsh\lib\bin.js','--profile','po-<worktree 后缀>','--port','3099','--no-open' -RedirectStandardOutput .scratch/host3099.log
Select-String -Path .scratch/host3099.log -Pattern 'token='
```

token 由宿主的 `processLaunchToken()` 现生成、只写进横幅与 `authenticatedUrl()`，**没有配置文件可查**——不要在 `node_modules` 里搜它的来源（2026-12-08 实测白搜一轮）。前台交互 shell 里起宿主会被后续 `pre-push` 卡住，自动化一律走后台 + 重定向。

**宿主一直停在 `waiting for services: webServer, connection`、3099 不监听、日志里也没提缺什么**：新建的 profile 只带 `dsh-base`，没有 `@deepseek-ai/dsh-web-app`，服务等不到就永远 pending（2026-12-15 实测；日志里没有「缺 bundle」这类字样，最容易往 token、端口、构建上白查一轮）。在 profile 的 `package.json` 里补依赖与 bundle，装完重启宿主。**版本必须与 `dsh --version` 一致**（2026-12-19 实测宿主 0.3.0-rc.4：写死 `0.2.2-rc.5` 会被判与宿主不兼容，`web-runtime` 整行被禁用，stderr 报 `disabling profile plugin row "web-runtime"`，宿主同样起不来）：

```json
{
  "dependencies": {
    "@deepseek-ai/dsh-web-app": "<dsh --version 的输出>"
  },
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-prompt-optimizer"]
    }
  }
}
```

```pwsh
cd ~/.dsh/profiles/po-<worktree 后缀>; pnpm install
```

本机还要在同一个 profile 的 `pnpm-workspace.yaml` 写 `dangerouslyAllowAllBuilds: true`：`koffi` 的原生构建默认被拦，装不上就还是停在同一处。这一行必须**顶格**写——带前导空格会被 YAML 当成上一行标量的续行，`pnpm install` 直接报 `ERR_PNPM_INVALID_SETTING` / `invalid boolean`（2026-12-19 实测）。

- `pre-push` 的 `scripts/pre-push-ui-guard.ts` 用 `merge-base HEAD origin/main` 判改动面：命中 `src/client/**`、`src/index.ts`、`src/server/**`、`src/shared/api.ts`、`src/shared/probes.ts`、`scripts/ui-*`、`scripts/host-smoke*`、`scripts/verify-ui.ts`、`scripts/verify-ui-host.mjs`、`test/ui-probe-assert.test.ts`、`test/ui-config-assert.test.ts`、`test/host-smoke-assert.test.ts` 任一类时，有 `DSH_UI_URL` 就跑 `verify:ui`，没有则自动跑 `pnpm run verify:ui:host`（按 worktree 推导 profile，起宿主到停宿主一步完成）；确无宿主可用时 `DSH_UI_SKIP=1` 才放行，并在 PR 描述里写明「ui-probe 未跑」及原因。服务端也算进来的原因：界面探针把 `/templates` 拦截成桩响应，只改路由/鉴权时界面全绿（0.3.0-rc.4 移除 `connection.requestRejection` 就是这样漏掉的），`host-smoke` 才直连真实路由。
- **worktree 里这条路径同样成立**：`add .` 装的就是当前 worktree 的构建产物，先 `pnpm run build` 再 `add`。profile 必须按 worktree 取名（`po-<worktree 后缀>`，例如 `po-65`），不要共用 `po-web`——共用会把上一个 worktree 的构建当成当前产物验收。跑完 `dsh plugin --profile po-<worktree 后缀> remove dsh-prompt-optimizer` 收口（不带包名会报 `ERR_PNPM_MUST_REMOVE_SOMETHING`）。
- **瞬态相位（`READY`）要先把窗口撑开再采样**：首次打开的卡片在模板清单就绪后立即自动开始（`src/client/card/use-card-run.ts` 的自动开始分支），`READY` 可能只存在几十毫秒。探针若直接打开卡片再采 `READY` 的主按钮，会拿到空数组——`verify:ui:host` 曾在真实宿主首跑时因此失败（`readyPrimaryButtons` 为 `[]`，修复提交 `190ff55`）。做法：`page.route` 拦截首次 `**/dsh-prompt-optimizer/templates` 响应并延迟约 1.5 秒再 `fulfill`，同时 `waitForSelector` 等目标锚点（如 `[data-dsh-po-card] [data-dsh-po-action="start"]`）出现，再读 `readyPrimaryButtons` 与其他相位字段。断言侧对「必采相位字段缺失/为空」判失败，而不是让空值落成跳过。
- **把「`verify:full` 全绿」当成本次工作的全部验收是错的**：`verify` 与 `verify:full` 只覆盖 `format` / `lint` / `typecheck` / `test` / `peers:check` / `build` 与门禁自检，不含真实宿主与浏览器。改过前端、服务端路由/宿主契约、验收脚本或其判定单测的推送，除 `verify:full` 外还必须跑 `verify:ui:host`（或带 `DSH_UI_URL` 的 `verify:ui`），并在 PR 描述里附上证据目录名（`.scratch/ui-probe/verify-<sha>/`）；确实无宿主可用而 `DSH_UI_SKIP=1` 放行时，在 PR 里写明「ui-probe 未跑」及原因。CI 只跑 `verify` + `probe:quality`，这条路径是真实宿主验收的唯一防线。
- `verify:ui` = `build` + `ui-optimize-probe` + `ui-probe-assert` 判定 + `ui-config-probe` + `ui-config-assert` 判定 + `host-smoke` + `host-smoke-assert` 判定。探针只负责记录证据，**退出码由断言决定**（`scripts/ui-probe-assert.ts`）：首次打开未自动开始或自动开始超过一次、三区顺序或区域头样式不统一、优化区可折叠或带交互、历史区缺失/空态不对、结果为空或结果动作行缺「复制」「替换」「继续优化」、复制/替换不一致、关闭或中止后卡片仍在、空草稿打开卡片或缺少提示语、optimize 非 200，任一成立即 1。证据写到 `.scratch/ui-probe/verify-<sha>/evidence.json`；工作树有未提交改动时目录名为 `verify-<sha>-dirty-<内容哈希前 8 位>`（哈希含 `git status --porcelain` 与相对 HEAD 的完整 diff），避免脏树证据顶着旧 HEAD 的名字被误认成当前提交的证据。
- **跨相位几何统一用相对共享锚点**：`getBoundingClientRect().top` 是视口绝对坐标，两态内容高度不同会让底部锚定的整张卡片平移（跨相位样式稳定实测：5 条 `top` 断言全正好差 90px，被误判为布局漂移）。比较前先减去 `[data-dsh-po-compare]` 的 `top`，把各节点 `top` 折算成相对 compare 顶的偏移，并固定视口与滚动位置；`left`/`width` 严格相等，折算后的 `top` 容差 ≤0.5px。做法见 `scripts/ui-optimize-probe.mjs` 的 `readCrossPhaseFrame()`。
- 设置页由 `scripts/ui-config-assert.ts` 判定（06 §11 控件形态）：配置区没渲染、字段数不是 3 个、仍出现「指定模型」或「流式输出」字段/文案/控件（含已移除的流式输出字段与 toggle 开关形态字段）、默认模板退回 `<input>`、下拉缺「用户提示词/系统提示词」分组或分组顺序与卡片不一致、下拉混入 `iterate-*`、唯一的数字字段不是数字输入框（`input[type=number]` 数不等于 1，或出现 `input[type=range]`）、`maxInputChars` 越界仍能保存、保存后没有回写输入上限，任一成立即 1。证据写到同一目录的 `config-evidence.json`。**只记录不判定等于没验**——这条断言是补上「设置页控件形态改回文本框而门禁全绿」的缺口。
- 真实宿主接口由 `scripts/host-smoke.mjs` + `scripts/host-smoke-assert.ts` 判定（纯 HTTP，不起浏览器）：未带会话访问 `/dsh-prompt-optimizer/templates` 与 `/dsh-prompt-optimizer/probe` 都应 401；用启动地址的 `?token=` 换会话 cookie 后，`/templates` 应 200 且 `templates.length > 0`（内置模板真的读得到），`/probe` 应 200 且 `webServer.register`、`connection.admit`、`llm.stream`、`agentDefaultModel.currentSelection`、`tools.register`、`schemastery.Config` 为 pass、`llmModels` 允许 fail，任一不成立即 1。证据写到同一目录的 `host-smoke-evidence.json`。**为什么需要它**：两条界面探针都会把 `/templates` 拦截成桩响应，真实路由 503 时界面照样全绿。
- 手工逐项验收仍用原命令：

```bash
node scripts/ui-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
node scripts/ui-config-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
```

- 浏览器路径按 `EDGE_PATH` → 常见 Microsoft Edge 安装位置 → Playwright 默认缓存里的 Chromium（`PLAYWRIGHT_BROWSERS_PATH` 可覆盖缓存根）解析，找不到时脚本以退出码 2 列出候选路径；换 Chrome 或缓存不在默认位置时把 `EDGE_PATH` 指向其可执行文件。
- **容器 / 无 Edge 的机器**上，只要 Playwright 缓存（如 `~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`）存在，脚本会自动发现；仍找不到时再用 `EDGE_PATH` 指定，例如 `EDGE_PATH=/root/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099`。
- 宿主文案集中在脚本顶部的 `TEXT` 表；宿主改文案后用 `--text=<键>=<值>` 覆盖，`--text=<值>` 单独覆盖「继续」。
- 证据写到 `outDir` 下的 `evidence.json`（或 `config-evidence.json`、`host-smoke-evidence.json`）与截图，只读操作，不改宿主数据。
- `ui-probe` 覆盖卡片五态、原始提示词展开、错误分支、焦点陷阱与卡片/输入区重叠；`ui-config-probe` 覆盖配置表单字段、越界拒绝与保存，其证据由 `ui-config-assert` 判定控件形态（06 §11）。

## 格式边界

- 机器裁决代码与配置的风格：`.prettierrc.json`（无分号、单引号、行宽 100、多行结构补尾逗号）、`.prettierignore` 定义扫描面。
- **两个忽略清单，改一个要同时想另一个。** `.prettierignore` 管代码与配置（它排除 `*.md` 与 `docs/`，所以 `pnpm run format` 不碰文档）；`.prettierignore.md` 只管 Markdown，且必须**自包含**——`--ignore-path` 会**替换**默认清单而不是追加，所以代码侧那几条要在它里面重抄一遍。新增一个该被两边都忽略的目录时，两个文件都得加，否则代码与文档的扫描面会分叉。
- **Markdown 走同一条门禁，但只处理改到的文件。** `pnpm run format:md` 写入、`pnpm run format:md:check` 只读校验，`format:md:check` 已并入 `verify`，所以 `pre-push` 与 CI 都会跑。参数固定两个：`--prose-wrap preserve`（段落内换行一字不动）、`--embedded-language-formatting off`（围栏内示例代码不改），忽略清单是自包含的 `.prettierignore.md`，其中排除 `docs/spec/templates/`（模板正文与 `src/server/templates.ts` 手工同步）。
- **`format:md` 默认全仓，给路径就只排这些文件**（`pnpm run format:md -- docs/spec/04-api.md`）。全仓重排是显式动作，不该是「排一下我改的文档」的副作用——2026-12-05 就因为写死的两个 glob 误改了两份无关文档。`pre-commit` 里由 `lint-staged` 直接调 `scripts/format-md.mjs`（暂存文件作为参数传入），参数只在 `FIXED_ARGS` 一处维护，两处排出同一种结果。
- 没装格式化插件的编辑器靠 `.editorconfig` 对齐（缩进、换行、去尾随空白）。
- 改格式规则的正确姿势：改 `.prettierrc.json`（Markdown 改 `scripts/format-md.mjs` 的 `FIXED_ARGS`——`format:md` 与 pre-commit 的 `lint-staged` 都从这里取参数，只有这一处）→ `pnpm run format` 或 `pnpm run format:md` → 单独的 `style:` 提交 → 把该提交在 `main` 上的 SHA 追加到 `.git-blame-ignore-revs`。
- **`.git-blame-ignore-revs` 只写 `main` 上真实存在的提交。** 本仓库 PR 只允许 squash 合并，原提交 SHA 不会进 `main`；全量格式化合并后，另开一个小 PR 把 squash SHA 写进去。
- 为什么这是一条 `CONTRIBUTING.md` 加规格、而不是 ADR：它是工具链配置的口径说明，不构成需要长期权衡的架构决定；`docs/adr/` 留给真正的架构选择（见规格 D25）。

## CI 与合入

- `.github/workflows/quality.yml` 在 push 到 `main` 与**指向 `main` 的** PR 上跑 `pnpm install --frozen-lockfile`（`HUSKY=0`，跳过钩子安装）、`node scripts/check-repo-sanity.mjs`（仓库健康检查）、`pnpm run verify`、`pnpm run probe:quality`（门禁自检），再以 `GIT_DIR`/`GIT_WORK_TREE` 指向真实仓库的环境复跑一遍 `pnpm run probe:quality`（模拟钩子环境，断言 HEAD 与工作区未变）。指向其它基线的 PR 不触发。
- `gh pr checks <n>` 报 `no checks reported on the '…' branch` 不一定是工作流配错：PR 的 base 落后 `origin/main` 且 `mergeable=CONFLICTING` 时，GitHub 根本不创建 check run。先 `gh pr view <n> --json mergeable,mergeStateStatus`，是 `CONFLICTING` 就先 rebase 到 `origin/main` 再等 check（2026-12-08 实测，绕了半小时才发现）。
- PR 合入前以 `quality` 通过为准；`main` 由人合并、只允许 squash。子代理与自动化的产出走 `dsh-*` / `feat/*` 分支 + PR，不直推 `main`（ruleset 仍允许普通快进推送，但不要这样做）。
- 检出不用 `actions/checkout`：本仓库是 SHA-256 对象格式，它先 `git init`（sha1）再 fetch，直接失败。工作流改用 `git clone --depth=1 --branch`，原因写在 `.github/workflows/quality.yml` 的注释里。

## 加依赖

- 用 `pnpm add` / `pnpm add -D`，锁定文件一并提交；不要手改 `pnpm-lock.yaml`。
- 运行时依赖要能进 `peerDependencies` 才算合理（本包发布产物只有 `dist/`）；纯工具链的包放 `devDependencies`。
- `verify` 会跑 `pnpm run peers:check`（解析 `pnpm peers check --json`），`bad`、`missing`、`conflicts` 任一非空即失败；安装时出现 peer 警告不要只当日志看。
- 新增依赖在 PR 里说明理由与体积影响。

## 目录结构

| 路径                            | 内容                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/server`                    | 服务端：HTTP 路由、优化流程、探针                                                              |
| `src/client`                    | 浏览器端：卡片、配置表单、API 封装                                                             |
| `src/shared`                    | 两端共享：事件、渲染、配置、错误                                                               |
| `test`                          | `node:test` 测试，`*.test.ts`；jsdom 环境统一走 `test/jsdom.ts`（见下）                        |
| `scripts`                       | 构建脚本、门禁自检（清单见上文「门禁脚本」表）、`format-md.mjs`、`quality-probe.mjs`、宿主探针 |
| `docs/specs`、`docs/plans`      | 为什么、怎么改                                                                                 |
| `docs/spec`                     | 编号体系的产品规格归档                                                                         |
| `docs/reviews`、`docs/analysis` | 审核记录与勘察结论                                                                             |
