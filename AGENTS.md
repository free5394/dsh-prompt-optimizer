# AGENTS.md

## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。
- 合并后远端分支自动删除（`delete_branch_on_merge=true`）；本地残留用 `git worktree prune` 清理。
- squash 合并后本地分支不再是 `main` 的祖先：`git branch -d` 会报 not fully merged，`git branch -D` 被安全网关拦。确认远端已合并后先 `git switch --detach origin/main`，再 `git update-ref -d refs/heads/<branch>`。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。

## 质量门

- 一次跑全：`pnpm run verify`；六步内容与顺序以 `package.json` 的 `verify` 为准。worktree 不带 `node_modules`，新开的 worktree 先 `pnpm install` 再跑门禁（细节见 `CONTRIBUTING.md`）。
- `pre-commit` 只处理暂存文件（`oxlint --fix` + `prettier --write`，Markdown 走同一套 `format:md` 参数）；`pre-push` 跑 `verify`；CI 的 `quality` job 先跑 `verify`（同一条命令、同一顺序），再跑一步门禁自检。
- `lint` 先跑 `scripts/check-lint-rules.mjs`：配置里每条规则都要写插件前缀（`eslint/eqeqeq`、`typescript/ban-ts-comment`），且插件在 `plugins` 里（`eslint` 除外）——oxlint 漏列插件时规则可见但不触发，裸规则名直接报错。`categories` 展开的规则不在自检范围。
- `lint` 再跑 `scripts/check-host-deps.mjs`：`src/` 里**值导入**的 `@deepseek-ai/*` 必须同时是 peerDependency（且非 optional）、devDependency 和 `scripts/build.mjs` 的 `SERVER_EXTERNALS` 成员。漏一处就会「缺包时悄悄跑起来」或「打包带进第二份宿主代码」。`import type`、`export type … from` 不计；内联 `import { type X }` 混写会被保守地按值导入处理。
- `lint` 再跑 `scripts/check-spec-paths.mjs`：`docs/spec/*.md` 里反引号包住的 `src/`、`test/`、`scripts/` 路径必须真实存在（含通配符与带「（未创建）」标记的行除外）。规格是活文档，实现换了分层就要回写，否则照规格找不到文件。
- 机器裁决代码与配置的风格；Markdown 也走同一道门（`format:md:check` 在 `verify` 里），参数是 `proseWrap: preserve` + 围栏内代码不动。`format:md` 默认全仓，给路径就只排这些文件。细节见 `CONTRIBUTING.md`。
- 门禁自检：`pnpm run probe:quality` 造违规夹具逐层验证「拦得住」，CI 在 `verify` 之后跑它。

## 文档落位

- 任务规格 `docs/specs/`、执行计划 `docs/plans/`、评审与勘察记录 `docs/reviews/`、`docs/analysis/`、`docs/spikes/`；文件名 `[yyyyMMdd-HHmmss-SSS]-{spec|plan|review}-<中文短名>.md`。
- 产品规格与架构决定走编号体系 `docs/spec/`（`00`–`11`，ADR 在 `10-adr.md`）；两者互相指向，不复制正文。
- 领域词汇用根目录 `GLOSSARY.md`；命名议题、提案、测试时用那里定义的词。

## Agent skills

### Issue tracker

议题与规格记录在本仓库的 GitHub Issues，用 `gh` CLI 操作。See `docs/agents/issue-tracker.md`。

### Triage labels

分诊使用默认五角色标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份 `GLOSSARY.md`，架构决定放在 `docs/spec/10-adr.md`（`docs/adr/` 不存在）。See `docs/agents/domain.md`。
