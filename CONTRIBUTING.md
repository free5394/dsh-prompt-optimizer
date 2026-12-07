# 贡献指南

面向人类开发者的入口。规格写在 `docs/specs/`，实施计划写在 `docs/plans/`，工程规范由 `AGENTS.md` 统一约束。

## 环境要求

| 项   | 要求                                                             |
| ---- | ---------------------------------------------------------------- |
| Node | ≥ 24.9.0（见 `package.json` 的 `engines`）                       |
| pnpm | `12.26.0`（见 `packageManager`，建议用 corepack 对齐）           |
| 系统 | Windows 需 Git for Windows 提供的 `sh.exe`（husky 钩子靠它执行） |

**为什么 devDependencies 里有宿主包**：`@deepseek-ai/dsh-tools` 运行时需要一组宿主 peer（`dsh-llm`、`dsh-agent`、`dsh-session`、`dsh-scope`、`dsh-system-prompt`、`dsh-user-approval`、`cordis`）。这些包由宿主在运行时解析，插件本身不打包它们；但测试要 `import` 插件入口（如 `test/probe-routes.test.ts`）时，Node 没有宿主 loader，只能靠 devDependencies 把它们装齐。它们是**测试用依赖**，不改变插件的 peer 声明。宿主侧的解析链路（为什么 profile 的 `node_modules` 里没有这些包、插件却 import 得到）见 `docs/analysis/dsh-plugin-api.md` §1.1。

### 在 worktree 里开工前先装依赖

`git worktree add` 只复制被跟踪的文件，**不带 `node_modules`**。新开的 worktree 里直接跑 `pnpm run verify` 会从 `format:check` 一路报缺包，或者更糟——`oxlint`、`tsc` 通过 `npx` 临时下载了别的版本，报出一堆与仓库无关的错。第一步永远是：

```sh
pnpm install
```

装完再跑门禁。同理，worktree 里也不共享 `.scratch/`、`dist/`、`.husky/_`（钩子由 `pnpm install` 的 `prepare` 重新生成）。

装好后一律走 `pnpm run` / `pnpm exec`，不要用 `npx`：worktree 的上级目录里可能有别人的 `node_modules`，`npx` 会解析到错误位置（实测报 `MODULE_NOT_FOUND`）。例如格式化用 `pnpm exec prettier --write <file>`，不要用 `npx prettier`。

**临时脚本放 `.scratch/`，不要写在仓库根。** `.scratch/` 已在 `.gitignore` 与 `.prettierignore` 里；写成 `.tmp-xxx.cjs` 这类仓库根文件时，一次忘记删除就会让 `verify:full` 的 `format:check` 直接失败（2026-12-07 实测发生过）。

## 常用命令

| 命令                       | 作用                                                                                                                                     | 量级     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `pnpm run verify`          | 一次跑完全部门禁（六步，定义见 `package.json`）                                                                                          | 约 6 s   |
| `pnpm run verify:full`     | `verify` + 门禁自检，与 CI 的完整序列一致                                                                                                | 约 9 s   |
| `pnpm run format`          | 全量格式化（按 `.prettierignore` 限定范围）                                                                                              | 约 1 s   |
| `pnpm run format:check`    | 只检查不修改，CI 与 `verify` 用的就是它                                                                                                  | 约 1.5 s |
| `pnpm run format:md`       | 排版 Markdown；给路径只排这些文件，不给则全仓                                                                                            | 约 1 s   |
| `pnpm run format:md:check` | 只读校验 Markdown 排版，已并入 `verify`                                                                                                  | 约 1 s   |
| `pnpm run lint`            | 9 条自检（规则、宿主包、规格路径、规格配置项、规格状态模型、规格错误码、样式缩进、文案键、文档计数）+ oxlint（`src`、`test`、`scripts`） | 约 1 s   |
| `pnpm run probe:quality`   | 门禁自检：造违规夹具逐层验证「拦得住」                                                                                                   | 约 3 s   |
| `pnpm run typecheck`       | `tsc --noEmit`                                                                                                                           | 约 1 s   |
| `pnpm test`                | `node --test` 跑 `test/*.test.ts`，只打进度点（失败仍打印完整断言）                                                                      | 约 0.8 s |
| `pnpm run test:list`       | 同上，逐条列用例名（排查单个失败时用）                                                                                                   | 约 0.8 s |
| `pnpm run test:one <file>` | 只跑指定测试文件，例如 `pnpm run test:one test/card.test.ts`                                                                             | 约 0.3 s |
| `pnpm run test:dot`        | 同上，只打进度点；失败仍打印完整断言与位置                                                                                               | 约 0.8 s |
| `pnpm run build`           | `dist/index.js` 与 `dist/client.js`                                                                                                      | 约 1.9 s |

`pnpm run verify` 是唯一需要记住的基线命令：本地钩子、CI 与人工验收都以它为基础。六步的顺序以 `package.json` 里 `verify` 的定义为准（本文与 `AGENTS.md` 只做摘要，改顺序请只改 `package.json`，避免多处漂移）。`pre-push` 跑 `verify:full`（`verify` + 门禁自检），与 CI 完整序列一致。

`verify` 里的测试用 `test:dot`：通过时只输出进度点，失败时仍打印完整断言与位置。`pnpm test` 与它同参数（同为 dot reporter），想逐条看用例名用 `pnpm run test:list`；只想跑一个文件用 `pnpm run test:one test/<name>.test.ts`（不要直接 `node --test`：`.ts` 里的 JSON 导入会报 `ERR_IMPORT_ATTRIBUTE_MISSING`，`.tsx` 还会报 `ERR_UNKNOWN_FILE_EXTENSION`）。三条命令都带 `--test-timeout=30000`：挂死的用例会在 30 秒后变成一条明确的失败，而不是拖到十几分钟再抛 `RangeError`。

`verify:full` 在 `verify` 之后追加 `probe:quality`，与 CI 的完整序列一致；改过门禁脚本或 `.oxlintrc.json` 时必须跑它，否则「检查器自己失效」不会被发现。

### jsdom 测试的 DOM 全局

`react-dom` 在**模块求值那一刻**就判定 `canUseDOM`；判定失败会退回 IE9 的 `propertychange` polyfill 分支，在 `focusin`/`focusout` 上调用 jsdom 不提供的 `attachEvent`/`detachEvent`，每次输入都往 stderr 刷 `TypeError`。

三条测试命令都用 `--import ./test/jsdom.ts` 预加载 `test/jsdom.ts`：它在任何测试文件之前执行，把 `window`、`document` 与常用构造函数装到全局，顺序问题不存在。`test/jsdom.ts` 同时被测试文件当句柄导入（`import { dom } from './jsdom.ts'`），预加载已执行过时那次导入是 no-op；保留它可让直接 `node --test test/x.test.ts` 也能拿到 DOM。

不要改成「靠 import 声明顺序」：顺序被打乱后测试**仍然全绿**，只是噪音回来，而 `verify` 只跑 dot reporter 会把噪音吞掉——退化不可见。

## 提交时会发生什么

**pre-commit** 只处理暂存文件（`lint-staged.config.mjs`）：先 `oxlint --fix` 修可修项，再 `prettier --write` 收口格式，改好的内容会被重新暂存。

- 纯格式问题：自动修好，提交继续。
- 语义类问题（如 `eqeqeq` 的 `==`、`no-var`）：不可自动修，直接拦下并打印位置；手动改完重新 `git add` 再 `git commit`。
- 钩子未生效（`git config --get core.hooksPath` 为空）：跑一次 `pnpm exec husky`。

**pre-push** 跑 `pnpm run verify:full`（门禁 + 门禁自检），任一环节失败就不推送。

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

代码评审（`/code-review`）分 Standards 与 Spec 两轴。判断类标准（含测试区分度）集中在根目录 `CODING_STANDARDS.md`；机器可判定的部分由 `lint` 与 `verify` 覆盖，不在那里重复。

## 门禁脚本

`pnpm run lint` 串起 9 个自检脚本，各有各的失败模式：

| 脚本                        | 管什么                                                                                                                                           | 漏了会怎样                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `check-lint-rules.mjs`      | 配置里每条规则都要写插件前缀（`eslint/eqeqeq`），且插件在 `plugins` 里（`eslint` 除外）                                                          | oxlint 漏列插件时规则可见但不触发；裸规则名直接报错。`categories` 展开的规则不在自检范围                        |
| `check-host-deps.mjs`       | `src/` 里**值导入**的 `@deepseek-ai/*` 必须同时是 peerDependency（非 optional）、devDependency 和 `scripts/build.mjs` 的 `SERVER_EXTERNALS` 成员 | 「缺包时悄悄跑起来」或「打包带进第二份宿主代码」。`import type` 不计；内联 `import { type X }` 混写按值导入处理 |
| `check-spec-paths.mjs`      | `docs/spec/*.md` 里反引号包住的 `src/`、`test/`、`scripts/` 路径必须存在                                                                         | 规格是活文档，实现换了分层没回写就找不到文件。「（未创建）」只放过紧邻的那一个路径；标记过期会报错要求移除      |
| `check-spec-config.mjs`     | `03-data-model.md` §1、`01-requirements.md` FR-24、`06-ui.md` §11 的配置键集合 == `src/shared/config.ts` 的 `CONFIG_KEYS`                        | 改配置项漏回写三处规格（#49 移除 `autoStart` 后的漂移靠人工才发现）                                             |
| `check-spec-card-state.mjs` | `03-data-model.md` §2 的 `CardState`/`PendingRun`/`DraftSnapshot` 字段集与 `CardPhase` 字面量 == `src/shared/card.ts`                            | 状态模型字段漂移，规格读起来像另一套实现                                                                        |
| `check-spec-errors.mjs`     | `ERROR_CODES` 项数 == `03` §5、`04` §6 表行数，并与 `00` S-09 / `01` FR-27 / `09` T-19 的「N 个错误码」一致                                      | 三处口径互斥（曾有「六类/7 码」并存）                                                                           |
| `check-styles-indent.mjs`   | `src/client/styles.ts` 的 `STYLES` 模板字符串只允许 0/2 空格缩进                                                                                 | Prettier 与 `.editorconfig` 都不进模板字符串，缩进没人管                                                        |
| `check-locale-keys.mjs`     | `locale/zh.json` 每个键登记进 `06-ui.md`、中英成对、§7 表中英文案与词典逐字一致                                                                  | 键在文案写错，或退役键借 pending 名义留在规格里                                                                 |
| `check-docs-counts.mjs`     | 本文与 `AGENTS.md` 写的自检条数、探针项数、`verify` 步数 == `package.json` 与 `scripts/quality-probe.mjs` 的实际值                               | 手写计数漂移，只能靠人眼发现                                                                                    |

## 门禁自检

`pnpm run probe:quality` 在 `.scratch/quality-probe/<pid>/` 里造夹具，逐层确认门禁真的拦得住，43 项里任何一项不合预期就退出码 1：已格式化文件放行、未格式化文件被拦、`a == b` 被 `eqeqeq` 拦、`let` 被自动改成 `const`、正确类型被放行、类型错误被项目 `tsconfig` 拦、插件没加载的规则被自检拦、真实配置不被误判、`STYLES` 的 2 空格缩进放行、4 空格缩进被拦、文案键登记齐全时放行、未登记的新键被拦、文档独有且不在白名单的新键被拦、键对但文案正文不一致被拦、键与文案正文都一致时放行、文档计数一致时放行、自检条数与 lint 链不符被拦、探针项数不符被拦、verify 步数不符被拦、漏进 `SERVER_EXTERNALS` 的宿主包被拦、值导入却标 optional peer 的宿主包被拦、一致声明被放行、真实仓库被放行、值再导出漏进 `SERVER_EXTERNALS` 被拦、仅类型再导出被放行、规格点名的源码路径不存在被拦、真实规格不被误判、规格配置项与 `CONFIG_KEYS` 不一致被拦、规格配置项一致时真实仓库放行、at-rule 块内行跳过且块外仍检查（含字符串里的花括号不干扰深度）、有生效规则却缺 `plugins` 被拦、宿主包子路径声明齐全被放行、子路径缺 peer 被拦、`#L` 行号后缀可剥、「（未创建）」只放过紧邻路径、行号后缀与免检标记的粒度、带「（未创建）」标记却文件已存在会被拦、标记仍在且文件确实不存在则放行。夹具跑的是仓库自己的 `.prettierrc.json`、`.oxlintrc.json` 和继承根 `tsconfig.json` 的临时配置——验的是「配置能不能拦住问题」，不是工具自身的正确性。

三项仍无自动证据：`test` 与 `build`（输入是本仓库的测试与源码，造必失败的断言只能证明 `node --test` 自己会红）、`pre-commit` 只改暂存文件、CI 命令序列——后两条要真跑 git 提交，属集成行为，靠流程与 CI 现场保证。夹具全在 `.scratch/` 下（不入库；`.prettierignore` 忽略该目录，脚本用空的 `--ignore-path` 绕开），跑完自删。

CI 在 `verify` 之后单独跑这一步，所以「门禁在 CI 上也能咬住」有证据，而不是只在本地口头确认。

## 宿主界面探针

`scripts/ui-*.mjs` 用本机浏览器打开真实宿主页面做手工验收，不进发布产物，也不进 `verify`：

```bash
node scripts/ui-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
node scripts/ui-config-probe.mjs http://127.0.0.1:3080 .scratch/ui-probe
```

- 浏览器路径按 `EDGE_PATH` → 常见 Microsoft Edge 安装位置解析，找不到时脚本以退出码 2 列出候选路径；换 Chrome 时把 `EDGE_PATH` 指向其可执行文件。
- 宿主文案集中在脚本顶部的 `TEXT` 表；宿主改文案后用 `--text=<键>=<值>` 覆盖，`--text=<值>` 单独覆盖「继续」。
- 证据写到 `outDir` 下的 `evidence.json`（或 `config-evidence.json`）与截图，只读操作，不改宿主数据。
- `ui-probe` 覆盖卡片五态、原始提示词展开、错误分支、焦点陷阱与卡片/输入区重叠；`ui-config-probe` 覆盖配置表单字段、越界拒绝与保存。

## 格式边界

- 机器裁决代码与配置的风格：`.prettierrc.json`（无分号、单引号、行宽 100、多行结构补尾逗号）、`.prettierignore` 定义扫描面。
- **Markdown 走同一条门禁，但只处理改到的文件。** `pnpm run format:md` 写入、`pnpm run format:md:check` 只读校验，`format:md:check` 已并入 `verify`，所以 `pre-push` 与 CI 都会跑。参数固定两个：`--prose-wrap preserve`（段落内换行一字不动）、`--embedded-language-formatting off`（围栏内示例代码不改），忽略清单是自包含的 `.prettierignore.md`，其中排除 `docs/spec/templates/`（模板正文与 `src/server/templates.ts` 手工同步）。
- **`format:md` 默认全仓，给路径就只排这些文件**（`pnpm run format:md -- docs/spec/04-api.md`）。全仓重排是显式动作，不该是「排一下我改的文档」的副作用——2026-12-05 就因为写死的两个 glob 误改了两份无关文档。`pre-commit` 里由 `lint-staged` 直接调 `scripts/format-md.mjs`（暂存文件作为参数传入），参数只在 `FIXED_ARGS` 一处维护，两处排出同一种结果。
- 没装格式化插件的编辑器靠 `.editorconfig` 对齐（缩进、换行、去尾随空白）。
- 改格式规则的正确姿势：改 `.prettierrc.json`（Markdown 改 `scripts/format-md.mjs` 的 `FIXED_ARGS`——`format:md` 与 pre-commit 的 `lint-staged` 都从这里取参数，只有这一处）→ `pnpm run format` 或 `pnpm run format:md` → 单独的 `style:` 提交 → 把该提交在 `main` 上的 SHA 追加到 `.git-blame-ignore-revs`。
- **`.git-blame-ignore-revs` 只写 `main` 上真实存在的提交。** 本仓库 PR 只允许 squash 合并，原提交 SHA 不会进 `main`；全量格式化合并后，另开一个小 PR 把 squash SHA 写进去。
- 为什么这是一条 `CONTRIBUTING.md` 加规格、而不是 ADR：它是工具链配置的口径说明，不构成需要长期权衡的架构决定；`docs/adr/` 留给真正的架构选择（见规格 D25）。

## CI 与合入

- `.github/workflows/quality.yml` 在 push 到 `main` 与**指向 `main` 的** PR 上跑 `pnpm install --frozen-lockfile`、`pnpm run verify`、`pnpm run probe:quality`（`HUSKY=0`，跳过钩子安装）。指向其它基线的 PR 不触发。
- PR 合入前以 `quality` 通过为准；`main` 由人合并、只允许 squash。子代理与自动化的产出走 `dsh-*` / `feat/*` 分支 + PR，不直推 `main`（ruleset 仍允许普通快进推送，但不要这样做）。
- 检出不用 `actions/checkout`：本仓库是 SHA-256 对象格式，它先 `git init`（sha1）再 fetch，直接失败。工作流改用 `git clone --depth=1 --branch`，原因写在 `.github/workflows/quality.yml` 的注释里。

## 加依赖

- 用 `pnpm add` / `pnpm add -D`，锁定文件一并提交；不要手改 `pnpm-lock.yaml`。
- 运行时依赖要能进 `peerDependencies` 才算合理（本包发布产物只有 `dist/`）；纯工具链的包放 `devDependencies`。
- 新增依赖在 PR 里说明理由与体积影响。

## 目录结构

| 路径                            | 内容                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server`                    | 服务端：HTTP 路由、优化流程、探针                                                                                                                                                                                                                                                                       |
| `src/client`                    | 浏览器端：卡片、配置表单、API 封装                                                                                                                                                                                                                                                                      |
| `src/shared`                    | 两端共享：事件、渲染、配置、错误                                                                                                                                                                                                                                                                        |
| `test`                          | `node:test` 测试，`*.test.ts`；jsdom 环境统一走 `test/jsdom.ts`（见下）                                                                                                                                                                                                                                 |
| `scripts`                       | 构建脚本、门禁自检（`check-lint-rules.mjs`、`check-host-deps.mjs`、`check-spec-paths.mjs`、`check-spec-config.mjs`、`check-spec-card-state.mjs`、`check-spec-errors.mjs`、`check-styles-indent.mjs`、`check-locale-keys.mjs`、`check-docs-counts.mjs`、`format-md.mjs`、`quality-probe.mjs`）、宿主探针 |
| `docs/specs`、`docs/plans`      | 为什么、怎么改                                                                                                                                                                                                                                                                                          |
| `docs/spec`                     | 编号体系的产品规格归档                                                                                                                                                                                                                                                                                  |
| `docs/reviews`、`docs/analysis` | 审核记录与勘察结论                                                                                                                                                                                                                                                                                      |
