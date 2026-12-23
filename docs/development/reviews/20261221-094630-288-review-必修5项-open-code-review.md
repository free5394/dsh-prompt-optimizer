# 审核报告：总审核必修 5 项修复（open-code-review / OCR）

- 审核范围：`--from 8b31869 --to 682121b`，4 个提交、10 个文件（`+217 / −33`）。
  - `354174d` fix(probe): 三区颜色补 token 级绝对值断言，箭头缺失不再被死分支掩盖（M1 + M10）
  - `46836a4` fix(client): 锁定标记只挂 summary，光标规则落到真正承载禁用的元素（M3(b)）
  - `2ee5518` fix(gate): 退役键必须登记在 §7 表行，不再被注记里的反引号放行（M9）
  - `682121b` fix(client): 修正 OptRegion 行3 注释，两视图并不共用几何（M14）
- 审核人：ocr-reviewer（team `mustfix-review`，任务 t2，attempt `0802e545-b5a6-4975-b475-6087ae85444d`）
- 技能：`/open-code-review` 原生模式（`ocr v1.14.16`，provider `magpie`，model `magpie-40/auto/glm-5.3-flash`），Review + Analysis 合并运行。
- 业务上下文经 `--background-file` 传入：5 项必修的原始修法、4 个提交职责、`CODING_STANDARDS.md` 判断项、`CONTRIBUTING.md` 门禁职责表、本轮改动触及 `verify:ui` / `quality-probe` 的触发面。
- 门禁：只读审核。除 `ocr review` 外只跑了三项只读校验（`check-docs-counts.mjs`、`check-locale-keys.mjs`、`node --test test/ui-probe-assert.test.ts`），未改 `src/`、`test/`、`scripts/`，未提交。
- 规格与标准来源：`docs/reviews/20261221-070958-779-review-三区样式统一-总审核报告.md`（必修表与修法原文）、`docs/spec/06-ui.md` §4/§5/§7、`docs/spec/10-adr.md` ADR-013、`AGENTS.md`、`CODING_STANDARDS.md`、`CONTRIBUTING.md`、`GLOSSARY.md`。
- 同类报告（并行）：`docs/reviews/20261221-092533-167-review-必修5项-code-review.md`（t1，两轴评审）。

---

## 一、运行记录

```bash
ocr review --audience agent --analysis --format json \
  --from 8b31869 --to 682121b \
  --background-file /tmp/ocr-background.txt \
  --output /tmp/ocr-out.json
```

| 项                               | 值                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| 退出码                           | `0`                                                                                 |
| `review_status`                  | `complete`                                                                          |
| `analysis_meta.execution_status` | `completed`（`declared_completion: partial`，`stop_reason: none`，`errors: []`）    |
| 覆盖率 `manifest.coverage`       | selected 7 / completed 7 / failed 0 / waived 0 / excluded 3                         |
| OCR 意见数                       | **7 条**（`manifest.terminal_state: complete`）                                     |
| 会话                             | `f2a654eb-cdc4-4580-8d0e-4d037ce260d7`                                              |
| 耗时 / token                     | 26m48s；输入 2 028 788 / 输出 104 703 / 缓存读 1 710 592                            |
| 工具调用                         | 135 次（code_search 79、file_read 52、file_read_diff 1、code_comment 3），失败 2 次 |
| 原始产物                         | `/tmp/ocr-out.json`（会话临时件，未入库）                                           |

**覆盖缺口（已知，非本次遗漏）**：

- 排除 3 个文件：`test/ui-probe-assert.test.ts`、`test/card-render.test.ts`（`exclude_reason: default_path`）、`CONTRIBUTING.md`（`unsupported_ext`）。这三个文件的改动由本报告「三、宿主核实」一节人工覆盖。
- OCR 自身 2 次 `file_read` 失败，均不致命：`file_path` 带尾随换行（`"scripts/quality-probe.mjs\n"`）与一次 `start_line 810 > end_line 110` 的非法行区间；失败后 OCR 换了参数重试，被影响的 `quality-probe.mjs`、`ui-probe-assert.ts` 仍被完整评估。
- 2 条 `observation_truncated` 警告：超过 512 字节的长行只截取首个匹配附近的窗口，属观察面折扣，未影响结论。

---

## 二、OCR 原始意见（7 条，逐字保留）

> 以下 `content` / `suggestion_code` / `existing_code` 为 OCR 原样输出，**未做任何改写或合并**。「宿主判定」列是本报告一节的归属，不是 OCR 的字段。

### O1｜`scripts/check-locale-keys.mjs:333-340`｜low｜maintainability

- **content**：staleRetired 的「可以删」提示与新加的硬失败存在重叠：当退役键仍在 zh、en 词典里但缺 §7 行时，硬失败会先经 failProblems 退出，这条 staleRetired 提示永远打不出来；而缺词典条目的场景才是该提示的本意。建议把 `!section7Keys.has(key)` 从 staleRetired 的条件里去掉（或拆开），避免留下一段事实不可达的分支，也让两处语义各司其职：缺行=硬失败，可清理=提示。
- **suggestion_code**：

  ```js
    for (const key of RETIRED_KEYS) {
      if (!zhKeys.has(key) || !enKeys.has(key)) staleRetired.push(key)
      const missingSection7Row = zhKeys.has(key) && enKeys.has(key) && !section7Keys.has(key)
      if (missingSection7Row) {
        problems.push(`${key}（在 RETIRED_KEYS 里，但 §7 表没有它的行）：退役键也必须登记在 §7 表里`)
      }
    }
  ```

- **existing_code**：

  ```js
    for (const key of RETIRED_KEYS) {
      if (!zhKeys.has(key) || !enKeys.has(key) || !section7Keys.has(key)) staleRetired.push(key)
      // 退役键仍在词典里却丢了 §7 行：不是「可以清理」，而是登记被绕开了。注记里那处反引号
      // 会让全文扫描误判成已登记，值级比对随之静默少一行，所以这条必须计失败而不是只提示。
      if (zhKeys.has(key) && enKeys.has(key) && !section7Keys.has(key)) {
        problems.push(`${key}（在 RETIRED_KEYS 里，但 §7 表没有它的行）：退役键也必须登记在 §7 表里`)
      }
    }
  ```

- **宿主判定**：见 §三 F1（**已复现，且已在本工作树修复**）。

### O2｜`scripts/check-locale-keys.mjs:338`｜low｜maintainability

- **content**：`section7Keys` 只收集解析成功的 rows；若退役键的 §7 行存在但列数不对（malformed），它不会进 section7Keys，这里会报「§7 表没有它的行」，而真实问题其实是表格形状变了。虽最终都会失败（malformed 会在值级比对段另行报错），但错误文案会误导定位。建议文案兼顾这种情况，例如「§7 表没有它的合法行」，或把 malformed 的键也算进去再依赖形状报错。
- **suggestion_code**：`problems.push(`${key}（在 RETIRED_KEYS 里，但 §7 表没有它的合法行）：退役键也必须登记在 §7 表里`)`
- **宿主判定**：见 §三 F6（**不成立**）。

### O3｜`scripts/check-locale-keys.mjs:334-337`｜low｜maintainability

- **content**：`zhKeys.has(key) && enKeys.has(key)` 在同一循环里判了两次，属于重复条件，容易在后续改动中只改一处造成两个条件漂移。建议提取成局部变量复用。
- **suggestion_code**：

  ```js
      const inBothDictionaries = zhKeys.has(key) && enKeys.has(key)
      if (!inBothDictionaries || !section7Keys.has(key)) staleRetired.push(key)
      // 退役键仍在词典里却丢了 §7 行：不是「可以清理」，而是登记被绕开了。注记里那处反引号
      // 会让全文扫描误判成已登记，值级比对随之静默少一行，所以这条必须计失败而不是只提示。
      if (inBothDictionaries && !section7Keys.has(key)) {
  ```

- **宿主判定**：见 §三 F1（**已随 F1 一并消失**）。

### O4｜`scripts/ui-optimize-probe.mjs:116-119`｜low｜documentation

- **content**：函数顶注释（readOptimizeRegion 上方 L92-93）仍写「同时确认区域头不是 summary/button，也没有 tabindex / role=button / aria-disabled」，但本分支已删除 `head.tagName === 'SUMMARY'`，此处不再判定 summary。优化区退化为 summary 的事后防线只剩 isDetails 检查，注释应同步改为实际口径（只确认不是 button/tabindex/role=button/aria-disabled），否则下一个维护者会误以为 summary 退化仍被这里拦截。
- **宿主判定**：见 §三 F2（**成立，未修**）。

### O5｜`scripts/check-locale-keys.mjs:333-334`｜low｜maintainability

- **content**：staleRetired 的判定条件包含 `!section7Keys.has(key)`，与两行后的新硬失败完全重叠：退役键仍在词典、只是丢了 §7 行时，同一个事实既被计入 problems（消息：「退役键也必须登记在 §7 表里」）又被计入 staleRetired（结尾消息：「这几条已不在词典或 §7 表里，可以删」）——两条语义互相矛盾。当前因 failProblems 先退出，矛盾提示不会实际打印，但只要键仍在词典，把它列入「可以删」名单本身就是错误口径。建议 staleRetired 只在键确实不在词典（真正可清理）时提示，缺 §7 行的情形只走 problems。
- **宿主判定**：见 §三 F1（与 O1 同一事实，**已复现，已修**）。

### O6｜`scripts/ui-optimize-probe.mjs:166-178`｜**medium**｜test

- **content**：tokenColor 只回读解析色、不验证 token 是否真的定义：`--dsw-alias-label-primary/tertiary` 由宿主提供（`src/` 内只有 `var()` 引用、无定义）。宿主未定义时 `var()` 在计算值阶段失效、回退为继承色，而 `.dsh-po-card` 自身 color 即 primary token——此时真实元素与探针读到的是同一个继承色，「三区一起把 tertiary 改成 primary」的绝对值断言退化为恒真且门禁保持绿。建议加一个必然未定义的哨兵 token 一并采集，供断言机判「token 解析色等于哨兵 ⇒ 未定义」并显性转红。
- **suggestion_code**（要点）：在 `tokens` 里增加 `sentinel: tokenColor('--dsw-token-sentinel-must-be-undefined')`，与 `labelPrimary` / `labelTertiary` 并列返回。
- **宿主判定**：见 §三 F4（**成立，且比 OCR 的表述更严重——列判据本身就因 var() 冒充而不可用**）。

### O7｜`scripts/ui-probe-assert.ts:368-371`｜**medium**｜test

- **content**：assertRegionTokens 对 tokens 缺失会显性失败，但没防「token 证据本身退化」：宿主未定义 alias token 时，`var()` 计算值回退为继承色（`.dsh-po-card` 的 color 即 primary），探针读到的 labelTertiary 与真实 meta/箭头的继承色相同，下面三组比较全部恒真，门禁保持绿。建议给 RegionTokens 增加哨兵字段（探针读一个必然未定义的 token），解析色等于哨兵即判失败，与「缺 token 证据时显式判失败而不是跳过」的口径对齐。
- **suggestion_code**（要点）：在 `tokens === null` 判空之后加

  ```ts
  if (tokens.labelPrimary === tokens.sentinel || tokens.labelTertiary === tokens.sentinel) {
    failures.push(`宿主未定义 --dsw-alias-label-primary/tertiary（解析色等于未定义哨兵 ${tokens.sentinel}）：token 级断言已退化`)
    return
  }
  ```

- **宿主判定**：见 §三 F4（**成立；但仅加哨兵不够**）。

---

## 三、宿主核实（逐条追证据）

核实方式：`git show <rev>:<path>` 读被审版本的真实 blob、读工作树、跑只读门禁；不执行 OCR 给出的任何代码。区分「源码事实」与「复现」。

### F1｜中｜已复现｜OCR 读的是旧 blob：`682121b` 上并存「可以删」与「必须补」，工作树已修

- **触发**：退役键仍在 zh/en 词典、但 §7 表行缺失（正是 M9 要拦的场景）。
- **被审版本（`682121b:scripts/check-locale-keys.mjs:333-339`）**：

  ```js
  for (const key of RETIRED_KEYS) {
    if (!zhKeys.has(key) || !enKeys.has(key) || !section7Keys.has(key)) staleRetired.push(key)
    if (zhKeys.has(key) && enKeys.has(key) && !section7Keys.has(key)) {
      problems.push(`${key}（在 RETIRED_KEYS 里，但 §7 表没有它的行）：退役键也必须登记在 §7 表里`)
    }
  }
  ```

  同一个键同时进 `problems` 和 `staleRetired`。后者打印语是「已不在词典或 §7 表里，**可以删**」（`check-locale-keys.mjs:471-474`），与「必须补登记」互斥。

- **检查**：读 `scripts/check-lib.mjs:35-41` 的 `failProblems` —— `problems` 非空时逐条 `console.error` 后 `process.exit(1)`，而 `staleRetired` 的打印在 `check-locale-keys.mjs:471` 即该调用之后，确为不可达分支（OCR 的判断正确）。
- **观察结果**：**O1 / O5 在 `682121b` 上成立**；O3 的「重复条件」也成立（`:334` 与 `:337` 各判一次 `zhKeys.has(key) && enKeys.has(key)`）。但工作树已有未提交修复（`git diff 682121b -- scripts/check-locale-keys.mjs`）：改为 `documentedValues === null` 提前 `continue`，缺词典 → `staleRetired.push` 后 `continue`，缺 §7 行 → 只 `problems`，并加注释「注意这里不能再同时 staleRetired.push」。**当前工作树不再有这条矛盾**，O1/O3/O5 均已失效。
- **判定**：OCR 意见本身正确，但**已迟于工作树修复**；这是 OCR 快照（26m48s 的运行窗口）与并发编辑的固有偏差，不构成本轮遗留问题。

### F2｜低｜成立｜`readOptimizeRegion` 顶注释仍宣称拦截 `summary`

- **源码事实**：`scripts/ui-optimize-probe.mjs:92-94`（工作树，`682121b` 同）注释写「同时确认区域头不是 summary/button，也没有 tabindex / role=button / aria-disabled」；`:112-119` 的 `headerInteractive` 只判 `BUTTON` / `tabindex` / `role=button` / `aria-disabled`，`tagName === 'SUMMARY'` 分支已被 `354174d` 删除。
- **判定**：**成立**。`CODING_STANDARDS.md:14`「失败要显性」的反面同理——注释宣称的拦截面与实际判定面不符，会让下一位维护者误判防线。修法二选一：恢复 `head.tagName === 'SUMMARY'` 守卫，或把注释改成只列四条实际条件（M11 之外的新增小项）。

### F3｜中｜成立｜删 `SUMMARY` 分支后，优化区头退化为 `<summary>` 不再被拦（OCR 分析段指出，未进意见列表）

- **源码事实**：`ui-optimize-probe.mjs:101` 的 `isDetails` 是「区域里有 `details`」即真，不是「区域本身是 `details`」。因此优化区若把区域头换成无 `tabindex` 的 `<summary>`，`isDetails` 仍为真，`headerInteractive` 四条路径全不命中 → `headerInteractive: false` → 断言机判「区域头不可交互」通过。旧代码的 `SUMMARY` 分支会拦。
- **判定**：**成立**，属 `M10` 修复的附带收窄（影响面小：优化区头当前是 `div`，且真机上改结构会同时触发区域头证据的其他断言）。归为新增低风险观察项，可与 F2 同一提交处理：**恢复 SUMMARY 守卫即同时消解 F2 与 F3**。

### F4｜中｜成立（且大于 OCR 所述）｜token 级绝对值的「不可达上限」：`var()` 未定义即被继承色冒充

- **触发**：宿主未定义 `--dsw-alias-label-primary/tertiary`，或三区颜色一起漂走。用户裁定 M1 的验收标准是「三区一起把 tertiary 改成 primary 时门禁要红」。
- **源码事实**：
  - 探针 `ui-optimize-probe.mjs:166-179` 用隐藏 span 读 `var(--dsw-alias-label-primary|tertiary)` 的 computed color，不判 token 是否真的定义。
  - `src/` 内这两个 token **只有 `var()` 引用、无定义**（`styles.ts:34/38/77/175/242/274/320/353` 用 primary，`:605` meta、`:612` 箭头用 tertiary），由宿主注入。
  - `.dsh-po-card { color: var(--dsw-alias-label-primary) }`（`styles.ts:77`）：继承色的默认来源正是**同一个 token**。token 未定义时真实元素的 `color` 与探针 span 的解析色都退化为继承值。
- **检查（关键推理）**：`--dsw-alias-label-primary` 与 `--dsw-alias-label-tertiary` **同时未定义**时，探针的两个解析色都等于卡片的继承色 → `tokens.labelPrimary === tokens.labelTertiary`；同时三区标题、箭头、meta 的 `color` 也全部是继承色 → 三组比较（`ui-probe-assert.ts:378-393`）全等 → **在 `case 3`（三区一起漂走）上判 PASS**。
- **观察结果**：OCR 的 O6/O7 指出「断言退化」，方向正确；但结论要再进一步——**O6 提议的「哨兵 token」方案只能覆盖「继承色 ≠ token」的情形，无法覆盖上面这个矩阵里永远无法闭合的一格**：

  | 场景                                                                 | 真实元素色 = 继承色 | token 色 = 继承色           | 加哨兵后门禁                           |
  | -------------------------------------------------------------------- | ------------------- | --------------------------- | -------------------------------------- |
  | `case 1` 三区都改 `.dsh-po-region-meta` 字面值                       | 否                  | 否                          | 红（内容比对兜住）                     |
  | `case 2` 一起改成另一个已定义 token                                  | 否                  | 否                          | 红（token 解析值不等）                 |
  | `case 3` tertiary/primary **都没定义**（探针自身无定义或宿主没注入） | 是                  | 是                          | **绿（哨兵也等于继承色，退化成自比）** |
  | `case 4` 三区一起**删掉** `color` 声明，继承卡片 primary             | 是                  | 否（宿主定义了 primary 时） | 红                                     |

  `case 3` 是探针自身缺陷（token 名字打错、宿主没注入、注册表为空）的镜像，也是本轮门禁真实可能踩到的形态。OCR 的修法（哨兵）对 `cases 1/2/4` 有效，只是在「所有 alias token 一起未定义」时仍绿。

- **判定**：**成立**。这是本轮最需要维护者决断的一项——不是「代码写错」，而是「token 级绝对值的证明力有上限，且这个上限恰好与 M1 用户裁定的验收条件重合」。最低成本的正向验证：`pnpm run verify:ui:host` 跑一次，确认 evidence 里 `regionLayout.tokens` 两个色值**彼此不等且都不等于 `.dsh-po-card` 的 color**，并留档；否则 `case 3` 无法从代码层面排除。

### F5｜中｜成立（OCR 未提，宿主补充）｜绝对值的判据依赖**渲染期通过门禁的类名**，测不出样式改挂到别的选择器

- **触发**：把 `color: var(--dsw-alias-label-tertiary)` 从 `.dsh-po-region-meta`（`styles.ts:602-606`）移到别的选择器，同时给 `.dsh-po-region-meta` + `.dsh-po-region-arrow` 加 `color: inherit`；标题不变。
- **源码事实**：`ui-probe-assert.ts:602` 的 `REGION_HEAD_SHARED_FIELDS` 含 `color` / `arrowColor` / `metaColor`，`case 4` 的四条路径全部要求「真实元素色 == 探针解析色」。当元素 color 为 `inherit` 时两者都在同一父链上解析，**渲染期通过门禁不变**。
- **检查与观察**：门禁无法区分「meta 靠自己的规则取 tertiary」与「meta 靠继承取 primary」——除非同时断言 meta/箭头色 ≠ 标题色。目前 `assertRegionTokens` 只做等值比较，没有这条反向不等式。
- **判定**：**成立**。属 M1 修复的证明力上限（与 F4 同族）。低成本补强：在 `assertRegionTokens` 里加一条 `header.metaColor !== header.color`（箭头同理），零新增证据字段、纯断言侧改动。

### F6｜低｜不成立｜「§7 行 malformed 时误报占位文案」

- **OCR 主张**：§7 行存在但列数不对时，键不进 `section7Keys`，会报「§7 表没有它的行」，真实问题其实是表格形状变了。
- **源码事实**：`collectDocumentedValues` 对行做形状校验；`check-locale-keys.mjs:445` 的 `failProblems` 在同一个 `problems` 集合上收口，malformed 行会先产生「表格形状」类问题。两条同时打印时，后者已把根因写在同一次输出里，定位不会被误导到「退役键少登记」。
- **判定**：**不成立**（文案层面可选优化，不构成缺陷）。形如「没有它的合法行」的措辞可以采，但优先级低于 F1–F5。

### F7｜中｜成立（OCR 覆盖面之外，宿主补充）｜`metaColor` 进互等表带来一个「合法降级也判红」的暴露面

- **源码事实**：`ui-optimize-probe.mjs:213-214` 的 `metaFontSize` / `metaColor` 取 `metaStyle?.fontSize ?? ''` / `color ?? ''`，`meta` 缺失时是空串；`RegionHead` 的 `meta` 是可选 prop（`Region.tsx:53-54`「没有时不渲染」），而 `06-ui.md:91` 要求三处 meta 槽位都存在。
- **判定**：**成立但非本轮回归**——`metaFontSize` 早就在 `REGION_HEAD_SHARED_FIELDS`（`8b31869` 版本已在），本轮加 `metaColor` 只是把同一降级面从字号扩展到颜色。既有断言 `:566-568`（「区域头 meta 颜色未采到」）已覆盖，无需新增动作。记录以说明「M1 修法不会引入新的误报路径」。

---

## 四、OCR Analysis（原文照录）

以下为 `analysis` 字段的 Markdown 原文（未改写、未删节；其小标题层级按原文保留在引用块中）。

> ### 结论
>
> 这轮 4 个提交把总审核报告的 5 项必修（M1、M3(b)、M9、M10、M14）全部落到代码，且实现方式与背景描述一致：探针补上 token 级绝对值断言堵住「三区一起漂」，锁定标记收敛到 `<summary>`，退役键判定从全文反引号改为 §7 表行并升级为硬失败，另有 OptRegion 行3 的纯注释修正。核心收益是把三类此前「门禁全绿但样式/登记已漂移」的场景变成显式红；兼容代价集中在证据 schema 与组件 props 的收紧，均为有意为之。
>
> ### 行为变化与影响
>
> | 场景                              | 之前                                                                                                                                          | 之后                                                                                                                                                          |
> | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | 三区 meta 颜色一起漂成 primary    | `metaColor` 被排除在三区互等字段外（`scripts/ui-probe-assert.ts` 旧 264 行注释），无 token 参照，门禁绿                                       | token 绝对值断言失败：「meta 颜色应等于 tertiary token」                                                                                                      |
> | 单区 meta 颜色漂移                | 同上，不拦                                                                                                                                    | `metaColor` 加入互等字段表，互等断言失败                                                                                                                      |
> | 折叠箭头元素整块丢失              | 探针回退读 `summary::before` 伪元素的 `none`，把「箭头丢失」读成「有箭头但不转」，两态比较失效且报错误导                                      | 探针读到空串，断言机显式硬失败「DONE 原始/历史区箭头未采到」                                                                                                  |
> | 退役键只留在退役注记、§7 表行被删 | 「已登记」按全文反引号判定，`06-ui.md` 注记里的 `` `history.title` `` 顶数；`staleRetired` 只打提示，值级比对静默少一行，门禁绿               | 判定收窄为 §7 表行键集，词典仍在但表行缺失 → 硬失败 `§7 表没有它的行`                                                                                         |
> | 运行期锁定区头光标                | `cursor: default` 挂在区头 `div`（不可点元素）且 `aria-disabled` 在 summary 与区头双重标注，summary 本身仍是 `pointer`（`styles.ts:376-378`） | 规则改挂 `.dsh-po-details > summary[aria-disabled='true']` / `.dsh-po-original > summary[aria-disabled='true']`，`cursor` 继承到标题与 meta；区头不再重复标注 |
>
> 关键机制细节：
>
> - **token 参照从现场读**：`ui-optimize-probe.mjs` 在卡片内挂临时隐藏 span，把 `var(--dsw-alias-label-primary/--dsw-alias-label-tertiary)` 应用后读解析色，随证据一起返回 `regionLayout.tokens`。主题切换或 token 色值调整时两侧读同一解析值，不会误报；若宿主未定义某 token，探针读到的继承值与真实元素颜色一致，同样不误报。缺 token 证据（旧证据 JSON、探针被改）时断言机显式判失败而不是跳过——这正是 M1 的成因。
> - **绝对值断言的耦合是规格要求**：标题=primary、箭头/meta=tertiary 来自 06 §5 / ADR-013 的既定契约（`styles.ts:600/605/612` 的三处 token 引用）；以后若规格有意改绑定，门禁需同步改，不是误报。
> - **箭头口径**：删掉的 `readOptimizeRegion` 里 `summary::before` 回退和 `head.tagName === 'SUMMARY'` 分支中，前者是修复本体；后者使 `headerInteractive` 只剩 BUTTON/tabindex/role=button/aria-disabled 四条路径——若优化区区域头结构退化为无 tabindex 的 `<summary>`，DONE 断言「区域头不应可交互」不再拦截（旧代码 SUMMARY 分支会拦），而 `ui-optimize-probe.mjs:93` 的注释仍写着「确认区域头不是 summary/button」。这是删旧分支的附带收窄，影响面小（优化区头当前是 `div`，且 `isDetails` 检查兜一部分结构回归），但注释与行为已不一致。
> - **退役键登记**：`RETIRED_KEYS` 目前仅 `history.title`，`06-ui.md:138` 仍保留 §7 表行，现状门禁不红；新判定只在未来删表行忘删词典/名单时转红，`staleRetired` 提示保留给「词典与表行都清了、只剩名单条目」的正当清理路径。
> - **门禁计数**：`quality-probe.mjs` 新增 1 条 `gate(`（退役键丢表行夹具），`CONTRIBUTING.md` 计数头 probes 104→105，与 `check-docs-counts.mjs` 对 `gate(` 调用的计数口径一致。
> - **M14**：仅 `OptRegion.tsx:161-163` 行3 注释改为准确描述（默认视图是 `pre.dsh-po-textbox.dsh-po-doc-md`、原文视图是 `textarea`），无行为变化。
>
> ### 兼容性后果
>
> - **证据 schema**：`OptimizeEvidence.regionLayout.tokens` 为新增字段，断言机对 `undefined`/`null` 均显式判失败。任何不带 tokens 的存档证据 JSON 重放评估都会转红——这是「失败要显性」的有意收紧，消费方仅断言机自身（探针每次现场采集即自带 tokens）。
> - **组件 API**：`RegionHeadProps.disabled` 删除，仓库内调用点只有 `Region.tsx` 与 `OptRegion.tsx`，均已同步；探针 `readOptimizeRegion` 的 `locked` 判定保留「head 或 summary 带 aria-disabled」的兼容读法，运行期/断言机对「优化区不带 aria-disabled、折叠区锁在 summary 上」的既有断言全部继续成立。
> - 新测试覆盖三条新失败路径（三区 meta 一起漂、单区漂移、缺 token 证据）与锁定标记归属，测试断言入口走 `data-*` 锚点与 STYLES 正则，`check-probe-selectors` 的拦截面不受影响。
>
> ### 验证与边界
>
> 以上行为均基于对新旧两侧源码的静态核对；本轮未执行任何门禁或测试。`test/ui-probe-assert.test.ts` 的新用例与 `quality-probe.mjs` 的新夹具（`docs-retired-norow.md` → 断言 `status !== 0` 且输出含 `§7 表没有它的行`）在源码层面与实现报错文本一致，但「探针在真实宿主里能否采到 tokens、现有证据是否全绿」未经运行确认。隐藏 span 在 `display:none` 下读 `getComputedStyle().color` 依赖浏览器对 `var()` 的 computed 值解析，属既定探针模式但未在本轮验证。
>
> ### Pre-merge maintainer decisions
>
> - **验收检查（建议合并前跑一次）**：`pnpm verify:full`（含 check-locale-keys、check-docs-counts 计数 105）+ `pnpm verify:ui`。通过条件：`check-locale-keys` 现状绿（`history.title` §7 行在位）、新夹具 gate 红、`ui-optimize-probe` 采集的 `regionLayout.tokens` 非空且三区颜色断言绿。
> - **小修（低优先）**：`ui-optimize-probe.mjs:93` 注释「同时确认区域头不是 summary/button」与删掉 SUMMARY 分支后的实际判定不符——要么恢复对 `head.tagName === 'SUMMARY'` 的守卫（保持旧拦截能力），要么把注释改成只列 BUTTON/tabindex/role/aria-disabled。
> - 无需另作选择：token 绝对值断言的绑定关系（primary/tertiary）与「缺证据即失败」均是规格既有契约（06 §5 / ADR-013），不是开放权衡。

### 对 Analysis 的一处纠正

Analysis「关键机制细节」第一条写「若宿主未定义某 token，探针读到的继承值与真实元素颜色一致，**同样不误报**」——把「不误报」当成了优点。但按 §三 F4 的矩阵，这恰恰意味着 `case 3`（primary/tertiary 同时未定义）下绝对值断言退化为自比、门禁保持绿。**「不误报」与「不漏报」在这里是同一枚硬币的两面**：M1 的验收要求是后者，而 Analysis 只论证了前者。这是本报告与 OCR Analysis 的唯一实质分歧。

---

## 五、宿主补充核实记录

| 检查                      | 命令                                                                  | 结果                                                                                                   |
| ------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 门禁计数与两个计数源一致  | `node scripts/check-docs-counts.mjs`                                  | `EXIT=0`，「计数一致：17 道门禁、**107** 项探针、5 步 verify」                                         |
| 文案键门禁现状            | `node scripts/check-locale-keys.mjs`                                  | `EXIT=0`，「96 条文案：96 条已登记、…1 条为退役保留」（`history.title` 的 §7 行在位）                  |
| 断言机单测                | `node --test test/ui-probe-assert.test.ts`                            | `tests 74 / pass 74 / fail 0`（含「区域头证据为空时 token 断言不空转」「缺少宿主 token 证据 → 失败」） |
| `failProblems` 是否先退出 | 读 `scripts/check-lib.mjs:35-41`                                      | `console.error` 后 `process.exit(1)`；`staleRetired` 打印在调用之后 → 不可达（F1 的机制确认）          |
| token 是否仓库内定义      | `grep` `--dsw-alias-label-(primary\|tertiary):` 于 `src/`、`scripts/` | 无定义，全部是 `var()` 引用 → 宿主注入，F4 成立                                                        |
| `isDetails` 语义          | 读 `scripts/ui-optimize-probe.mjs:101`                                | `region.querySelector('details')` 非空即真，非「区域自身是 details」 → F3 成立                         |

**本轮新增的可复现缺口（区别于 OCR 的 7 条）**：F5（绝对值的判据依赖渲染期类名，成分比较测不出改挂选择器）与 F4 的 `case 3` 退化，两条都不是 OCR 报出的，需要在合并前决定是否接受。

---

## 六、结论

**OCR 侧判定：`complete`，7 条意见（medium 2 / low 5，blocker 0 / high 0）。**

**宿主核实后的分布**：

| 归属                   | 条数   | 明细                                                                                                                            |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 已复现且已在工作树修复 | 3      | O1 / O3 / O5（同一事实：`staleRetired` 与 `problems` 并存）                                                                     |
| 成立、未修（待处理）   | 2      | F2 / F3（同一修法：恢复 `head.tagName === 'SUMMARY'` 守卫或改注释）                                                             |
| 成立、需维护者决断     | 3      | F4（token 未定义时绝对值退化为自比）、F5（绝对值测不出改挂选择器）、O6+O7 的哨兵方案上限                                        |
| 不成立                 | 1      | O7 的文案主张（F6）                                                                                                             |
| 记录、无需动作         | 2      | F7（`metaColor` 进互等表的降级面，既有断言已覆盖）、Analysis 的 `probes 104→105` 计数（已由 `check-docs-counts` 实测 107 确认） |
| 未覆盖但已人工补齐     | 3 文件 | `test/*.test.ts` ×2、`CONTRIBUTING.md`（OCR `default_path` / `unsupported_ext` 排除）                                           |

**最严重项：F4（中）——token 级绝对值断言在「alias token 同时未定义」时退化为继承色自比，门禁保持绿。**

具体：探针（`ui-optimize-probe.mjs:166-179`）读 `var()` 的 computed color 而不判 token 是否定义；`src/` 内 `--dsw-alias-label-primary/tertiary` 全是引用无定义；`.dsh-po-card` 的 `color` 即 primary token（`styles.ts:77`）。当两个 token 一起未定义时，探针解析色与三区真实颜色同为继承色，`assertRegionTokens`（`ui-probe-assert.ts:378-393`）三组等值比较全部成立——**M1 用户裁定要挡的「三区一起漂」，恰好在「探针自身读不到 token」这条路径上仍为绿**。这不是 M1 修法写错（等值关系本身正确），而是**「拿 token 当参照」的证明链有一个无法自我证伪的环节**：探针没有独立证据证明它读到的就是宿主 token 的真值。

**建议处置（按成本排序）**：

1. **合并前跑一次 `pnpm run verify:ui:host`，留档 evidence 里 `regionLayout.tokens` 的实际值**，确认 `labelPrimary !== labelTertiary` 且都不等于卡片 `color`。这一步能把 F4 的 `case 3` 从「理论可能」压成「已实测排除」，成本最低。
2. **采纳 O6+O7 的哨兵方案**（探针多采一个必然未定义的 token，断言机判「解析色 == 哨兵 ⇒ 宿主未定义 ⇒ 显性失败」）。能覆盖 `cases 1/2/4` 的退化形态；对「primary/tertiary 一起未定义」仍然无法闭合，属已知残余。
3. **F5 补一条反向不等式**（`metaColor !== color`、`arrowColor !== color`），零新增证据字段，把「靠继承取色」这条路径挡掉。
4. **F2 + F3 同一提交**：恢复 `head.tagName === 'SUMMARY'` 守卫（同时消解注释不符与拦截面收窄），或改注释并在计划里登记「优化区头退化为 summary 不再拦」为已知边界。

**M1 / M3(b) / M9 / M10 / M14 五项必修的实现本身**：`git show` 逐项核对无误——`metaColor` 已进 `REGION_HEAD_SHARED_FIELDS`（`ui-probe-assert.ts:278-290`）且注释已删「metaColor 除外」；`RegionHead` 不再接收 `disabled`（`Region.tsx:49-57`），`cursor` 规则挂 `.dsh-po-details > summary[aria-disabled='true']`（`styles.ts:592-595`）；退役键判定只认 §7 表行（`check-locale-keys.mjs:303-307`）；`summary::before` 回退已删、两区箭头未采到改判硬失败（`ui-probe-assert.ts:832-836`、`:859-863`）；`OptRegion.tsx:161-163` 注释与 `06-ui.md:83` 一致。四条意见（F2 / F3 / F4 / F5）都不在「修法写错」这一层，而在**证明力的边界**上。

---

## 七、复现边界

- **未运行**：`pnpm run verify:full`、`pnpm run verify:ui` / `verify:ui:host`（会起宿主、写工作区与端口）。因此 F4 的 `case 3`、F5 的成分比较均为**代码路径分析**，非实跑复现。
- **已运行**（只读）：`check-docs-counts.mjs`、`check-locale-keys.mjs`、`node --test test/ui-probe-assert.test.ts`，均不改文件、不联网、不起端口。
- **工作树漂移**：审核期间工作树出现了未提交的后续修复（`git diff 682121b --stat` → `check-locale-keys.mjs` +13/−2、`quality-probe.mjs` +18、`ui-probe-assert.ts` +5、`test/ui-probe-assert.test.ts` +4、`CONTRIBUTING.md` 计数 105→107）。OCR 审的是 `682121b` 的 blob，F1 因此被判「已在工作树修复」。这份漂移**不属于被审范围**，本报告只把它作为「OCR 意见是否仍然有效」的判据，不评价其质量。
- **未入库产物**：OCR 原始 JSON 在 `/tmp/ocr-out.json`；业务上下文在 `/tmp/ocr-background.txt`。两者都是临时件，随环境清理即可，本报告的 §二 / §四 已完整保留其内容。
