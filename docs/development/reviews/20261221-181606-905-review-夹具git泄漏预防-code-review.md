# 审核报告：夹具 git 泄漏预防措施（code-review 两轴）

- 审核范围：`cc87ca9..HEAD`（`9879a37`），6 个提交、17 个文件（+348 / −84）；`git ls-files --others --exclude-standard` 为空。
  - `49ccd1d` fix(tooling): 统一 git 子进程环境，夹具不再继承 GIT_*
  - `597dd25` fix(probe): 夹具自证落点并出声失败，补 GIT_DIR 隔离回归自检
  - `e6641d6` fix(hooks): 钩子入口清掉 GIT_* 定位变量，保留 GIT_INDEX_FILE
  - `66c43c3` fix(ci): 推送前与 CI 先跑仓库健康检查，并用钩子环境复跑门禁自检
  - `1bc345d` docs(agents): 补记 git 子进程与夹具隔离规范、仓库健康检查与探针新路径
  - `9879a37` docs(reviews): 记录 2026-12-21 门禁夹具 git 泄漏事故复盘与修复清单
- 评审方式：按 `docs/agents/code-review.md` 派两个上下文干净的只读子代理并行评审，Standards 轴与 Spec 轴各出一份纯文本报告；本报告只汇总，不合并、不重排两轴结论。
- 规格来源：用户批准的预防措施清单（无 GitHub Issue）；背景为 `docs/reviews/20261221-175616-916-review-夹具git泄漏事故复盘.md`。
- 门禁：只读评审。子代理只做 `git log` / `git show` / `git diff` / 读文件，未改动任何文件。

---

## Standards

scripts/quality-probe.mjs:471-501 判断项（必查2）：诱饵仓库 gitAt 未判 status，decoyHead 取自 rev-parse，失败时为空串，末尾 `=== decoyHead` 退化为 ''==='' 恒真；建议抛错包装并断言 decoyHead 非空。
scripts/quality-probe.mjs:442-447 判断项（Duplicated Code）：本地 git 包装复刻 spawnSync+cwd+gitEnv，与 gitAt 同形；改 gitAt 加判错。
scripts/check-lib.mjs:125-127、check-lib.d.mts:13-18 判断项（Speculative Generality）：options.env 展开在 gitEnv() 之后，调用方一传即绕开清洗，且当前无调用方传；删该选项。
test/git-env.test.ts:28-55 判断项（必查1）：三条只断言返回 env 字段，未起 git 子进程验落点；补临时目录 init 后断言 --show-toplevel 的用例。
.husky/pre-commit:4、commit-msg:4、pre-push:3 判断项：同一 unset 列表抄三遍，pre-push 已不一致（多 GIT_INDEX_FILE）；抽共享片段。

硬违规：无。
本轴 finding 总数 5，最严重：quality-probe.mjs 诱饵 HEAD 断言可能恒真。

---

## Spec

(a) AGENTS.md:18 称 CI「先跑 verify，再跑一步门禁自检」，CONTRIBUTING.md:269 仍只列 install/verify/probe:quality，未同步新增的仓库健康检查与「门禁自检（模拟钩子环境）」两步（规格 P3/P2）。docs/specs/20261205-005929-896-spec-代码质量管理.md:241 仍写 .scratch/quality-probe/<pid>/，P2 文档纠偏未覆盖该规格文档。
(b) 新增 test/git-env.test.ts（3 个单测）规格未要求，属额外补强。
(c) scripts/quality-probe.mjs:473-478 诱饵仓库的 gitAt 调用不检查 status；初始化失败时 decoyHead 为空，499-501 的 stdout.trim()===decoyHead 变成 ''==='' 恒真，自检假绿，违反「夹具 git 失败必须抛错」。scripts/check-lib.mjs:117-121 gitRepoEnv 只从 process.env 取 GIT_INDEX_FILE，extra 传入的会被 gitEnv 先剥掉，与 d.mts 的 extra 参数语义不符。docs/reviews/20261221-175616-916-review-夹具git泄漏事故复盘.md:4 写「本分支 5 个提交」，实际 cc87ca9..HEAD 为 6 个提交。

本轴 finding 总数 6；最严重：诱饵自检 gitAt 未检查 status，decoyHead 为空时断言恒真、自检假绿。

---

## 汇总

- Standards 轴：5 条（0 硬违规，5 判断项），最严重：`scripts/quality-probe.mjs` 诱饵 HEAD 断言可能恒真。
- Spec 轴：6 条（2 条缺失/只做一半、1 条范围蔓延、3 条实现有错），最严重：`scripts/quality-probe.mjs` 诱饵自检 `gitAt` 未检查 status，`decoyHead` 为空时断言恒真、自检假绿。
