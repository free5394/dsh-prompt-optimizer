# AGENTS.md

## 仓库现状（导航）

- 产品已进入实现阶段：实现见 `src/` 与下方「代码地图」，行为规格见 `docs/spec/`（活文档，需随代码回写），单次任务规格见 `docs/specs/`。

## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。worktree 的检出目录名就是它的分支名（`dsh-<worktree 后缀>`），直接推它，不必另起分支名。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。
- **开工前先同步再读**：worktree 的检出点停在创建时的 `main`，读代码前先 `git fetch origin && git merge --ff-only origin/main`；`--ff-only` 失败即停，不改用 rebase。细节见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」。

## 质量门

- 一次跑全：`pnpm run verify:full`（`verify` + 门禁自检），与 CI 完整序列一致；步骤内容与顺序以 `package.json` 的 `verify` 为准。worktree 首次开工先装依赖、门禁命令与 `npx` 陷阱见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」「常用命令」。
- 提交粒度：一个 commit 只做一类事——行为修复、测试补强、文档/规格分开提交；不要把互不相关的改动压进同一个提交。
- `pre-commit` 只处理暂存文件；`pre-push` 跑 `verify:full`；CI 的 `quality` job 先跑 `verify`，再跑一步门禁自检。
- 每个自检脚本各管什么、漏了会怎样：见 `CONTRIBUTING.md` 的「门禁脚本」表。改门禁、改配置、改规格前先读那张表；改 `docs/**` 前先读 `CONTRIBUTING.md` §格式边界（Markdown 只由 `format:md` 管，`prettier` 忽略文档）。
- 门禁自检：`pnpm run probe:quality` 造违规夹具逐层验证「拦得住」，CI 在 `verify` 之后跑它。
- 改过 `src/client/**` 的推送由 `pre-push` 强制 `verify:ui`（未给 `DSH_UI_URL` 时自动跑 `pnpm run verify:ui:host`，或 `DSH_UI_SKIP=1` 显式跳过并在 PR 写明）；`pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099` 一条命令完成起宿主、取 token、`build` 与探针，细节见 `CONTRIBUTING.md`「宿主界面探针」，运行时证据记录在 `docs/spikes/host-contract-probes.md`。`scripts/ui-*-probe.mjs` 是验证前端行为的唯一入口，单测与 JSDOM 不覆盖宿主集成。
- 只跑单个测试文件用 `pnpm run test:one <文件>`（如 `pnpm run test:one test/card-render.test.ts`），省去全量 `test:dot`；改完一个模块先跑它再走全量门禁。

## 代码地图

- 优化卡片：状态机 `src/shared/card.ts`（纯 reducer，事件→状态）｜渲染 `src/client/Card.tsx`（组装）与 `src/client/card/` 下的交互块（`card-view.ts` / `use-card-run.ts` / 各区块组件）｜结果操作按钮组 `src/client/ResultActions.tsx`（DONE 底部与历史组共用，复制→替换→继续优化固定顺序）｜组件冒烟 `test/card-render.test.ts`（jsdom）。`Card.tsx` 的分区与交互口径不在这里复述，见下一条。
- DONE 结果区：`src/client/card/result-actions.ts` 的 `createResultActions`（动作构造）与 `src/client/card/OptRegion.tsx`（结果区渲染与动作行：默认只读 `pre.dsh-po-textbox.dsh-po-doc-md`、「原文」视图可编辑 `textarea.dsh-po-src-edit`，右下角三动作）；样式 `styles.ts` 的 `.dsh-po-textbox` / `.dsh-po-doc-md` / `.dsh-po-src-edit` / `.dsh-po-actions--result`；文案 `locale/{zh,en}.json` 与 `docs/spec/06-ui.md` §7 同源。
- 三区区域头与正文：`src/client/card/Region.tsx` 的 `RegionHead`（箭头 / 标题 / meta 三格，三区共用）与 `Region`（可折叠外壳）；正文三区统一 `.dsh-po-textbox`（只有结果框叠加 `.dsh-po-doc-md` 取 `min-height: 160px`）；三区样式逐字段互等的断言在 `scripts/ui-probe-assert.ts`，规格见 `06-ui.md` §5。
- 版本与历史组：`src/client/card/VersionChips.tsx`（版本条）与 `src/client/card/HistoryRegion.tsx`（历史恢复区）（切版本、恢复历史组），行为规格见 `06-ui.md` §4/§7。
- 卡片交互口径：改 `Card.tsx` 或 `src/client/card/**` 前先读 `docs/spec/06-ui.md` §4/§7/§14——§14 是「继续优化模态框」的唯一来源（迭代模板只给单项下拉且禁用改选，只在 `iterate-general`；用户目录里 `mode=iterate` 的模板本期不进选项）。

## 文档落位

- 任务规格 `docs/specs/`、执行计划 `docs/plans/`、评审与勘察记录 `docs/reviews/`、`docs/analysis/`、`docs/spikes/`；文件名 `[yyyyMMdd-HHmmss-SSS]-{spec|plan|review|analysis}-<中文短名>.md`（`docs/analysis/` 也收不带时间戳的背景文档）。
- 写 `docs/plans/` 前先照 `docs/agents/plan-template.md` 的「高风险实现假设」格，用 5 分钟最小脚本探针验一遍工具可行性。
- 产品规格与架构决定走编号体系 `docs/spec/`（`00`–`11`，ADR 在 `10-adr.md`），与 `docs/specs/` 的单次任务规格只差一个字母、用途完全不同；两者互相指向，不复制正文。
- 读产品规格前先看 `docs/spec/README.md` 的「阅读顺序」，按目的选读，不要通读 12 份。
- 领域词汇用根目录 `GLOSSARY.md`；命名议题、提案、测试时用那里定义的词。
- 判断类编码与评审标准见根目录 `CODING_STANDARDS.md`（评审阶段读；能机器判定的规则不在此，见 `lint` 与 `verify`）。

## Agent skills

### Issue tracker

议题与规格记录在本仓库的 GitHub Issues，用 `gh` CLI 操作；本仓库议题一律用 `gh`，`deck_*`/本地 map 工具不适用。See `docs/agents/issue-tracker.md`。

### Triage labels

分诊使用默认五角色标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份 `GLOSSARY.md`，架构决定放在 `docs/spec/10-adr.md`（`docs/adr/` 不存在）。See `docs/agents/domain.md`。

### Code review

评审拆 Standards 轴与 Spec 轴派给只读子代理，派发模板（必读清单、diff 命令、报告格式）照抄 `docs/agents/code-review.md`，不要凭记忆拼。

### AgentTeams

多条轴并行跑一条实现任务时用 `agent_teams_*`：派单的 `inScope` 取全量 diff、修复任务不从 finding 文案推路径、不轮询状态。See `docs/agents/agent-teams.md`。
