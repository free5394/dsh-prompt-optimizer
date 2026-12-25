# AGENTS.md

## 仓库现状（导航）

- 产品已进入实现阶段：实现见 `src/` 与下方「代码地图」，需求见 `docs/spec/`（唯一需求文档来源；三层权威：`active` 行为契约是权威，`reference` 实现参考随源码同步，`archival` 历史留档只读；源码与 `active` 契约冲突时停下报告由人类裁决，详见 `docs/spec/README.md` §1）。

## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。worktree 的检出目录名就是它的分支名（`dsh-<worktree 后缀>`），直接推它，不必另起分支名。
- **分支与暂存安全**：推送前先用 `git branch --show-current` 确认真实分支名（避免目录名与分支名不一致）；工作区含无关已暂存文件时，一律使用 `git commit --only -m ... -- <paths>` 拆分提交。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。
- **开工前先同步再读**：worktree 的检出点停在创建时的 `main`，读代码前先 `git fetch origin && git merge --ff-only origin/main`；`--ff-only` 失败即停，不改用 rebase。细节见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」。

## 质量门

- 一次跑全：`pnpm run verify:full`（`verify` + 门禁自检），与 CI 完整序列一致；步骤内容与顺序以 `package.json` 的 `verify` 为准。worktree 首次开工先装依赖、门禁命令与 `npx` 陷阱见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」「常用命令」。中间批次优先用 `pnpm run format:changed`；跑全量门禁前执行 `pnpm run format:all`（约 2s），避免 `verify:full` 首跑在格式化上失败。
- **规格表格注记**：不得在 Markdown 表格中间插入 `>` 引用块（`format:md` 会吞掉后续行），注记一律置表尾（由 `check-spec-tables.mjs` 守护）。
- 提交粒度：一个 commit 只做一类事——行为修复、测试补强、文档/规格分开提交；不要把互不相关的改动压进同一个提交。
- `pre-commit` 只处理暂存文件；`pre-push` 先跑 `check-repo-sanity` 再跑 `verify:full`；CI 的 `quality` job 先跑 `check-repo-sanity` 与 `verify`，再跑门禁自检，并用钩子环境（`GIT_DIR`/`GIT_WORK_TREE`）复跑一遍 `probe:quality`。
- 脚本里的 git 子进程必须经 `scripts/check-lib.mjs` 的 `gitEnv`/`gitAt`/`gitResult`/`gitOutput`/`gitQuiet` 起（默认剥掉 `GIT_*` 定位变量，`gitRepoEnv` 额外保留 `GIT_INDEX_FILE`），不得直接 `spawnSync('git')` 继承环境；夹具必须放系统临时目录、git 失败必须抛错、`init` 后必须断言 `--show-toplevel` 等于夹具目录（2026-12-21 夹具泄漏事故）。
- 每个自检脚本各管什么、漏了会怎样：见 `CONTRIBUTING.md` 的「门禁脚本」表。改门禁、改配置、改规格前先读那张表；改 `docs/**` 前先读 `docs/ops/gates.md` §格式边界（Markdown 只由 `format:md` 管，`prettier` 忽略文档）。
- 门禁自检：`pnpm run probe:quality` 造违规夹具逐层验证「拦得住」，CI 在 `verify` 之后跑它。
- 改过 `src/client/**` 的推送由 `pre-push` 强制 `verify:ui`（未给 `DSH_UI_URL` 时自动跑 `pnpm run verify:ui:host`，或 `DSH_UI_SKIP=1` 显式跳过并在 PR 写明）；`pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099` 一条命令完成起宿主、取 token、`build` 与探针，细节见 `docs/ops/host-probe.md`，运行时证据记录在 `docs/spikes/host-contract-probes.md`。`scripts/ui-*-probe.mjs` 是验证前端行为的唯一入口，单测与 JSDOM 不覆盖宿主集成。写或改这类探针前先按 `CONTRIBUTING.md`「门禁脚本」表的 `check-probe-selectors.mjs` 行核对选择器写法：定位只用 `data-dsh-po-*` 或 `#dsh-po-config-*`，不得用 `.dsh-po-*` 类名。
- 只跑单个测试文件用 `pnpm run test:one <文件>`（如 `pnpm run test:one test/card-render.test.ts`），省去全量 `test:dot`；改完一个模块先跑它再走全量门禁。

## 代码地图

- 优化卡片：状态机 `src/shared/card.ts`（纯 reducer，事件→状态）｜渲染 `src/client/Card.tsx`（组装）与 `src/client/card/` 下的交互块（`card-view.ts` / `use-card-run.ts` / 各区块组件）｜三区外壳与区域头 `src/client/card/Region.tsx`｜结果动作按钮组 `src/client/ResultActions.tsx`｜组件冒烟 `test/card-render.test.ts`（jsdom）。
- 三区视觉与结果区口径（区域头三格结构、正文容器、只读框与编辑框的差异、动作行位置）一律以 `docs/spec/`（`01-requirements.md`、`06-ui.md`）与 `src/client/` 当前实现为准；类名、尺寸、锚点清单不在本文件复述——它们随样式重构改名，写在这里会立刻过期。
- 版本与历史组：`src/client/card/VersionChips.tsx`（版本条）与 `src/client/card/HistoryRegion.tsx`（历史恢复区），行为需求见 `docs/spec/` 中 `01-requirements.md` 的 FR 条目与 `06-ui.md` 的结果区、历史区部分。
- 卡片交互口径：改 `Card.tsx` 或 `src/client/card/**` 前先读 `docs/spec/` 对应条目（`01-requirements.md` 的 FR、`02-flows.md` 的状态迁移、`06-ui.md` 的界面与继续优化部分）。
- 本节的写法约束：代码地图只写「文件 → 职责」这类**定位信息**，不写类名、字段名、选择器与具体数值；那些属于规格章节，靠上一行指过去。类名与实现细节写进代码地图的后果是：一次样式重构就会让本文件说过期的话（2026-12-21 复盘：`.dsh-po-preview--editable` 删除后仍留在本节）。

## 文档落位

- 执行计划：`docs/dev/plans/`
- 评审与勘察记录：`docs/dev/reviews/`
- 分析记录：`docs/dev/analysis/`
- 复盘记录：`docs/dev/retros/`
- 验收与测试报告：`docs/dev/reports/`
- 文件名命名规则统一为：`[yyyyMMdd-HHmmss-SSS]-{plan|review|analysis|retro|report}-<中文短名>.md`，其中 `<中文短名>` 使用简洁的中文短语概括文档主题，`{...}` 根据文档类型选择对应的英文标识。
- 写 `docs/dev/plans/` 前先照 `docs/agents/plan-template.md` 的「高风险实现假设」格，用 5 分钟最小脚本探针验一遍工具可行性。
- 行为需求在 `docs/spec/`（唯一需求文档来源；条目需求见 `01-requirements.md`，界面见 `06-ui.md`，架构决定见 `09-adr.md` 等 `00`–`09`）。
- 读需求看 `docs/spec/README.md` 的「阅读顺序」，先读 `01-requirements.md` 与 `06-ui.md`，不要通读全部。
- 领域词汇用根目录 `GLOSSARY.md`；命名议题、提案、测试时用那里定义的词。
- 判断类编码与评审标准见根目录 `CODING_STANDARDS.md`（评审阶段读；能机器判定的规则不在此，见 `lint` 与 `verify`）。

## Agent skills

### Issue tracker

议题与规格记录在本仓库的 GitHub Issues，用 `gh` CLI 操作；本仓库议题一律用 `gh`，`deck_*`/本地 map 工具不适用。See `docs/agents/issue-tracker.md`。

### Triage labels

分诊使用默认五角色标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份 `GLOSSARY.md`，架构决定放在 `docs/spec/09-adr.md`（`docs/adr/` 不存在）。See `docs/agents/domain.md`。

### Code review

评审拆 Standards 轴与 Spec 轴派给只读子代理；需要核对需求与验收是否一致时可按需加派只读核对。派发模板（必读清单、diff 命令、报告格式）照抄 `docs/agents/code-review.md`，不要凭记忆拼。

### AgentTeams

多条轴并行跑一条实现任务时用 `agent_teams_*`：派单的 `inScope` 取全量 diff、修复任务不从 finding 文案推路径、不轮询状态。See `docs/agents/agent-teams.md`。
