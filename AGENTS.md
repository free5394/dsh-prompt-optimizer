# AGENTS.md

## 仓库现状（导航）

- 本仓库是 DeepSeek Harness（DSH）的提示词优化插件（服务端 + 浏览器端）：用户与安装入口见 `README.md`，环境、命令与门禁脚本见 `CONTRIBUTING.md`；实现见 `src/` 与下方「代码地图」。
- 唯一需求文档来源见 `docs/spec/`：阅读顺序先看 `docs/spec/README.md` 的「阅读顺序」，优先 `01-requirements.md` 与 `06-ui.md`；历史决策与理由见 `09-adr.md`。
- 三层权威：`active` 行为契约是权威，`reference` 实现参考随源码同步，`archival` 历史留档只读；源码与 `active` 契约冲突时停下报告由人类裁决。`docs/spec/07-security-nfr.md` §2、§4、§6 的不可协商安全约束与 `active` 同等裁决（详见 `docs/spec/README.md` §1）。

## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。
- **分支与暂存安全**：推送前先用 `git branch --show-current` 确认真实分支名（避免目录名与分支名不一致）；工作区含无关已暂存文件时，一律使用 `git commit --only -m ... -- <paths>` 拆分提交，重放（`cherry-pick`/`rebase`）前先看 `git status`（隔离做法见 `docs/ops/gates.md`「worktree 依赖与脚本陷阱」）。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。
- **开工前先同步再读**：worktree 的检出点停在创建时的 `main`，读代码前先 `git fetch origin && git merge --ff-only origin/main`；`--ff-only` 失败即停，不改用 rebase。若关联 PR 已合并，基于 `origin/main` 新建分支再继续。细节见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」。

## 质量门

- 一次跑全：`pnpm run verify:full`（`verify` + 门禁自检），与 CI 完整序列一致；步骤内容与顺序以 `package.json` 的 `verify` 为准。中间批次优先用 `pnpm run format:changed`；跑全量门禁前执行 `pnpm run format:all`，避免首跑在格式化上失败。
- **规格表格注记**：不得在 Markdown 表格中间插入 `>` 引用块（`format:md` 会吞掉后续行），注记一律置表尾（由 `check-spec-tables.mjs` 守护）。
- 提交粒度：一个 commit 只做一类事——行为修复、测试补强、文档/规格分开提交。
- 钩子与 CI 完整序列见 `.husky/` 与 `.github/workflows/`；CI 会额外以钩子环境（`GIT_DIR`/`GIT_WORK_TREE`）复跑 `probe:quality`。
- 脚本里的 git 子进程必须经 `scripts/check-lib.mjs` 的 `gitEnv`/`gitAt`/`gitResult`/`gitOutput`/`gitQuiet` 起（默认剥掉 `GIT_*`，`gitRepoEnv` 保留 `GIT_INDEX_FILE`），不得直接 `spawnSync('git')` 继承环境；夹具放系统临时目录、git 失败必须抛错、`init` 后断言 `--show-toplevel` 等于夹具目录（2026-12-21 夹具泄漏事故）。
- 门禁脚本职责、worktree 依赖、`npx` 陷阱与常用命令见 `CONTRIBUTING.md`（改门禁、配置、规格前先读「门禁脚本」表）；改 `docs/**` 前先读 `docs/ops/gates.md` §格式边界（Markdown 只由 `format:md` 管，`prettier` 忽略文档）。
- 门禁自检：`pnpm run probe:quality` 造违规夹具逐层验证「拦得住」，CI 在 `verify` 之后跑它。
- 改过前端、服务端契约、验收脚本或显式探针断言测试的推送由 `pre-push` 强制 `verify:ui`（触发范围以 `scripts/pre-push-ui-guard.ts` 为准；未给 `DSH_UI_URL` 时自动跑 `pnpm run verify:ui:host`，或 `DSH_UI_SKIP=1` 显式跳过并在 PR 写明）；`pnpm run verify:ui:host -- --profile po-<worktree 后缀> --port 3099` 一条命令完成起宿主、取 token、`build` 与探针，细节见 `docs/ops/host-probe.md`，运行时证据记录在 `docs/spikes/host-contract-probes.md`。`scripts/ui-*-probe.mjs` 是验证前端行为的唯一入口，单测与 JSDOM 不覆盖宿主集成。写或改这类探针前先按 `CONTRIBUTING.md`「门禁脚本」表的 `check-probe-selectors.mjs` 行核对选择器写法。
- 只跑单个测试文件用 `pnpm run test:one <文件>`（如 `pnpm run test:one test/card-render.test.ts`），省去全量 `test:dot`；改完一个模块先跑它再走全量门禁。

## 代码地图

仅列「文件 → 职责」定位信息，具体类名、字段、选择器与数值见 `docs/spec/`。

- 入口：服务端 `src/index.ts`（配置 schema、业务路由、探针路由与模型工具注册）｜配置 schema `src/server/confige-schema.ts`｜浏览器端 `src/client/index.tsx`（注入样式、注册 locale、挂入口按钮与探针节点）。
- 服务端：路由层 `src/server/routes.ts`｜请求校验与模型解析 `src/server/optimize.ts`｜卡片与模型工具共用的优化管线 `src/server/pipeline.ts`｜模板模型、目录扫描与内置正文 `src/server/templates.ts` / `src/server/template-library.ts` / `src/server/template-parse.ts` / `src/server/builtin-templates.ts`｜模型工具 `src/server/tool.ts` / `src/server/tool-host.ts`｜宿主契约探针 `src/server/probes.ts` / `src/server/prober-wiring.ts`｜SSE 写侧 `src/server/sse-writer.ts`。
- 客户端（卡片之外）：设置页 `src/client/ConfigForm.tsx` 与纯逻辑 `src/client/config-ops.ts`｜入口按钮 `src/client/EntryButton.tsx`｜接口封装 `src/client/api.ts`｜文案 `src/client/locale.ts` 与 `locale/zh.json`、`locale/en.json`｜样式 `src/client/styles.ts`｜模板分组 `src/client/template-groups.ts`。
- 共享：`src/shared/api.ts`（路由常量与契约类型）｜`src/shared/config.ts`（配置默认值）｜`src/shared/errors.ts`（错误码）｜`src/shared/render.ts`（模板变量渲染）｜`src/shared/sse.ts`（SSE 增量解析）｜`src/shared/probes.ts`（探针共享词汇）｜`src/shared/text.ts`（按 Unicode 码点计数）。
- 内置模板正文：以 `docs/spec/templates/` 为准，`src/server/builtin-templates.ts` 同步，`test/templates-sync.test.ts` 逐字核对。
- 优化卡片：状态机 `src/shared/card.ts`（纯 reducer，事件→状态）｜渲染 `src/client/Card.tsx`（组装）与 `src/client/card/` 下的交互块（`card-view.ts` / `use-card-run.ts` / 各区块组件）｜三区外壳与区域头 `src/client/card/Region.tsx`｜结果动作按钮组 `src/client/ResultActions.tsx`｜组件冒烟 `test/card-render.test.ts`（jsdom）。
- 三区视觉与结果区口径（区域头三格结构、正文容器、只读框与编辑框的差异、动作行位置）一律以 `docs/spec/`（`01-requirements.md`、`06-ui.md`）与 `src/client/` 当前实现为准；类名、尺寸、锚点清单不在本文件复述——它们随样式重构改名，写在这里会立刻过期。
- 版本与历史组：`src/client/card/VersionChips.tsx`（版本条）与 `src/client/card/HistoryRegion.tsx`（历史恢复区），行为需求见 `docs/spec/` 中 `01-requirements.md` 的 FR 条目与 `06-ui.md` 的结果区、历史区部分。
- 卡片交互口径：改 `Card.tsx` 或 `src/client/card/**` 前先读 `docs/spec/` 对应条目（`01-requirements.md` 的 FR、`02-flows.md` 的状态迁移、`06-ui.md` 的界面与继续优化部分）。

## 文档落位

- 执行计划：`docs/dev/plans/`
- 评审与勘察记录：`docs/dev/reviews/`
- 分析记录：`docs/dev/analysis/`
- 复盘记录：`docs/dev/retros/`
- 验收与测试报告：`docs/dev/reports/`
- 文件名命名规则统一为：`[yyyyMMdd-HHmmss-SSS]-{plan|review|analysis|retro|report}-<中文短名>.md`。
- 写 `docs/dev/plans/` 前（填「高风险实现假设」格并做 5 分钟最小探针），或执行 `/implement <plan>` 开工前（做基线差异核对），先读 `docs/agents/plan-template.md`。
- 改行为、接口字段、错误码、配置项、文案或样式前，按 `docs/spec/README.md` §6 的触发矩阵同步对应规格与 `docs/spec/08-acceptance.md` §6 验收绑定。
- 领域词汇用根目录 `GLOSSARY.md`；命名议题、提案、测试时用那里定义的词。
- 判断类编码与评审标准见根目录 `CODING_STANDARDS.md`（评审阶段读；能机器判定的规则不在此，见 `lint` 与 `verify`）。

## 按需指南与工具指针

- **创建、读取、关联、阻塞或关闭议题** → 读 `docs/agents/issue-tracker.md`（GitHub Issues，一律用 `gh`；`deck_*`/本地 map 工具不适用）。
- **分诊与打标签** → 读 `docs/agents/triage-labels.md`（默认五状态标签 + `bug`/`enhancement` 分类标签，每条已分诊议题各带一个分类与一个状态）。
- **命名领域概念、查词汇表或核对 ADR** → 读 `docs/agents/domain.md`（single-context：根目录 `GLOSSARY.md` + `docs/spec/09-adr.md`，`docs/adr/` 不存在）。
- **派发双轴代码评审或需求验收核对** → 照抄 `docs/agents/code-review.md` 模板（Standards 轴与 Spec 轴并行只读）。
- **多代理并行实现或修复（`agent_teams_*`）** → 读 `docs/agents/agent-teams.md`（`inScope` 取全量 diff、不轮询状态）。
