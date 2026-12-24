# 代码评审：滚动条稳定改动（`4ce3044..28bde4e`）

- 日期：2026-12-22
- 分支：`dsh-dd34c9bb-75ff`（PR #102）
- 基点 `4ce3044` → 对象 `28bde4e`；提交：`11b07dc`、`21c62d4`、`242136f`、`3430379`、`28bde4e`
- 方式：`code-review` 两轴，各派一个只读子代理（Standards / Spec），本文件为聚合结果与处置。

## Standards 轴

- 硬违规 1 条：`scripts/ui-optimize-probe.mjs:260-263` 用 `[data-dsh-po-template-bar]` 的 `parentElement` 反推滚动容器，违反 `CODING_STANDARDS.md:16`「探针观测值必须从现场读」，也与计划 §4.3「直接读 `.dsh-po-card__body`」矛盾。
- 判断项 4 条：`scrollRoot` 命名看不出锚定方式；`stable` 常量在四处重复；`scrollbarGutter?: string` 可选但断言兜住缺值，`''` 与 `undefined` 两套缺值语义；`bodies` 与 `scrollbarGutter` 同属主体布局事实却平铺。
- 三条必查项：新增用例非假绿（断言的是门禁 PASS/FAIL，有区分度）；`scrollbarGutter` 取在滚动容器自身，无参照值误报风险；本次 diff 未新增调用 git 的脚本，夹具三项豁免。

## Spec 轴

- (a) 无阻塞缺失：`06-ui.md:77`、`:293` 已同步 `scrollbar-gutter: stable` 口径，`src/client/styles.ts:138` 挂载点与规格指定的滚动容器一致。
- (b) 范围蔓延 1 条：探针按结构推断滚动容器（与 Standards 硬违规同一处）。
- (c) 实现有错 1 条：规格原文的「内容宽度不变」只落到属性值层面，探针未采展开前后的 `clientWidth` 对比。

## 处置

- 已修：探针改读 `cardBody` 并在读不到时记 `null`（`28bde4e`），断言侧 `?? '未测'`，并补 `null → 失败` 反例；高度测量仍走 `structureStyle`，探针的布局口径未被改动，故不使用 `offsetHeight`/`clientWidth` 的类，注释里写明理由。
- 未修（判断项）：`stable` 常量共享——探针是 `.mjs`、断言是 `.ts`，跨语言的共享常量需新建模块并同步门禁扫描范围，超出「只加一行 CSS」的实施边界；三份独立声明在规格里已有唯一来源（`06-ui.md:77`）。
- 未修（判断项）：`scrollbarGutter` 与 `bodies` 打包成子对象——当前只有两个字段，再抽象属 Speculative Generality。
- 未修（(c) 类，转为证据说明）：「内容宽度不变」由有头 Edge 经典滚动条复测证明（展开前后 `clientWidth` 均 515、结果 textarea 均 487，`.scratch/scroll-measure-out/scroll-measure-after-fix.json`）；日常门禁跑在 headless 下滚动条不占宽，把 `clientWidth` 前后对比写进 headless 断言会在两种环境下给出不同结论，故门禁只断言 `scrollbar-gutter` 计算值，宽度差异归有头复测。

## 修复后的验证

- `pnpm run test:one test/ui-probe-assert.test.ts`：83 tests / 83 pass。
- `pnpm run verify:full`：退出码 0（116 项 `probe:quality`）。
- `pnpm run verify:ui:host -- --profile po-dd34c9bb-75ff --port 3099`：退出码 0，`[verify-ui] PASS`，证据 `.scratch/ui-probe/verify-28bde4e/`，`regionLayout.scrollbarGutter = stable`。
