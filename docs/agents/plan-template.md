# 计划文档模板

写 `docs/development/plans/` 下的计划前，先填「高风险实现假设」这一格：不验证就可能让整轮白做的实现假设，逐条用最小脚本在 5 分钟内验一次，再落笔。

**这一格是机检的**：`scripts/check-plan-probes.mjs` 会扫本分支新增的 `docs/development/plans/*.md`，缺块直接判失败。二选一：

- 确无高风险假设 → 写 `<!-- risk-probe: none -->`
- 有假设 → 写 `<!-- risk-probe: table -->`，紧跟下面那张四列表，**每行四列都要填、不留「【待填】」**

| 假设     | 最小验证脚本 | 实测结果 | 计划是否改道 |
| -------- | ------------ | -------- | ------------ |
| 【待填】 | 【待填】     | 【待填】 | 【待填】     |

- 「假设」只写工具、API 或宿主能力能不能按预期工作这类会改变方案的事实。
- 「最小验证脚本」写可复现的命令或路径；「实测结果」写看到的事实（能/不能、报错、耗时）。
- 有假设就逐条填；没有写「无」。
- 计划若涉及 `scripts/ui-*-probe.mjs` 或选择器写法，最小验证脚本固定加 `node scripts/check-probe-selectors.mjs`，实测结果按退出码填写。

例（2026-12-16 跨相位样式稳定）：计划 D9 原写 `page.route` 的 `fulfill` 可以流式返回，实施时才改用 `page.addInitScript` 包 `fetch` 做分块 SSE mock。落笔前花 5 分钟跑一个最小脚本，当场就能发现这条假设不成立。

## 开工前核对（执行 `/implement <plan>` 时）

1. **先同步主线**：worktree 里 `git fetch origin && git merge --ff-only origin/main`；`--ff-only` 失败即停，不改用 rebase 或 reset 凑（见 `CONTRIBUTING.md`「在 worktree 里开工前先装依赖」，脚本陷阱见 `docs/ops/gates.md`「worktree 依赖与脚本陷阱」）。
2. **计划基线 ≠ 当前主线时做一次只读差异化核对**：`git diff <计划基线>..HEAD --stat`，并核对计划里写到的配置键、字段数、路由等结构化事实是否仍成立。基线就是计划文首写明的 commit，不在当前 `main` 历史上时尤其要核。
3. **不再适用的条目改记为「已不适用（原因）」再开工**：缺哪些字段、对应断言或单测为什么落空，直接写在计划条目旁，不留给执行者凭记忆跳过，也不把计划文档悄悄改写成「实现说明」。
4. **涉及配置键一致性时先跑自检**：`node scripts/check-spec-config.mjs`；涉及 `scripts/ui-*-probe.mjs` 或选择器写法时加 `node scripts/check-probe-selectors.mjs`（与「高风险实现假设」格同一口径）。

例（2026-12-23 页面重设计）：计划写于 `a82f6ae`（4 个配置字段 + `stream` 开关），分支合入 #104 后只剩 3 个字段，计划 B5、E 表 `role=switch` 断言与对应单测整体落空，靠执行者临场判断跳过——计划与实现因此永久不一致。
