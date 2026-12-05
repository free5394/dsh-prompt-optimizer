## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。
- 合并后远端分支自动删除（`delete_branch_on_merge=true`）；本地残留用 `git branch -d`、`git worktree prune` 清理。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。

## 质量门

- 一次跑全：`pnpm run verify`（format:check → lint → typecheck → test → build）。
- `pre-commit` 只处理暂存文件（`oxlint --fix` + `prettier --write`）；`pre-push` 跑 `verify`；CI 的 `quality` job 与 `verify` 同一条命令。
- 机器裁决代码与配置的风格；Markdown 与 `docs/` 不进 Prettier。细节见 `CONTRIBUTING.md`。

## Agent skills

### Issue tracker

议题与规格记录在本仓库的 GitHub Issues，用 `gh` CLI 操作。See `docs/agents/issue-tracker.md`。

### Triage labels

分诊使用默认五角色标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份 `GLOSSARY.md`，架构决定放在 `docs/adr/`。See `docs/agents/domain.md`。
