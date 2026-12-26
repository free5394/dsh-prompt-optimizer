# AGENTS.md

> 面向 coding agent 的仓库规则入口：只写会改变行为且无法从代码/配置推断的内容；深度内容按需读取，未命中不读。

## 1. 定位与技术栈

- DSH 提示词优化插件：宿主服务端 + 浏览器端双入口。
- 技术栈：Node `^24.22.3 || >=26.13.1`、pnpm `12.26.0`；Windows 需 `sh.exe`。
- 需求唯一来源 `docs/spec/`；`active`（`00`–`02`）是行为契约，`reference`（`03`–`07`）随源码同步，`archival`（`08`、`09`、`templates/`）只读（`08-acceptance.md` §6 例外）；`07-security-nfr.md` §2/§4/§6 不可协商。

## 2. 命令与成功判据

- `pnpm run verify`（基线）、`pnpm run verify:full`（`verify` + 门禁自检）；判据 exit 0，步骤以 `package.json` 为准。
- 新 worktree 先 `pnpm install`；读码前 `git fetch origin && git merge --ff-only origin/main`，失败即停（不改 rebase/reset）；长期分支用 `git show origin/main:<path>`。
- 格式：`pnpm run format:changed`、`pnpm run format:md -- <files>`、`pnpm run format:all`、`pnpm run format:all:check`。
- 单测 `pnpm run test:one <file>`（如 `test/card-render.test.ts`）；门禁自检 `pnpm run probe:quality`。
- UI 验收：`pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099`（设 `DSH_UI_URL` 时可用 `pnpm run verify:ui`）；全量门禁全绿 ≠ UI 验收。命中前端/服务端契约/探针改动的推送由 `pre-push-ui-guard` 强制，缺 `DSH_UI_URL` 时自动跑宿主验收，`DSH_UI_SKIP=1` 须在 PR 写明。

## 3. 完成判据（DoD）与停机条件

- 完成 = 本次改动未引入新红、证据已记录；本次引入的红必修，既有红/flaky 记录报告、不顺手改。
- 行为/接口/错误码/配置/文案/样式变更须同 PR 同步 `docs/spec/` 对应篇与验收绑定。
- 必须停下报告：源码与 `active` 或不可协商安全约束冲突；门禁跑不了/缺依赖；需求歧义；范围外问题。
- 禁止：为变绿改无关测试、放宽断言、skip 门禁、隐藏失败。

## 4. 架构地图与边界

- 服务端：`src/server/`（路由、优化管线、模板、模型工具、宿主探针）；入口 `src/index.ts`。
- 客户端：`src/client/`（入口 `src/client/index.tsx`、卡片 `Card.tsx` + `card/`、设置页 `ConfigForm.tsx`、API/样式/文案）。
- 共享：`src/shared/`（契约类型、配置默认、错误码、渲染、SSE、码点计数、卡片状态机）。
- 测试 `test/`（node:test、`test/jsdom.ts`）；脚本 `scripts/`；模板正文以 `docs/spec/templates/` 为准，`src/server/builtin-templates.ts` 同步，`test/templates-sync.test.ts` 核对。
- 边界：`@deepseek-ai/*` 值导入须为 peer/dev 依赖并入构建 externals（`scripts/check-host-deps.mjs`）。

## 5. 约定与地雷

- `docs/dev/` 为历史归档（只增不改、非权威），不作为现行行为或需求依据。
- 文档落位：`docs/dev/{plans,reviews,analysis,retros,reports}`；命名 `[yyyyMMdd-HHmmss-SSS]-{plan|review|analysis|retro|report}-<名>.md`；写计划前读 `docs/ops/gates.md`「计划文档与开工前核对」。
- 表格中不得插 `>`（`format:md` 吞后续行）；注记置表尾（`check-spec-tables.mjs`）。
- 门禁脚本 git 须经 `scripts/check-lib.mjs` 的 `gitEnv`/`gitAt` 等包装（`gitRepoEnv` 留 `GIT_INDEX_FILE`），禁 `spawnSync('git')`；夹具放系统临时目录、失败抛错、`init` 后断言 `--show-toplevel`。
- PowerShell 5.1：读中文用 `Get-Content -Encoding UTF8`；含反引号/正则脚本放 `.scratch/` 用 Node 跑；一律 `pnpm run`/`pnpm exec`（不用 `npx`）。
- 术语取 `GLOSSARY.md`；判断类标准 `CODING_STANDARDS.md`（评审读）。

## 6. 不可逆操作闸门

- `main` 受 `protect-main` 保护：禁 force push/删除，要求线性历史，只由人类合并；自动化只走 `dsh-*`/`feat/*` + PR，不直推 `main`。
- `v*` 标签受 `protect-release-tags` 保护：禁移动/覆盖/删除。
- 推送前 `git branch --show-current`；`push` 需用户明示；有无关暂存用 `git commit --only -m ... -- <paths>`；`cherry-pick`/`rebase` 前看 `git status`。
- 需人工确认：`cherry-pick`/`rebase`/`reset`、删分支/worktree/stash、改 CI/ruleset/依赖、发版/打 tag。
- 禁止密钥入仓库或日志；不要用 `--no-verify` 绕过钩子（确有必要时在 PR/提交说明写明原因）。

## 7. Git 与 PR 工作流

- `commit-msg` 机械判定提交范围：`docs:` 不得混 `src/`/`test/`，`test:` 不得混 `docs/`/`src/`；`feat:`/`fix:` 可同提交回写规格，回放与复合主题由 `check-commit-scope.mjs` 放行。
- 钩子：pre-commit 仅处理暂存文件（`oxlint --fix` + `prettier --write`）；pre-push 依次 `check-repo-sanity` → `check-pr-divergence`（仅告警）→ `verify:full` → `pre-push-ui-guard`；未生效跑 `pnpm exec husky`。
- 合并只允许 squash；合并前 `pnpm run format:all` + `pnpm run verify:full`；PR 须过 CI `quality`。
- 评审 `/code-review`：Standards + Spec 两轴；需求文档改动并入 Spec 轴。

## 8. 按需加载索引与作用域

- 任务开始/改行为 → `docs/spec/README.md` §3、§1、§6；改 `src/client/**` → `docs/spec/06-ui.md`。
- 门禁/配置/规格/文档/格式/钩子/CI/worktree → `CONTRIBUTING.md`「门禁脚本」「提交与评审」、`docs/ops/gates.md`。
- 宿主探针/前端验证 → `docs/ops/host-probe.md`、`docs/spikes/host-contract-probes.md`。
- 议题/分诊/领域/评审 → `docs/agents/{issue-tracker,triage-labels,domain,code-review}.md`。
- 子目录 `AGENTS.md` 只写增量；冲突按 system > developer > user > 本项目 > 默认裁决，无法裁决则停下上报。
- 不复述：目录树、类名/尺寸/选择器、依赖版本清单、通用最佳实践、临时状态（分支/任务/TODO）、规格正文。
- 派发子任务：显式给本文件与命中索引并要求先读；关键边界内联，不假设继承父上下文。
- 维护：改约定/命令/门禁时同 PR 更新；每行可追溯真实失败或硬约束，删掉不改行为的不留。
