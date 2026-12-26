# 门禁、格式与提交细则

本文件承接从 `CONTRIBUTING.md` 拆出的低频细则，仅在改门禁、配置、格式边界、钩子或排查 CI 时按需阅读。「门禁脚本」表仍以 [CONTRIBUTING.md](../../CONTRIBUTING.md#门禁脚本) 为唯一权威，本文不复制该表。

## 门禁自检（probe:quality）

`pnpm run probe:quality` 在 `os.tmpdir()/dsh-quality-probe/<pid>/` 里造夹具（仓库之外，误落最多弄脏临时目录），逐层确认门禁真的拦得住，任何一项不合预期就退出码 1：逐项见 `scripts/quality-probe.mjs` 里的 `check(` 调用（夹具跑的是仓库自己的 `.prettierrc.json`、`.oxlintrc.json` 和继承根 `tsconfig.json` 的临时配置——验的是「配置能不能拦住问题」，不是工具自身的正确性）。

三项仍无自动证据：`test` 与 `build`（输入是本仓库的测试与源码，造必失败的断言只能证明 `node --test` 自己会红）、`pre-commit` 只改暂存文件与 `commit-msg` 是否真被挂上、CI 命令序列——后两条要真跑 git 提交，属集成行为，靠流程与 CI 现场保证。`check-commit-scope.mjs` 的判据本身有夹具覆盖（显式给暂存清单，不读环境里的 git 状态）。夹具全在系统临时目录下（仓库外、不入库；`scripts/quality-probe.mjs` 的 `git` 子进程一律经 `check-lib.mjs` 的 `gitEnv`/`gitAt` 剥掉 `GIT_*`），跑完自删。夹具隔离层另有两项自检：以诱饵仓库当 `GIT_DIR` 运行夹具，断言夹具仍落在临时目录、诱饵 HEAD 不变。

CI 在 `verify` 之后单独跑这一步，所以「门禁在 CI 上也能咬住」有证据，而不是只在本地口头确认；并再以 `GIT_DIR`/`GIT_WORK_TREE` 指向真实仓库的环境复跑一遍 `probe:quality`，断言 HEAD 与工作区未变（钩子环境端到端回归）。

## 格式边界

- 机器裁决代码与配置的风格：`.prettierrc.json`（无分号、单引号、行宽 100、多行结构补尾逗号）、`.prettierignore` 定义扫描面。
- **两个忽略清单，改一个要同时想另一个。** `.prettierignore` 管代码与配置（它排除 `*.md` 与 `docs/`，所以 `pnpm run format` 不碰文档）；`.prettierignore.md` 只管 Markdown，且必须**自包含**——`--ignore-path` 会**替换**默认清单而不是追加，所以代码侧那几条要在它里面重抄一遍。新增一个该被两边都忽略的目录时，两个文件都得加，否则代码与文档的扫描面会分叉。
- **Markdown 走同一条门禁，但只处理改到的文件。** `pnpm run format:md` 写入、`pnpm run format:md:check` 只读校验，`format:md:check` 已并入 `verify`，所以 `pre-push` 与 CI 都会跑。参数固定两个：`--prose-wrap preserve`（段落内换行一字不动）、`--embedded-language-formatting off`（围栏内示例代码不改），忽略清单是自包含的 `.prettierignore.md`，其中排除 `docs/spec/templates/`（模板正文与 `src/server/templates.ts` 手工同步）。
- **`format:md` 默认全仓，给路径就只排这些文件**（`pnpm run format:md -- docs/spec/04-api.md`）。全仓重排是显式动作，不该是「排一下我改的文档」的副作用——2026-12-05 就因为写死的两个 glob 误改了两份无关文档。`pre-commit` 里由 `lint-staged` 直接调 `scripts/format-md.mjs`（暂存文件作为参数传入），参数只在 `FIXED_ARGS` 一处维护，两处排出同一种结果。
- 没装格式化插件的编辑器靠 `.editorconfig` 对齐（缩进、换行、去尾随空白）。
- 改格式规则的正确姿势：改 `.prettierrc.json`（Markdown 改 `scripts/format-md.mjs` 的 `FIXED_ARGS`——`format:md` 与 pre-commit 的 `lint-staged` 都从这里取参数，只有这一处）→ `pnpm run format` 或 `pnpm run format:md` → 单独的 `style:` 提交。
- 为什么格式边界写在 `docs/ops/gates.md` 与规格、而不是 ADR：它是工具链配置的口径说明，不构成需要长期权衡的架构决定；`docs/adr/` 留给真正的架构选择（见规格 D25）。

## worktree 依赖与脚本陷阱

- **开工前先快进到 `origin/main`，否则读到的是旧树**：worktree 的检出点是创建那一刻的 `main`，之后 `main` 再往前走，worktree 不会自己跟上。2026-12-08 就是这样读了落后 30 个提交的 `Card.tsx`，半小时后才发现白读一遍。装依赖后、动手前先做 `git fetch origin && git merge --ff-only origin/main`。
- **`--ff-only` 失败即停**：分支上已有本地提交时它会显式失败，这时停下来确认，不要改用 `git rebase` 或 `git reset` 去凑——改写历史是另一件事，得单独决定。要让 worktree 与 `main` 脱钩（长期特性分支），就跳过这一步，改用 `git show origin/main:<path>` 读最新版本。
- **没网或不想装时**：软链一个已装好的同级 worktree 的 `node_modules`（`ln -s ../<另一个 worktree>/node_modules node_modules`）。这一步**必须**先确认 `.gitignore` 里有一行**无斜杠**的 `node_modules`——带斜杠的 `node_modules/` 只匹配目录、不匹配符号链接，一次 `git add -A` 就会把它带进索引（2026-12-20 实测，之后另用一次提交才从树里移除）。
- **一律走 `pnpm run` / `pnpm exec`，不要用 `npx`**：worktree 的上级目录里可能有别人的 `node_modules`，`npx` 会解析到错误位置（实测报 `MODULE_NOT_FOUND`）。例如格式化用 `pnpm exec prettier --write <file>`，不要用 `npx prettier`。
- **临时脚本放 `.scratch/`，不要写在仓库根**：`.scratch/` 已在 `.gitignore` 与 `.prettierignore` 里；写成 `.tmp-xxx.cjs` 这类仓库根文件时，一次忘记删除就会让 `verify:full` 的 `format:check` 直接失败（2026-12-07 实测发生过）。
- **带反引号、正则或 `$` 的脚本不要用 `node -e`。** PowerShell 会吞掉反引号，脚本报 `SyntaxError: Unterminated regexp literal`，看着像语法错、其实是引号被吃掉（2026-12-07 至少踩了两次）。写成 `.scratch/x.cjs` 再 `node .scratch/x.cjs`。
- **改文件不要用 `-replace` / `.Replace()` 拼多行串。** PowerShell 的替换串里 `` `r`n `` 不一定被解释，`-replace` 还按正则会误伤元字符；用 `.Replace()` 时缩进与行尾只要差一个字符就静默不命中，看起来「改了但没生效」。要改源码或夹具，优先用编辑器的定点替换；批量实验写成 `.scratch/x.cjs` 用 Node 读写，一次 `.scratch/x.cjs` 调用内完成「改 → 跑 → 还原」，别拆成多次 shell 调用（中间态被下次调用覆盖时很难查）。
- **不要按行号切片改代码。** `Select-String` 的 `LineNumber` 是 1-based、数组索引是 0-based，差一位就删错行；再把整段 `Set-Content` 写回去，缩进与尾随换行也一并变形。2026-12-08 实测三次误删，其中一次删掉了组件的收尾标签与括号，靠 `test:one` 才暴露。改源码一律 read 定位 + 定点替换；要整段重写就先 read 全文，别从切片结果拼。
- **含无关已暂存文件时的重放安全。** 跨分支 `cherry-pick`/`rebase` 优先在独立 worktree 执行；同工作区操作时先 `git stash push --staged`，并确认重放序列完全结束（无进行中状态）后再 `git stash pop --index`。严禁在存在 `A` 暂存新文件的同一工作区执行 `git cherry-pick --abort`（会把该新文件从暂存区与磁盘清掉，2026-12-25 实测靠 `git fsck` 从 dangling stash 对象 `eec5adc` 找回）。
- **PowerShell 5.1 管道会注入 UTF-8 BOM。** 通过管道把 commit SHA 等文本喂给 `git log --stdin` 等原生命令时，首行会被注入 `\ufeff` 导致 `fatal: bad revision`；改用 Node `execFileSync` 的 `input` 选项或临时文件传参。
- **`Get-Content` 读中文文件必须带 `-Encoding UTF8`。** Windows PowerShell 5.1 默认按系统 ANSI 代码页读取，统计行数或匹配中文会失真（如将 `AGENTS.md` 56 行错算为 19 行）；改用 `Get-Content -Encoding UTF8`、`node` 或 `git diff --numstat`。

## 计划文档与开工前核对

写计划前与执行计划（`/implement <plan>` 开工）前，按下面两个阶段核对。

### 写新计划

建议正文骨架：

- 目标与验收判据（可复现命令或观察结果）
- 基线 commit SHA（供开工前核对漂移）
- 改动文件清单与切片顺序
- 高风险实现假设（下方机检块，必填）

不验证就可能让整轮白做的实现假设，逐条用最小脚本在 5 分钟内验一次，再落笔。**这一格是机检的**：`scripts/check-plan-probes.mjs` 会扫本分支新增的 `docs/dev/plans/*.md`，缺块直接判失败。二选一：

- 确无高风险假设 → 直接写 `<!-- risk-probe: none -->`（不附表格）
- 有假设 → 写 `<!-- risk-probe: table -->`，紧跟下面那张四列表，**每行四列都要填、不留「【待填】」**

| 假设     | 最小验证脚本 | 实测结果 | 计划是否改道 |
| -------- | ------------ | -------- | ------------ |
| 【待填】 | 【待填】     | 【待填】 | 【待填】     |

- 「假设」只写工具、API 或宿主能力能不能按预期工作这类会改变方案的事实。
- 「最小验证脚本」写可复现的命令或路径；「实测结果」写看到的事实（能/不能、报错、耗时）。
- 计划若涉及 `scripts/ui-*-probe.mjs` 或选择器写法，最小验证脚本固定加 `node scripts/check-probe-selectors.mjs`，实测结果按退出码填写。

例（2026-12-16 跨相位样式稳定）：计划 D9 原写 `page.route` 的 `fulfill` 可以流式返回，实施时才改用 `page.addInitScript` 包 `fetch` 做分块 SSE mock。落笔前花 5 分钟跑一个最小脚本，当场就能发现这条假设不成立。

### 开工前核对（执行 `/implement <plan>` 时）

1. **先同步主线**：按 `AGENTS.md`「命令与成功判据」快进到 `origin/main`（`git fetch origin && git merge --ff-only origin/main`，失败即停，细节见本文「worktree 依赖与脚本陷阱」）。
2. **计划基线 ≠ 当前主线时做只读差异化核对**：`git diff <计划基线>..HEAD --stat`，并核对计划里写到的配置键、字段数、路由等结构化事实是否仍成立。基线就是计划文首写明的 commit，不在当前 `main` 历史上时尤其要核。
3. **不再适用的条目先显式标注再开工**：由执行者在原计划条目旁改记为「已不适用（原因）」并列明落空字段或测试，在交付说明中汇总全部已不适用条目；牵涉 `active` 行为契约变更时先停下交人类确认。
4. **先跑对应结构化自检**：涉及配置键一致性时跑 `node scripts/check-spec-config.mjs`；涉及探针或选择器写法时按上节口径加跑 `node scripts/check-probe-selectors.mjs`。

例（2026-12-23 页面重设计）：计划写于 `a82f6ae`（4 个配置字段 + `stream` 开关），分支合入 #104 后只剩 3 个字段，计划 B5、E 表 `role=switch` 断言与对应单测整体落空，靠执行者临场判断跳过——计划与实现因此永久不一致。

## jsdom 测试的 DOM 全局

`react-dom` 在**模块求值那一刻**就判定 `canUseDOM`；判定失败会退回 IE9 的 `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用 jsdom 不提供的 `attachEvent`/`detachEvent`，每次输入都往 stderr 刷 `TypeError`。

测试命令都用 `--import ./test/jsdom.ts` 预加载 `test/jsdom.ts`：它在任何测试文件之前执行，把 `window`、`document` 与常用构造函数装到全局，顺序问题不存在。`test/jsdom.ts` 同时被测试文件当句柄导入（`import { dom } from './jsdom.ts'`），预加载已执行过时那次导入是 no-op；保留它可让直接 `node --test test/x.test.ts` 也能拿到 DOM。

不要改成「靠 import 声明顺序」：顺序被打乱后测试**仍然全绿**，只是噪音回来，而 `verify` 只跑 dot reporter 会把噪音吞掉——退化不可见。

## 测试报告与失败排查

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

验证测试区分度（回退新增分支后用例应转红）用 `node scripts/mutate.mjs --file <path> --find <原文> --replace <新文> --cmd <命令>`：字面量替换未命中直接失败不跑 `--cmd`，`--cmd` 退出 0 记为「变异未被抓住」并以 1 退出，无论成败都还原文件。用法与限制见 `scripts/mutate.mjs` 头注，判断口径见 `CODING_STANDARDS.md`「测试区分度」。

## 提交钩子细则

**pre-commit** 只处理暂存文件（`lint-staged.config.mjs`）：先 `oxlint --fix` 修可修项，再 `prettier --write` 收口格式，改好的内容会被重新暂存。

- 纯格式问题：自动修好，提交继续。
- 语义类问题（如 `eqeqeq` 的 `==`、`no-var`）：不可自动修，直接拦下并打印位置；手动改完重新 `git add` 再 `git commit`。
- 钩子未生效（`git config --get core.hooksPath` 为空）：跑一次 `pnpm exec husky`。

**commit-msg** 判「一个提交一类事」的路径类别（`scripts/check-commit-scope.mjs`）：`docs` 类提交不得含 `test/**`、`src/**`，`test` 类不得含 `docs/**`、`src/**`。`feat`/`fix`/`refactor` 不约束——规格回写与源码同提交是本仓库常态；`Merge`/`Revert`/`fixup!`/`squash!` 与复合类主题（`docs(spec)+chore(gate):`）放行。

- `rebase`/`cherry-pick`/`revert`/`am` 回放复用既有提交信息、钩子照跑，脚本在检出进行中的回放状态时直接放行：历史里已有混类提交（`docs(spec)` 夹带一行测试断言），对回放重判会凭空拦住 rebase。
- 判定用 `git rev-parse --git-path <marker>`，**不要拼 `.git/<marker>`**：worktree 里 `.git` 是文件，拼出来的路径永远不存在（实测据此误判「rebase 状态消失」）。残留的 `rebase-merge/` 用 `git rebase --quit` 清理，别手删。
- `rebase --continue` 每次落提交都要跑 `pre-commit`，可能卡数十秒：命令超时就把超时放大，不要 kill——被打断后 HEAD 会停在半途、`rebase-merge/` 留在 git dir 里。

**pre-push** 先跑 `node scripts/check-repo-sanity.mjs`（仓库健康 fail-fast：不是工作区、`core.bare=true`、本地 `user.name=probe` 直接拒绝），再跑 `pnpm run verify:full`（门禁 + 门禁自检），任一环节失败就不推送。

纯文档分支且紧接着要 push 时，本地中间检查优先只跑 `pnpm run format:md:check` 与相关 `check-*.mjs`，将全量 `verify:full` 留给 `pre-push` 一次完成（`pre-push` 与 CI 仍保持全量不变）。

三个钩子入口都会先 `unset GIT_DIR GIT_WORK_TREE …` 清掉 git 传给钩子的定位变量：worktree 推送时 `GIT_DIR` 会压过 `cwd`，子进程里的 git 会越过临时目录命中真实仓库（2026-12-21 夹具泄漏事故）。`pre-commit`/`commit-msg` 保留 `GIT_INDEX_FILE`——`git commit -- <paths>` 的暂存清单在临时索引里；`pre-push` 连它一起清。

不要用 `--no-verify` 绕过；确有必要时先在 PR 或提交说明里讲清原因。

### 钩子安装会改一处 Git 配置

`package.json` 的 `"prepare": "husky"` 会把**仓库级** `core.hooksPath` 指向 `.husky/_`。这是本仓库唯一会动 Git 配置的地方，且只影响当前克隆：

- 不想装：`HUSKY=0 pnpm install`（CI 就是这么跑的）。
- 想撤掉：`git config --unset core.hooksPath`；再从 `package.json` 删掉 `"prepare": "husky"`，最后删 `.husky/`。三步顺序反过来会留下失效的钩子路径。
- 副作用披露与回滚方式写在规格 D16，此处是最短操作版。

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

**为什么 devDependencies 里有宿主包**：`@deepseek-ai/dsh-tools` 运行时需要一组宿主 peer（`dsh-llm`、`dsh-agent`、`dsh-session`、`dsh-scope`、`dsh-system-prompt`、`dsh-user-approval`、`cordis`）。这些包由宿主在运行时解析，插件本身不打包它们；但测试要 `import` 插件入口（如 `test/probe-routes.test.ts`）时，Node 没有宿主 loader，只能靠 devDependencies 把它们装齐。它们是**测试用依赖**，不改变插件的 peer 声明。宿主侧的解析链路（为什么 profile 的 `node_modules` 里没有这些包、插件却 import 得到）见 `docs/dev/analysis/dsh-plugin-api.md` §1.1。
