# AgentTeams

多代理并行跑一条实现任务时用 AgentTeams（`agent_teams_*` 工具）。这个仓库里它是「一条计划 → 实现 / 验证 / 评审」的执行外壳：计划的来源永远是 `docs/dev/plans/` 里那份文档，不是聊天记录里的口头约定。

## 派单前

- **成员按轴拆，不按文件拆**：实现（`engineer`）、真实宿主验证（`verifier`）、只读评审（`reviewer`）。评审沿用 `docs/agents/code-review.md` 的两轴模板，`docs/dev/plans/**` 不在评审范围。
- **任务合同写全四格**：`objective`（要做出什么）、`acceptance`（怎么算做到）、`verify`（可执行的验证命令）、`inScope`（允许改哪些路径）。缺一格就会被调度器判为合同不完整。
- **`inScope` 一律取全量 diff**：从计划里列的文件清单和 `git diff --name-only <base>..HEAD` 取并集，把 `docs/dev/plans/**` 直接写进去——文档同步往往是修复项的一部分。
- 计划文档没定的事不要塞进任务描述让成员自己猜；缺信息就先回人类确认，再派单。
- **大文件不整读，按可提交切片推进**：派单提示词要写明这条。`src/client/Card.tsx` 这类千行文件整读会耗尽输出预算（2026-12-16 跨相位样式稳定团队两次首答都是 `MAX_TOKENS`）：先 `grep` 定位，再用 `read(offset, limit≤80)` 只读当前需要的段落；改一处能独立成立就落一个 commit，不要把所有改动堆到最后一刻。
- **计划落笔前先做 5 分钟工具可行性探针**：高风险实现假设按 `docs/agents/plan-template.md` 的「高风险实现假设」格，先跑最小脚本再写计划——不要等实施才发现工具做不到（跨相位样式稳定 D9 原假设 `page.route` 可流式 fulfill，实际改用 `page.addInitScript` 包 `fetch`）。

## 修复任务（repair）

**`inScope` 必须从 `git diff --name-only <base>..HEAD` 取全量，不得从 finding 文案里推路径。** 这是踩过的坑：finding 文案里写着「原始区 / 历史区」，被当成路径 `original/history` 写进 `inScope`，同时漏掉了真正要改的 `scripts/ui-optimize-probe.mjs`，于是调度器报 `Error: repair cannot complete: … is undeclared`，工程师卡在派单阶段，白掉一整轮。

- 拿不准就多写：多列的路径不会造成危害，漏一个就直接卡死。
- 合同本身写错（验证命令跑不过、`inScope` 排除了 objective 点名的文件）时，用 `agent_teams_amend_task` 改合同并写明理由，不要逼成员硬做，也不要让成员自己改合同。
- 一轮评审的 finding 里，硬违规与实现错误先修；判断项与范围蔓延交人类裁量，不要自己决定。

## 跑起来之后

- **不轮询，也不同步阻塞等待**：`agent_teams_status` 一次回放全部任务正文，重且没用；`wait_agent` 会占住当前回合干等，同样不划算。派单后结束当前步做别的验证，等完成通知；成员真的卡住会自己上报。多轴并行的派单尽量提前到末轮 `verify:full` 之前，别把等待留到最后。
- 成员报回的结果就是结果，不要为「确认它还在跑」再发消息。
- 全部任务终态、成员空闲后再 `agent_teams_delete` 归档；未完成的活不归档。

## 收口

- 提交按类型拆（`feat` / `test` / `docs` / `refactor`），修复轮的提交单独成次；其中仅 `docs` 与 `test` 两类受 `scripts/check-commit-scope.mjs`（`.husky/commit-msg`）机械拦截，其余类别靠评审与提交习惯约束。
- 收口前跑一次 `pnpm run verify:full`；改过前端、服务端契约、验收脚本或显式探针断言测试时还要跑 `verify:ui`（触发范围以 `scripts/pre-push-ui-guard.ts` 为准，见 `docs/ops/host-probe.md`）。
- 交付时说清三件事：改了哪些文件、验证命令与结果、截图或证据路径。分支不自动推，等人类说推再推。
