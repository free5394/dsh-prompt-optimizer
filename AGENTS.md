# AGENTS.md

## 仓库现状（导航）

- 产品已进入实现阶段：实现见 `src/` 与下方「代码地图」，行为规格见 `docs/spec/`（活文档，需随代码回写），单次任务规格见 `docs/specs/`。

## Git 与分支纪律

- `main` 受 ruleset `protect-main` 保护：禁止 force push、禁止删除、要求线性历史；普通快进推送仍允许。
- 子代理与自动化产出的改动一律推到 `dsh-*` 或 `feat/*` 分支并开 PR，不直推 `main`；`main` 只由人类合并，且只允许 squash。
- 发布标签 `v*` 受 ruleset `protect-release-tags` 保护：禁止移动、覆盖与删除。

## 质量门

- 一次跑全：`pnpm run verify:full`（`verify` + 门禁自检），与 CI 完整序列一致；六步内容与顺序以 `package.json` 的 `verify` 为准。worktree 不带 `node_modules`，新开的 worktree 先 `pnpm install` 再跑门禁（细节见 `CONTRIBUTING.md`）。
- 提交粒度：一个 commit 只做一类事——行为修复、测试补强、文档/规格分开提交；不要把互不相关的改动压进同一个提交。
- `pre-commit` 只处理暂存文件（`oxlint --fix` + `prettier --write`，Markdown 走同一套 `format:md` 参数）；`pre-push` 跑 `verify:full`；CI 的 `quality` job 先跑 `verify`（同一条命令、同一顺序），再跑一步门禁自检。
- `lint` 先跑 `scripts/check-lint-rules.mjs`：配置里每条规则都要写插件前缀（`eslint/eqeqeq`、`typescript/ban-ts-comment`），且插件在 `plugins` 里（`eslint` 除外）——oxlint 漏列插件时规则可见但不触发，裸规则名直接报错。`categories` 展开的规则不在自检范围。
- `lint` 再跑 `scripts/check-host-deps.mjs`：`src/` 里**值导入**的 `@deepseek-ai/*` 必须同时是 peerDependency（且非 optional）、devDependency 和 `scripts/build.mjs` 的 `SERVER_EXTERNALS` 成员。漏一处就会「缺包时悄悄跑起来」或「打包带进第二份宿主代码」。`import type`、`export type … from` 不计；内联 `import { type X }` 混写会被保守地按值导入处理。
- `lint` 再跑 `scripts/check-spec-paths.mjs`：`docs/spec/*.md` 里反引号包住的 `src/`、`test/`、`scripts/` 路径必须真实存在（含通配符的条目除外；「（未创建）」标记只放过紧邻它的那一个路径，不放过同一行其它路径；若标记的路径已存在，说明标记过期，检查会报错要求移除）。规格是活文档，实现换了分层就要回写，否则照规格找不到文件。
- `lint` 再跑 `scripts/check-spec-config.mjs`：`docs/spec/03-data-model.md` §1 配置表、`01-requirements.md` FR-24、`06-ui.md` §11 设置表的配置键集合必须与 `src/shared/config.ts` 的 `CONFIG_KEYS` 一致。改配置项后漏回写这三处规格会被拦下（#49 移除 `autoStart` 后的漂移就是靠人工才发现的）。
- `lint` 再跑 `scripts/check-spec-card-state.mjs`：`03-data-model.md` §2 的 `CardState` / `PendingRun` / `DraftSnapshot` 字段集与 `CardPhase` 字面量必须与 `src/shared/card.ts` 一致；`scripts/check-spec-errors.mjs`：`src/shared/errors.ts` 的 `ERROR_CODES` 项数必须等于 `03` §5、`04` §6 表行数，并与 `00` S-09 / `01` FR-27 / `09` T-19 的「N 个错误码」表述一致。
- `lint` 另有两条配置自检：`check-styles-indent.mjs`（`src/client/styles.ts` 的 `STYLES` 模板字符串只允许 0/2 空格缩进——Prettier 与 `.editorconfig` 都不进模板字符串）、`check-locale-keys.mjs`（`locale/zh.json` 的每个键都要登记进 `docs/spec/06-ui.md`，中英成对，且 §7 表的中英文案与词典逐字一致）。`check-docs-counts.mjs` 校验 `CONTRIBUTING.md` / `AGENTS.md` 里的手写计数（自检条数、探针项数、`verify` 步数）与 `package.json`、`scripts/quality-probe.mjs` 的实际值一致。以上自检都靠 `pnpm run probe:quality` 的夹具证明拦得住。
- 机器裁决代码与配置的风格；Markdown 也走同一道门（`format:md:check` 在 `verify` 里），参数是 `proseWrap: preserve` + 围栏内代码不动。`format:md` 默认全仓，给路径就只排这些文件。细节见 `CONTRIBUTING.md`。
- 门禁自检：`pnpm run probe:quality` 造违规夹具逐层验证「拦得住」，CI 在 `verify` 之后跑它。
- 真实宿主验证见 `docs/spikes/host-contract-probes.md`：profile 启动命令、`?token=` URL 形态、改代码后先 `pnpm run build` 再重启宿主。`scripts/ui-*-probe.mjs` 是验证前端行为的唯一入口，单测与 JSDOM 不覆盖宿主集成。

## 代码地图

- 优化卡片：状态机 `src/shared/card.ts`（纯 reducer，事件→状态）｜渲染 `src/client/Card.tsx`（header / body / footer / 继续优化模态框分区）｜组件冒烟 `test/card-render.test.ts`（jsdom）。

## 文档落位

- 任务规格 `docs/specs/`、执行计划 `docs/plans/`、评审与勘察记录 `docs/reviews/`、`docs/analysis/`、`docs/spikes/`；文件名 `[yyyyMMdd-HHmmss-SSS]-{spec|plan|review}-<中文短名>.md`。
- 产品规格与架构决定走编号体系 `docs/spec/`（`00`–`11`，ADR 在 `10-adr.md`），与 `docs/specs/` 的单次任务规格只差一个字母、用途完全不同；两者互相指向，不复制正文。
- 读产品规格前先看 `docs/spec/README.md` 的「阅读顺序」，按目的选读，不要通读 12 份。
- 领域词汇用根目录 `GLOSSARY.md`；命名议题、提案、测试时用那里定义的词。
- 判断类编码与评审标准见根目录 `CODING_STANDARDS.md`（评审阶段读；能机器判定的规则不在此，见 `lint` 与 `verify`）。

## Agent skills

### Issue tracker

议题与规格记录在本仓库的 GitHub Issues，用 `gh` CLI 操作。See `docs/agents/issue-tracker.md`。

### Triage labels

分诊使用默认五角色标签：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`。See `docs/agents/triage-labels.md`。

### Domain docs

single-context —— 仓库根目录一份 `GLOSSARY.md`，架构决定放在 `docs/spec/10-adr.md`（`docs/adr/` 不存在）。See `docs/agents/domain.md`。
