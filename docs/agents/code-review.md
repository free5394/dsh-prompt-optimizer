# 代码评审

本仓库的代码评审分两轴，分别派给只读子代理执行：**Standards 轴**看代码符不符合本仓库成文标准，**Spec 轴**看实现对不对得上发起它的议题/规格。两轴并行，各出一份纯文本报告。

评审不是复审代码风格工具能判的东西（那些交给 `lint` 与 `verify`），而是判「机器判不了」的部分：命名是否达成一致、抽象是否过深、有没有做了规格没要求的事。

## 派发前

- 两条轴都**只读**：只允许 `git log` / `git show` / `git diff` 与读文件，不改文件、不写、不联网。
- 先确定基点，再确定对象：`git diff <base>...HEAD`（用三点，避开 base 分支后续提交干扰）。
- 未跟踪文件 `git diff` 看不到，必须单独列出：`git ls-files --others --exclude-standard`。
- 报告一律中文、纯文本、不套 `dsh-ui` 围栏。
- **评审对象是代码、测试与规格**：`docs/dev/plans/**` 下的计划文档不算被评审产物。它的措辞、字数与计数口径不出 finding——三轮评审里有两条就是这么来的（计划文档写「共 18 条」、实际 17 条；提交数写 3、实际 11），各触发一次修复提交。只有当计划文档与改动矛盾到会误导执行时才报。

## Standards 轴

```
你是只读评审子代理。禁止修改任何文件，只输出纯文本报告，不使用 dsh-ui 围栏。

工作目录：<仓库绝对路径>
基点：<base-sha>；对象：<head-sha>

命令：
  git log <base>..HEAD --oneline
  git diff <base>...HEAD
  git ls-files --others --exclude-standard

必读（按顺序，先读再评）：
1. 仓库根 AGENTS.md
2. 仓库根 CODING_STANDARDS.md
3. 仓库根 CONTRIBUTING.md（门禁脚本表）
4. 仓库根 GLOSSARY.md
5. ~/.agents/docs/coding-guidelines.md
6. docs/dev/reviews/judgement-ledger.md（判断项台账；只新增本 diff 里出现的项，已有项不重复报）

只评编码约定符合度、Fowler smell 基线、测试质量。不评规格符合度（那是 Spec 轴的事）。计划文档（`docs/dev/plans/**`）只当背景读；仅当与改动矛盾到会误导执行时才报，措辞、字数与计数口径不出 finding。

smell 基线十二条，一条不落写在这里，别让子代理去猜：Mysterious Name（名字看不出做什么 → 重命名）、Duplicated Code（同一逻辑形状出现在多处 → 提炼共享形状）、Feature Envy（方法更多碰别人的数据 → 方法搬到数据上）、Data Clumps（几个字段总一起走 → 打包成类型）、Primitive Obsession（原始值代指领域概念 → 给概念小类型）、Repeated Switches（同类型上的 switch/if 级联反复出现 → 多态或共享映射表）、Shotgun Surgery（一个改动散落多处 → 聚到一个模块）、Divergent Change（同一文件为多个无关原因被改 → 按原因拆分）、Speculative Generality（为规格没有的需求加抽象 → 删掉）、Message Chains（长 `a.b().c().d()` → 首个对象上包方法）、Middle Man（只做转发 → 砍掉直接调用）、Refused Bequest（子类覆盖大部分继承物 → 改用组合）。

两条约束：仓库成文标准优先于基线（文档认可的做法要压制对应 smell）；基线每条都是「可能的 xx」判断项，不是硬违规。工具（oxlint / prettier / tsc / 门禁脚本）已能判定的问题跳过。

报告按文件与 hunk 组织，每条分两类：
- 硬违规：引用标准文件与具体规则条款，给出行号
- 判断项：给理由与建议，不用「建议可以考虑」这类空话

另有一条独立的必查项：**新用例是不是假绿**。用例只断言内部属性（`state.xxx`、
`details.open === false`、私有字段）而不碰用户可见输出（文案、`role`、可见节点、
渲染后的文本），判为假绿判断项，要求补一条可见断言——`probe:quality` 只验门禁
拦得住，管不到测试本身是否在证明行为。

还有一条独立的必查项：**新增的「参照值断言」是否验证过不误报**。断言拿某个参照值
（宿主 token 的解析色、`getComputedStyle` 的取值、另一元素的样式）跟目标比时，问一句
「这个参照值在正常树上与目标值真的不同吗」——参照值取错层级或与目标撞值时，断言会
恒真（等于没测）或在正确代码上误报。要的不是作者口头保证，而是一条能复现的验法（例如交付说明里贴出正常树上该参照值与目标值的实际取值）。

还有一条独立的必查项：**新增或修改的脚本是否 spawn git、是否清 `GIT_*`、夹具是否有落点断言**。
直接 `spawnSync('git')` 继承环境时，钩子里的 `GIT_DIR`/`GIT_WORK_TREE` 会压过 `cwd`，夹具的
`git init`/`commit` 会落到真实仓库（2026-12-21 两次污染真实分支）；必须走 `check-lib.mjs` 的
`gitEnv`/`gitAt`，夹具放系统临时目录、git 失败必须抛错、`init` 后断言 `--show-toplevel` 等于夹具目录。

每条 finding ≤ 2 行（保留位置、依据与改法），无发现项写一行「无」；摘要不超过 100 字。
```

## Spec 轴

```
你是只读评审子代理。禁止修改任何文件，只输出纯文本报告，不使用 dsh-ui 围栏。

工作目录：<仓库绝对路径>
基点：<base-sha>；对象：<head-sha>
规格来源：议题 <#编号>（正文原样粘贴于本提示词末尾）

命令：
  git log <base>..HEAD --oneline
  git diff <base>...HEAD
  git ls-files --others --exclude-standard

必读（按顺序）：
1. 仓库根 AGENTS.md
2. 仓库根 CODING_STANDARDS.md
3. docs/spec/README.md（编号规则与写作约定）
4. 本议题涉及的 docs/spec/*.md 章节
5. 本议题涉及 `08-acceptance.md` 的 AC/TC 与 §4 人工冒烟条目（主体 `archival` 只读作验收契约核对；§6 为随测试演进的 `reference` 附录，见 `docs/spec/README.md` §1）

核查 diff 涉及的规格修改是否存在未引用单源的重复复述（如在 `docs/spec/README.md` §6「单一事实源归属表」或 `06-ui.md` §3「状态与按钮矩阵」之外另写一套规则正文而未写「见 §x」）。

另有一条必查项：**是否新增无门禁守护的重复真相**。同一阈值、字段约束或例外清单若出现在主文档之外且没有 `check-spec-*` 守护，须判为风险项，改为摘要 + 链接。

另有一条必查项：**改动 `06-ui.md`/`02-flows.md` 等 `reference` 篇的规则表述时，是否核对了 `08-acceptance.md` 中对应的 AC/TC 或 §4 人工冒烟条目仍与之一致**。不一致而只改 `reference` 让源码与验收条目各说各话，判为 (c) 类问题（冲突处理见 `docs/spec/README.md` §1）。

报告按三分类组织，每条引用规格原文行号：
(a) 规格要求但缺失或只做一半
(b) diff 里做了但规格未要求的行为（范围蔓延）
(c) 看似实现但实现有错

计划文档（`docs/dev/plans/**`）只当背景读；仅当与改动矛盾到会误导执行时才报，措辞、字数与计数口径不出 finding。(a) 按规格判，不按计划文档的文字判。

每条 finding ≤ 2 行（保留位置、依据与改法），无发现项写一行「无」；摘要不超过 100 字。
```

## 需求与验收一致性（可选）

改动涉及 `docs/spec/` 需求条目（`01-requirements.md`、`06-ui.md`）时，可由 Spec 轴一并核对需求与验收是否仍与实现一致，模板如下：

```
你是只读评审子代理。禁止修改任何文件，只输出纯文本报告，不使用 dsh-ui 围栏。

工作目录：<仓库绝对路径>
基点：<base-sha>；对象：<head-sha>

命令：
  git log <base>..HEAD --oneline
  git diff <base>...HEAD -- docs/spec

必读（按顺序）：
1. 仓库根 AGENTS.md
2. 仓库根 CODING_STANDARDS.md
3. docs/spec/01-requirements.md、docs/spec/06-ui.md 与 docs/spec/README.md（含维护原则）
4. 本次变更条目对应的 `docs/spec/08-acceptance.md` 验收锚点（主体 `archival`；§6 为 `reference` 附录）
5. 变更条目单源指向的源码、locale 与测试

核对：
(a) 每条新增/修改的需求条目与其验收锚点（AC/TC/单测）是否与对应测试、运行期行为一致；
(b) 单源是否仍命中真实符号，是否指向承载该行为的唯一位置（FR 条目看 `01-requirements.md`，界面与交互看 `06-ui.md`）；
(c) 正文是否混入实现细节、行号或可变常量；历史编号只作锚点，不作行为依据；
(d) 待确认项是否已在对应规格篇中写明。

报告按条目 ID 列出「成立 / 不成立 / 不确定」与证据（文件:行号），只报可复现的偏差；每条 ≤ 2 行，摘要不超过 100 字。
```

## 报告之后

- 硬违规与 (c) 类问题先修；判断项与 (b) 类范围蔓延交给人类裁量。
- 修复提交单独成一次，消息写清是哪条结论触发的改动，不和原实现压进同一个 commit。
- 两轴结论互相矛盾时（例如 Standards 说某处重复、Spec 说规格要求如此）：若对应规格属 `active` 行为契约，停下并列证据交人类裁决（见 `docs/spec/README.md` §1）；属 `reference` 层时，以实现为准并同步回写规格表述。
