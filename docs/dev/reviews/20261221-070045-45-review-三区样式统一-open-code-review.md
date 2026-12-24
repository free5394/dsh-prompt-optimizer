# 三区样式统一 open-code-review 审核报告

- 审核范围：`91d8948..68518ba`（18 个提交，22 个文件，+1172 / -217）
- 审核方式：`/open-code-review`（OCR `ocr review` + 宿主逐条源码复核）
- 审核者：ocr-reviewer（team `three-region-review` 成员 t2）
- 性质：只读审核。本报告未修改 `src/` / `test/` / `scripts/`，未提交 commit。
- OCR 原始输出：`.scratch/review-t2/ocr-out.json`（259,896 字节）；finding 摘录：`.scratch/review-t2/comments-dump.txt`（154 行）

---

## 1. 执行过程（命令与退出码）

| #   | 命令                                                                                                                                                                                                | 退出码                                | 说明                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | `git log --oneline 91d8948..68518ba`                                                                                                                                                                | 0                                     | 18 个提交，与团队任务书一致                                                        |
| 2   | `git diff --stat 91d8948 68518ba`                                                                                                                                                                   | 0                                     | 22 files changed, 1172 insertions(+), 217 deletions(-)                             |
| 3   | `ocr review --from 91d8948 --to 68518ba --format json --audience agent --analysis --background`                                                                                                     | 0（后台 job `bash-9cafab097e9e4a0c`） | `review_status=complete`，12 findings / 12 文件，耗时 30m28s                       |
| 4   | `git show 91d8948:src/client/styles.ts`、`git show 91d8948:src/client/card/Region.tsx`、`git show 91d8948:scripts/ui-optimize-probe.mjs`                                                            | 0                                     | 基点对照，用于判定「本轮引入的回归」                                               |
| 5   | `grep -rn metaColor .`                                                                                                                                                                              | 0                                     | 确认 `metaColor` 是「采集了但从不判」的死证据                                      |
| 6   | `grep -rn "cursor" test/ scripts/`                                                                                                                                                                  | 0                                     | 确认 test/ 与 scripts/ 内无任何 cursor 断言（无既有断言可佐证或否证 F12 光标分叉） |
| 7   | `sed -n` 逐段复读 `scripts/check-locale-keys.mjs` / `scripts/ui-probe-assert.ts` / `scripts/ui-optimize-probe.mjs` / `scripts/quality-probe.mjs` / `src/client/card/*.tsx` / `src/client/styles.ts` | 0                                     | 逐条 finding 的行号级复核                                                          |

### 1.1 OCR 作业元数据（原样摘录）

```
review_status : complete
status        : complete
message       : Review complete: 12 finding(s) across 12 selected item(s).
summary       : { files_reviewed: 12, comments: 12, total_tokens: 5005125,
                  input_tokens: 4746585, output_tokens: 258540,
                  cache_read_tokens: 4372672, elapsed: "30m28s" }
llm           : { provider: "magpie", model: "magpie-40/auto/glm-5.3-flash" }
comparison    : mode=range  old=91d89485255a108cc81c69e86b0f0205541618e038e9397f0815c353bb0953a6
                          head=68518bad50e0b516f2a6e74d37fed642f3f7909f9f8c18b7bc9099cd5771e302
retry_report  : total_requests=152, retried=0, failed_requests=1, cancelled_requests=1
```

**Analysis 阶段失败（须知）**：

```
analysis_meta.execution_status : failed
analysis_meta.errors           : ["analysis timed out"]
analysis (len)                 : 0
analysis_raw (len)             : 0
```

`--analysis` 那一轮因 `context deadline exceeded` 超时，没有产出任何汇总文本。**这只影响 OCR 的自动综述段落，12 条 review findings 本身全部完整产出且已逐条复核**；本报告第 3 节的摘要由宿主人工撰写，替代缺失的 Analysis 段落。

其余 warning（1 条）：

```
{ file: "src/client/card/HistoryRegion.tsx,src/client/card/OptRegion.tsx,
         src/client/card/OriginalBlock.tsx,src/client/card/Region.tsx,src/client/styles.ts",
  type: "review_round_failed",
  message: "round 2: LLM completion error: caller deadline exceeded: context deadline exceeded" }
```

对应 `retry_report` 里两条失败请求（`memory_compression_task` 被取消、`main_task` 超时），文件路径与上述 5 个客户端文件一致。**这 5 个文件仍是本轮改动最集中的区域**（区域头收敛、meta 锚点统一、样式统一），该组结论的证据密度需要人工加权，详见第 6 节「覆盖与盲区」。

### 1.2 OCR 覆盖情况

`manifest.coverage`：

- selected = completed = 12，`failed = []`，`waived = []`，`reused = []`
- reviewed 12 文件：`src/client/styles.ts`、`src/client/card/Region.tsx`、`src/client/card/OptRegion.tsx`、`src/client/card/HistoryRegion.tsx`、`src/client/card/OriginalBlock.tsx`、`scripts/ui-probe-assert.ts`、`scripts/ui-optimize-probe.mjs`、`scripts/check-locale-keys.mjs`、`scripts/quality-probe.mjs`、`scripts/locale-retired.json`、`locale/zh.json`、`locale/en.json`
- excluded 10 项：`docs/spec/06-ui.md`、`docs/plans/20261220-235400-000-plan-三区样式统一.md`、`docs/spec/10-adr.md`、`GLOSSARY.md`、`CONTRIBUTING.md`、`AGENTS.md`、`docs/reviews/20261221-052837-805-review-三区样式统一-最终交付汇总.md`（`unsupported_ext`）；`test/locale.test.ts`、`test/ui-probe-assert.test.ts`、`test/card-render.test.ts`（`default_path`）

**excluded 造成两处盲区**，宿主已用只读手段补齐：

| 盲区                                                                           | OCR 未覆盖的原因                 | 宿主补齐方式                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/*.ts` 三个文件（205 + 10 行本轮改动）                                    | `default_path`（非默认评审路径） | 手工比对断言点：`test/card-render.test.ts:429`/`:1513`/`:1582` 断言区域头 `tagName==='DIV'`；`:2344-2360` 三区区域头子节点序列 `['arrow','title','meta']`、箭头为真实元素且 `aria-hidden=true`、`STYLES` 不含 `summary::before`；`:2402` 无 `border-bottom`、`:2408` `gap:8px`；`:2410+` `.dsh-po-doc-md` `min-height:160px` 而 `.dsh-po-textbox` 无 |
| `docs/spec/06-ui.md`、`docs/plans/...`、`docs/spec/10-adr.md` 等 7 个 Markdown | `unsupported_ext`                | 人工对照规格口径（`06-ui.md:83` 探针锚点行、`:138` §7 表行、`:207` 表后注记；计划 `:171`/`:179`/`:180`/`:219`/`:232`/`:246`/`:248`）                                                                                                                                                                                                                 |

---

## 2. 发现清单（逐条编号，OCR 顺序；已逐条对照源码核实）

合计 12 条：**Reproduced 11 条 / Uncertain 0 条 / 证据相抵 1 条**。

严重度分布：medium 2 条（F11、F12），low 10 条。

### 2.1 Reproduced（核实成立）

#### F1 — `scripts/ui-probe-assert.ts:274-276` · low · test · 采集了但从不判的死证据 `metaColor`

**OCR 结论**：`metaColor` 被采集进 `RegionHeadStyle` 却被排除在 `REGION_HEAD_SHARED_FIELDS` 之外，也没有任何绝对值断言，属于「采集了但从不判」的死证据。

**核实**：

- `scripts/ui-probe-assert.ts:239` 声明 `readonly metaColor?: string`，但 `REGION_HEAD_SHARED_FIELDS`（`:265-276`，11 项：fontSize / fontWeight / lineHeight / color / headGap / headMarginBottom / arrowFontSize / arrowColor / arrowGap / metaFontSize）不含它；
- `scripts/ui-probe-assert.ts:264` 注释明写「区域头参与三区互等的字段（`region` / `title` / `metaColor` 除外）」；
- 全仓 `grep -rn metaColor` 只有 5 处：`scripts/ui-probe-assert.ts:239`、`:264`、`scripts/ui-optimize-probe.mjs:196`（`metaColor: metaStyle?.color ?? ''`）、`test/ui-probe-assert.test.ts:30` 与 `:46`（基线值 `'rgb(132, 138, 148)'`）——**没有任何一处对它做判定**；
- 与 `scripts/ui-optimize-probe.mjs:194-196` 的采集注释「meta 槽位：三区都得有，尺寸与颜色一致」自相矛盾；
- 附带：`arrowColor` 同样只参与互等、无绝对值兜底，目前仅靠 `arrowFontSize === '11px'` 的绝对值断言间接覆盖「选择器失效」场景。

**判定**：成立。附带说明——计划 `docs/plans/20261220-235400-000-plan-三区样式统一.md:219`（字段清单含 `metaColor`）与 `:232`（「三区 headers 去掉 region / title / metaColor 后逐项严格相等」）说明**豁免是有意为之**，因此这不是「实现漏做」，而是「设计豁免与采集注释不一致」：注释说要比颜色，实现不比。

**建议修法**：把 `metaColor` 加进 `REGION_HEAD_SHARED_FIELDS`（三区 meta 颜色必须相等），或删掉采集项并在接口注释写明豁免依据。同一处建议给 `arrowColor` 补一条绝对值兜底。

---

#### F2 — `scripts/ui-optimize-probe.mjs:142-143` · low · documentation · 注释与实现不一致

**OCR 结论**：注释称优化区正文取 `[data-dsh-po-opt-region] [data-dsh-po-result]`，实现却是 `pre[data-dsh-po-result]`。

**核实**：

- 文档注释（`:142-143`）写「优化区 `[data-dsh-po-opt-region] [data-dsh-po-result]`」；
- 实现 `scripts/ui-optimize-probe.mjs:204` 是 `pre[data-dsh-po-result]`——加 `pre` 是为了避开「原文」视图的 `textarea`（`src/client/card/OptRegion.tsx:181-183` 的 `<textarea className="dsh-po-src-edit" data-dsh-po-result="">` 与结果框 `:170` 共用同一锚点），这一点在 `:815-816` 有说明，但 `:142-143` 的注释没跟上；
- 照注释改选择器会把 `textarea` 误采进来（几何与只读框不同）；
- 附带结构问题：`bodyNodes`（`:199-207`）与 `bodies`（`:208-231`）是两次独立 `map`，靠 index 隐式对齐，中间插入任何过滤都会静默错位。

**判定**：成立。

**建议修法**：把注释改成实现口径（`pre[data-dsh-po-result]`，并写明「避开原文视图的 textarea」）；`bodyNodes` 与 `bodies` 合并为一次 map，或让 `bodies` 直接由 node 自查取值。

---

#### F3 — `scripts/ui-optimize-probe.mjs:817-818` · low · style · 新增 ID 选择器违背「选择器优先 data-*」（部分成立）

**OCR 结论**：切「结果」视图用 ID 选择器 `#dsh-po-result-tab-result`，违背仓库硬约束；`waitForTimeout(200)` 是固定魔数等待。

**核实**：

- `CODING_STANDARDS.md:15`「选择器优先 data-*，不断言文案」，且「宿主界面探针里改用类名定位（`.dsh-po-xxx`）同样不行」；
- 该约束已被机械化为 `scripts/check-probe-selectors.mjs`：文件正则 `/^ui-[^/]*\.mjs$/`、类名正则 `/\.dsh-po-[a-z]/i`，**只拦类名选择器，ID 选择器未覆盖**；注释里的例外是 `#dsh-po-config-*` 这类 `<label htmlFor>` 绑定目标；
- 本轮新增行 `scripts/ui-optimize-probe.mjs:818` 确实用 `#dsh-po-result-tab-result`；
- 但**模式沿用基线**：基点 `git show 91d8948:scripts/ui-optimize-probe.mjs` 第 494 / 502 / 669 行已使用 `#dsh-po-result-tab-edit` / `#dsh-po-result-tab-result`，HEAD 对应行 552 / 560 / 727 / 818 —— 818 行的区别只是**本轮新增的一个实例**；
- 全仓**没有** `data-dsh-po-result-tab` 这类锚点（`src/client/card/OptRegion.tsx` 未提供），所以 OCR 建议的 `[data-dsh-po-result-tab="result"]` 目前无处可落；
- `waitForTimeout(200)` 的用途注释已写明「只在等样式落定」（`:815-816` 上下文），视图就绪本身由前置 `waitForSelector` 保证——魔数有依据但无自动化守卫。

**判定**：**部分成立**。违反 `CODING_STANDARDS.md:15` 的字面口径属实（新增实例），但门禁未覆盖 ID、且属基线既有模式，不构成本轮新引入的缺陷类别。OCR 建议的写法在本轮无对应锚点可落，需连带在 `src/client/card/OptRegion.tsx` 补锚点才成立——超出只读审核范围。

**建议修法**（列入后续批次，非本轮阻塞）：在 `OptRegion.tsx` 给分段控件补 `data-dsh-po-result-tab="result|edit"` 锚点，探针改用 data-* 选择器；或把 `check-probe-selectors.mjs` 的拦截面从类名扩到本仓库自有 id 前缀。

---

#### F4 — `scripts/quality-probe.mjs:334-335` · low · test · 放行 gate 断言绑定中文汇总措辞

**OCR 结论**：放行 gate 的正则 `/1 条为退役保留/` 绑定实现侧中文汇总文案的措辞与计数格式。

**核实**：

- `scripts/quality-probe.mjs:334-335`：`result.status === 0 && /1 条为退役保留/.test(result.output)`；
- 被绑定的措辞在 `scripts/check-locale-keys.mjs:424-431`：`${[...RETIRED_KEYS].filter((key) => zhKeys.has(key)).length} 条为退役保留`；
- 「1 条」的成立依赖夹具前提——`zhRetired` 里恰好只有 `history.title` 落在退役名单且在词典中；
- **反向 gate（`scripts/quality-probe.mjs:341-352`）已核对与实现报错一致**：断言 `status !== 0` 且输出含 `history.title` 与 `RETIRED_KEYS`，与 `check-locale-keys.mjs` 的实际报错文本相符，此处无问题。

**判定**：成立（措辞耦合问题）。

**建议修法**：改为断言退役键名出现在输出里（与同文件其它 gate 的 `/a\.dead/`、`/a\.ghost/` 键名风格一致），措辞漂移时更稳健、失败信息也更可读。

---

#### F5 — `scripts/check-locale-keys.mjs:96-98` · low · maintainability · 退役名单加载无格式校验

**OCR 结论**：`RETIRED_KEYS` 加载无格式校验，误写成对象时抛「not iterable」、误写成 JSON 字符串时被拆成单字符集合。

**核实**（`scripts/check-locale-keys.mjs:96-98`）：

```js
const RETIRED_KEYS = new Set(
  JSON.parse(readFileSync(new URL('./locale-retired.json', import.meta.url), 'utf8')),
)
```

- 文件缺失时 `readFileSync` 抛带路径的 `ENOENT`，尚可定位；
- 内容误写成对象 → `new Set(非可迭代值)` 抛 `not iterable`，报错与「名单文件写坏了」无关，排障成本高；
- 内容误写成 JSON 字符串（如 `"history.title"`）→ `new Set("history.title")` 拆成字符集合 `{h,i,s,t,o,r,.,l}`，**退役机制静默失效**（既不会放行死键，也不会报错），这是最坏情形。

**判定**：成立。

**建议修法**：解析后校验「字符串数组」，不符时给出指向 `scripts/locale-retired.json` 的明确错误信息。

---

#### F6 — `scripts/check-locale-keys.mjs:365-367` · low · performance · 退役引用扫描二次读盘

**OCR 结论**：`retiredSources` 对 `scanned` 全量文件二次 `readFileSync`，而内容在上方 `sources` 中已读过一次。

**核实**：

- `scripts/check-locale-keys.mjs:346`：`const sources = scanned.map((path) => readFileSync(join(repoRoot, path), 'utf8'))`；
- `scripts/check-locale-keys.mjs:365-367`：`retiredSources` = `scanned.filter(...).map((path) => readFileSync(join(repoRoot, path), 'utf8'))` —— **同一批文件第二次读盘**；
- 文件量增大后是双倍磁盘 IO。

**判定**：成立。

**建议修法**：`sources` 构建时保留 `path → content` 对应关系，`retiredSources` 直接按路径过滤复用（OCR 给出的 `sourcesWithPath` 改法可用）。

---

#### F8 — `src/client/card/HistoryRegion.tsx:75-79` · low · maintainability · 三区各自手写 meta 外壳

**OCR 结论**：三区各自手写同一份 meta 外壳（`className="dsh-po-region-meta"` + `data-dsh-po-region-meta=""`），公共类名与公共锚点应收进 `RegionHead`。

**核实**——三处外壳：

| 文件                                | 行    | 外壳                                                                                               |
| ----------------------------------- | ----- | -------------------------------------------------------------------------------------------------- |
| `src/client/card/OriginalBlock.tsx` | 32-33 | `className="dsh-po-region-meta"` + `data-dsh-po-region-meta=""` + `data-dsh-po-original-count=""`  |
| `src/client/card/HistoryRegion.tsx` | 76-77 | `className="dsh-po-region-meta"` + `data-dsh-po-region-meta=""` + `data-dsh-po-history-count=""`   |
| `src/client/card/OptRegion.tsx`     | 70-71 | `className="dsh-po-region-meta"` + `data-dsh-po-region-meta=""` + `data-dsh-po-opt-region-meta=""` |

而 `src/client/card/Region.tsx:71-93` 的 `RegionHead` 已统一承接了箭头 span、标题 span（`data-dsh-po-region-title`）与 meta 插槽（`{meta === undefined ? null : meta}`），**唯独 meta 的公共外壳没收进去**——与「三区共用 RegionHead」的收敛方向不完全一致。

**判定**：成立。本轮 `e14da75 refactor(client): 区域头 meta 槽位补共用 data-dsh-po-region-meta 锚点` 已经统一了锚点，但统一动作停在锚点层、外壳仍三处手写，属于收敛未完成。

**建议修法**：`RegionHead` 增加 `metaAnchor`（或 `meta` 直接接收节点）参数，由组件渲染公共类名与公共锚点，三区只传专属锚点。

---

#### F9 — `scripts/check-locale-keys.mjs:322-324` · low · bug · 退役键登记校验用全文反引号扫描而非 §7 行键集

**OCR 结论**：退役键的登记校验用的是全文反引号扫描的 `documented`（任意正文提及都算登记），而非 §7 文案表本身的行键集；漏洞是删了 §7 表行但保留表后注记时，`documented.has(key)` 仍为 true，既不触发 `staleRetired`，该键在 `documentedValues.rows` 里也没有行，值级比对随之静默消失。

**核实**：

- `scripts/check-locale-keys.mjs:322-324`：

```js
for (const key of RETIRED_KEYS) {
  if (!zhKeys.has(key) || !enKeys.has(key) || !documented.has(key)) staleRetired.push(key)
}
```

- `documented` 来自 `collectDocumentedKeys`（`:220-230`），用全文反引号正则 `/`([^`\n]+)`/g` 扫描，**正文任何位置提到该键都算登记**；
- 而本脚本 `:89-94` 的注释宣称口径是「退役键必须同时在 zh、en 词典与 **06-ui.md §7 表**里（值级比对照常做）」——**注释与实现口径不符**；
- 规格现状：`docs/spec/06-ui.md:138` 有 `history.title` 的 §7 表行，`:207` 表后还有一段注记，内含反引号 `history.title`（「已退役…按决定保留词典与本表待清理批次删除」）；
- **漏洞路径可复现**：清理批次若只删 `:138` 的 §7 行、保留 `:207` 的注记 → `documented.has('history.title')` 仍为 true → 不报 `stale`；同时 `collectDocumentedValues`（`:243-266`，解析 `## 7. ` 表）返回的 `rows` 里没有该键 → 值级比对（`:390-420`，走 `documentedValues.rows`）静默消失 → **退役键的中英文案从此可以漂移而门禁全绿**。

**判定**：成立（本轮新增的退役键机制上的真实门禁漏洞）。

**建议修法**：为退役键单独用 §7 行键集（由 `collectDocumentedValues(docText)?.rows` 收集）判定登记与值级一致性，或把 `staleRetired` 判定收窄到 §7。OCR 给出的 `section7Keys` 改法可用。

---

#### F10 — `scripts/ui-optimize-probe.mjs:112-117` · low · other · `summary::before` 回退分支与 `tagName==='SUMMARY'` 分支已成死代码

**OCR 结论**：本轮把三区箭头统一为真实元素 `span[data-dsh-po-region-arrow]`（`styles.ts` 已删 `summary::before` 规则），`summary::before` 回退分支自此不可达；`headerInteractive` 判断里的 `head.tagName === 'SUMMARY'` 分支同死；残留的 `::before` 回退会在箭头意外缺失时静默测到一个不存在的伪元素（transform 恒为 `'none'`），掩盖回归。

**核实**（`scripts/ui-optimize-probe.mjs:112-120`）：

```js
let arrowTransform = ''
if (arrow !== null) {
  arrowTransform = window.getComputedStyle(arrow).transform
} else if (summary !== null) {
  arrowTransform = window.getComputedStyle(summary, '::before').transform
}
const headerInteractive =
  head !== null &&
  (head.tagName === 'SUMMARY' || ...
```

- `readOptimizeRegion` 的调用点只有三处（`:800` / `:809` / `:854`），全部是**优化区**；
- 优化区区域头恒由 `RegionHead`（`src/client/card/Region.tsx:71-93`）渲染真实箭头 span → `arrow === null` 不会发生 → `::before` 分支不可达；
- 区域头现在是 `div`（`src/client/card/Region.tsx:75`）→ `head.tagName === 'SUMMARY'` 也不可达；
- 关键危害：若箭头 span 因重构丢失，`arrow === null` → 回退分支取 `::before` 的 transform → 恒为 `'none'` → **探针读到的是「一个不存在的伪元素」，而不是空串**，断言机 `arrow === '' || 'none'` 这类兜底也就不会触发，回归被静默掩盖；
- `src/client/styles.ts` 本轮已删两条 `summary::before` 规则（基点 `:386-397`），`test/card-render.test.ts:2344-2360` 也已断言 `STYLES` 不含 `summary::before`——**实现与测试都已收敛，只有探针的残留分支没跟上**。

**判定**：成立（死分支，且掩盖能力与 `CODING_STANDARDS.md:16`「探针观测值必须从现场读，不得回填期望常量」相抵触）。

**建议修法**：删掉 `::before` 回退分支，箭头缺失时让 `arrowTransform` 落到 `''`，交给既有断言兜住；同时清理 `tagName === 'SUMMARY'` 死分支。

---

#### F11 — `scripts/ui-optimize-probe.mjs:825-826` · medium · maintainability · 恢复默认态用无条件 toggle，原始区缺采后断言

**OCR 结论**：恢复默认态用的是无条件 toggle，`clickRegionSummary` 只会翻转 `open`；当前流程下这两次点击确实是「折回」，但依赖前置流程的状态前提；历史区有 `historyCollapsedBeforeRun` 的 `open===false` 断言兜底，**原始区却没有对应的采后断言**（第三轮运行期只断言 `locked`，不断言 `open`），污染会静默进入运行期证据。

**核实**：

- `scripts/ui-optimize-probe.mjs:826-827`：

```js
await clickRegionSummary(originalDetails)
await clickRegionSummary(historyDetails)
```

- `clickRegionSummary`（`:786-797`）只做 click + `waitForTimeout(250)` + `waitForTimeout(150)`，**只翻转 `open`，不设态**；
- 前置状态：`:804` 展开原始区、`:811-812` 展开历史区 —— 所以当前流程下这两次点击恰好是「折回」；但这是**隐式依赖**前面编辑/迭代步骤的状态，一旦前置流程调整（例如原始区停在折叠态），「恢复折叠」会变成「展开」；
- **兜底不对称**：
  - 历史区有 `scripts/ui-probe-assert.ts:809-813`：`historyCollapsedBeforeRun.open !== false` → 报「DONE 历史区运行前应已折叠回默认态」；
  - **原始区没有对应断言**：第三轮运行期 `scripts/ui-probe-assert.ts:675-679` 只判 `running.original.locked !== true`，**不判 `open`**；全仓也不存在 `originalCollapsedBeforeRun` 之类字段。
- 附带的第二个子点：本次采样依赖「此刻历史区已有至少一个历史组」这一不变量（`scripts/ui-optimize-probe.mjs:774` 注释说明第二轮点「优化」生成第二组后历史区才首次有历史组）。前置流程变化时 `bodies` 会因历史区 `present=false` 报「三区正文容器缺失」，失败信息无法区分「样式回归」与「流程前提丢失」。

**判定**：成立（medium）。

**建议修法**：显式设态或先读 `open` 再决定是否点击（`open===true` 才点击折回）；补一条与 `historyCollapsedBeforeRun` 对称的原始区采后断言；采样处加历史组存在性前置校验或注释。

---

#### F12 — `src/client/card/Region.tsx:75-77` · medium · bug · `aria-disabled` 重复标注 + 锁定光标语义分叉（本轮引入的回归）

**OCR 结论**：`RegionHead` 在内部 `div` 上渲染 `aria-disabled="true"`，但同一禁用态已由 `regionToggleProps` 在外层 `<summary>` 上标注过；重复携带会让读屏重复播报「不可用」；且 `.dsh-po-region-head[aria-disabled='true'] { cursor: default }` 随类名迁到内层 `div` 后，`summary` 自身仍保留 `cursor: pointer`，锁定态光标语义分叉。

**核实**——两条独立的问题：

**(a) 重复标注**

- `src/client/card/Region.tsx:75-78`：`RegionHead` 根元素 `<div className="dsh-po-region-head" data-dsh-po-region-head="" {...(disabled ? { 'aria-disabled': 'true' as const } : {})}>`；
- `src/client/card/Region.tsx:126`：`<RegionHead title={title} meta={meta} open={open} disabled={locked} />` —— 折叠区把 `locked` 传成 `disabled`；
- `src/client/card/Region.tsx:40`（`regionToggleProps`）：`...(locked ? { 'aria-disabled': true as const } : {})` —— 外层 `<summary>` **已经**标注了同一禁用态；
- 结果：锁定时 `<summary aria-disabled="true">` 与内层 `<div aria-disabled="true">` 祖先/后代重复携带；
- 规格口径 `docs/spec/06-ui.md:83` 只要求「运行期原始区与历史区 `summary` 带 `aria-disabled="true"`，优化区区域头为 `div`、无 `aria-disabled` / `tabindex`」——**内层 div 的 `aria-disabled` 属规格外新增标记**；
- 优化区路径无此问题：`src/client/card/OptRegion.tsx:66-72` 调 `RegionHead` 时不传 `disabled`，故 `aria-disabled` 不渲染，与 `test/card-render.test.ts:429`/`:1514` 的「优化区头 `aria-disabled === null`」断言一致。

**(b) 锁定光标语义分叉（本轮引入的回归）**

- `src/client/styles.ts:592-594`：`.dsh-po-region-head[aria-disabled='true'] { cursor: default; }`；
- `src/client/styles.ts:376-380`：`.dsh-po-details > summary, .dsh-po-original > summary { cursor: pointer; list-style: none; }` —— **summary 上的 pointer 规则仍在**；
- 基点对照 `git show 91d8948:src/client/card/Region.tsx`：区域头类名直接挂在 `<summary className="dsh-po-region-head" data-dsh-po-region-head="">` 上 → 基点 `.dsh-po-region-head[aria-disabled='true']{cursor:default}` **命中 summary**，锁定时光标确实变 default；
- HEAD 把类名迁到内层 `div` 后，`[aria-disabled='true']` 也随之迁到内层 div，**summary 仍是 `cursor: pointer`** → 锁定态（点不动）却显示可点光标；
- 旁证：`test/` 与 `scripts/` 内**无任何 cursor 断言**（`grep -rn "cursor" test/ scripts/` 为空），所以这条回归不会被现有门禁或用例捕获。

**判定**：成立（medium，**本轮最严重项**）。这是本轮唯一的、由「区域头收敛为共用 `RegionHead`」这一重构直接引入的**用户可感知行为回归**（锁定态光标错示），其余各条多为可维护性、注释一致性或门禁健壮性问题。

**建议修法**：`RegionHead` 不再渲染 `aria-disabled`（锁定语义由 `<summary>` 独自承担，与 `06-ui.md:83` 的口径一致）；光标规则改挂到 summary 的 `aria-disabled` 上（如 `.dsh-po-details > summary[aria-disabled='true']`），避免重复标注与规则落空。注意 `src/client/card/Region.tsx:64-70` 的组件注释「区头自己只带 `aria-disabled`」需同步更新。

---

### 2.2 Uncertain（无法在本回合完全裁决，需维护者判断）

无。12 条 finding 全部在只读范围内给出了可裁决的证据（要么在本仓源码中找到对应行并确认，要么找到直接相抵的证据并归入 2.3）。

需要维护者做**取舍判断**（而非事实判断）的只有 F1（豁免口径二选一）与 F3（改锚点 vs 扩门禁），两者在第 6 节「Pre-merge maintainer decisions」列出。

### 2.3 证据相抵（OCR 声明被本机证据否定，从默认发现清单剔除，保留原始记录）

#### F7 — `src/client/card/Region.tsx:125-127` · low · other · `<summary>` 内 `<div>` 违反 phrasing content

**OCR 结论**：`<summary>` 的内容模型是 phrasing content，`RegionHead` 渲染的块级 `<div>` 严格说不符合规范；建议改成 `<span className="dsh-po-region-head">`。

**核实**：

- 规范层面的担忧**属实**：`<summary>` 的内容模型是 phrasing content，`<div>` 是 flow content，确属不合规；
- 但**照 OCR 建议改动会直接打破本轮既有用例**：
  - `test/card-render.test.ts:429`：优化区区域头 `tagName === 'DIV'`；
  - `test/card-render.test.ts:1513`：同上（另一处）；
  - `test/card-render.test.ts:1582`：运行期优化区区域头 `tagName` 断言；
  - 另 `test/card-render.test.ts:2344-2360` 的三区区域头结构断言也按 `DIV` 建模；
- 计划 `docs/plans/20261220-235400-000-plan-三区样式统一.md:179` 明确选定 `RegionHead` 子组件方案并以 `div` 落地，规格 `docs/spec/06-ui.md:83` 亦写明「优化区区域头为 `div`」——**改成 `span` 属于对本轮已定设计的偏离，超出「修一条 lint 级发现」的范围**；
- 浏览器与 jsdom 均容忍该渲染，**无实际可访问性故障证据**。

**判定**：**不成立（证据相抵）**。规范层面的担忧可留档，但本轮不建议改——若要改，需同步改 `test/card-render.test.ts` 的 4 处断言、计划与规格，属设计变更而非缺陷修复。

---

## 3. 摘要（替代 OCR 缺失的 Analysis 段落）

OCR 的 `--analysis` 轮次超时失败，本节由宿主人工撰写。

**总体结论：本轮「三区样式统一」提交的代码质量整体良好，12 条 finding 中 11 条成立，但多数为 low 级的可维护性 / 注释一致性 / 门禁健壮性问题；唯一的 medium 级用户可感知回归是 F12（锁定态光标语义分叉 + `aria-disabled` 重复标注），另有 F9 是新引入的退役键机制门禁漏洞。**

要点归纳：

1. **重构方向正确，收敛基本到位**。三区区域头统一到 `RegionHead`（`src/client/card/Region.tsx:50-93`），箭头从 `summary::before` 伪元素换成真实 `span[data-dsh-po-region-arrow]`（解决伪元素吃不到 flex `gap` 的老问题），三区正文容器统一到 `.dsh-po-textbox`（`src/client/styles.ts:385-398`），meta 槽位补齐共用 `data-dsh-po-region-meta` 锚点。计划 `:179`/`:246` 描述的目标基本达成。

2. **最大的问题出在「类名迁移」这一步的副作用**（F12）。`.dsh-po-region-head` 从 `<summary>` 迁到内层 `<div>` 时，把 `aria-disabled` 也一起搬走了，但 `summary` 上的 `cursor: pointer` 规则没跟着调整 → 锁定态光标错示；同时祖先与后代重复携带 `aria-disabled`。这是本轮引入、且**现有测试完全无法捕获**（`test/`、`scripts/` 内无 cursor 断言）的回归。

3. **探针与断言机的收敛落后于实现**（F2、F10、F11、F1）。本轮已把 `summary::before` 从样式和用例里删干净，但探针里留了不可达的 `::before` 回退分支（F10，**会掩盖箭头丢失的回归**）；探针注释与实现的正文选择器口径不一致（F2）；探针用无条件 toggle 恢复默认态且原始区缺采后断言（F11，**污染会静默进入运行期证据**）；`metaColor` 采集了但从无任何判定（F1）。

4. **新引入的退役键机制有一个真实漏洞**（F9）。`check-locale-keys.mjs` 的退役键登记校验用全文反引号扫描判定，而非 §7 表行键集；配合 `docs/spec/06-ui.md:207` 的表后注记，形成「删 §7 行但留注记 → 门禁不报 stale → 值级比对静默消失」的路径，退役键文案从此可漂移而门禁全绿。

5. **门禁脚本自身的健壮性**（F5、F6、F4）。退役名单文件无格式校验（误写成字符串会静默失效）、退役引用扫描二次读盘、放行 gate 断言绑定中文汇总措辞。

6. **规格与实现的一致性风险**（F8）。三区 meta 外壳仍各写一份，`RegionHead` 的收敛停在锚点层，未收编公共类名与公共锚点。

7. **OCR 覆盖存在盲区**（见第 6 节）。本轮改动量最大的 `test/` 三个文件（215 行改动）与全部 Markdown 规格/计划文档均未被 OCR 评审，宿主已用只读手段补齐，但 OCR 的第 2 轮恰好在 5 个客户端文件上超时失败，结论密度需人工加权。

---

## 4. 复核命令记录（只读验证）

```bash
# 范围与提交
git log --oneline 91d8948..68518ba                       # 18 commits
git diff --stat 91d8948 68518ba                          # 22 files, +1172 / -217

# 基点对照（判定「本轮引入的回归」）
git show 91d8948:src/client/styles.ts
git show 91d8948:src/client/card/Region.tsx
git show 91d8948:scripts/ui-optimize-probe.mjs

# 死证据 / 断言缺口
grep -rn metaColor .                                     # 5 处，全为采集或注释，无判定
grep -rn "cursor" test/ scripts/                          # 空 → 无 cursor 断言

# 逐条复核的源码锚点
sed -n '374,400p;582,616p' src/client/styles.ts
sed -n '34,47p;71,93p;115,131p' src/client/card/Region.tsx
sed -n '94,99p;318,326p;344,348p;363,368p' scripts/check-locale-keys.mjs
sed -n '110,120p;140,146p;199,231p;786,797p;813,828p' scripts/ui-optimize-probe.mjs
sed -n '236,242p;262,295p;322,343p;351,376p;655,687p;735,813p' scripts/ui-probe-assert.ts
sed -n '330,352p' scripts/quality-probe.mjs
sed -n '60,80p' src/client/card/OriginalBlock.tsx
sed -n '70,85p' src/client/card/HistoryRegion.tsx
sed -n '60,80p;180,190p' src/client/card/OptRegion.tsx

# 规格与计划口径
grep -n "^## 7\|history.title" docs/spec/06-ui.md        # :138 §7 行 / :207 表后注记
sed -n '83p' docs/spec/06-ui.md                            # 探针锚点行口径
sed -n '171p;179p;180p;219p;232p;246p;248p' docs/plans/20261220-235400-000-plan-三区样式统一.md

# OCR 元数据
node -e "const d=require('./.scratch/review-t2/ocr-out.json'); ..."
```

---

## 5. Analysis（OCR 原样渲染）

**OCR 的 Analysis 阶段未产出内容**，此处如实记录原始状态而非渲染空白段落：

```
analysis_meta.execution_status : "failed"
analysis_meta.errors           : ["analysis timed out"]
analysis                       : ""   (length 0)
analysis_raw                   : ""   (length 0)
manifest.declared_completion   : "unknown"
```

对照的 Review 阶段原始字段（正常产出）：

```
review_status : "complete"
status        : "complete"
message       : "Review complete: 12 finding(s) across 12 selected item(s)."
```

第 3 节「摘要」为宿主人工撰写的替代 Analysis 段落，内容全部基于已逐条核实的 12 条 finding，不含 OCR 之外的推测。

---

## 6. 覆盖与盲区

| 维度           | 覆盖情况                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCR 评审文件   | 12 / 22（详见 1.2）                                                                                                                                           |
| OCR 未评审文件 | `test/locale.test.ts`（10 行）、`test/ui-probe-assert.test.ts`（205 行）、`test/card-render.test.ts`（`default_path`）；7 个 Markdown（`unsupported_ext`）    |
| 宿主补齐       | 手工比对 test 断言点与规格/计划口径（见 1.2 表格与第 2 节各条「核实」）                                                                                       |
| OCR 超时失败   | 第 2 轮在 5 个客户端文件（Region / OptRegion / HistoryRegion / OriginalBlock / styles.ts）上超时 —— 该组是本轮改动最集中的区域                                |
| 未执行验证     | 本轮**未运行** `pnpm run verify:full` / `verify:ui`（只读审核边界；F11、F12 均为需要运行期或视觉才能最终确认的行为类问题，其证据为静态代码 + 基点 diff 对照） |
| 未做改动       | 未修改 `src/` / `test/` / `scripts/`，未提交 commit；本报告为本次唯一新增文件                                                                                 |

---

## 7. 结论

**判定：needs_revision（有条件通过）。**

- 本轮改动的整体方向与实现质量良好，12 条 OCR finding 中 11 条成立、1 条因证据相抵剔除，且成立项以 low 级可维护性问题为主；
- **建议在合并前处理**：F12（medium，唯一用户可感知回归）、F9（low/bug，退役键门禁漏洞）、F10（low，死分支会掩盖回归）、F11（medium，探针状态污染静默进入运行期证据）；
- **建议排入紧随其后的批次**：F1、F2、F4、F5、F6、F8；
- **建议记录为设计决策、不在本轮改**：F3（需连带补锚点）、F7（需连带改 4 处用例 + 规格，属设计变更）。

### 行为变化与影响

- **可感知行为**（F12）：运行期锁定态下，原始区与历史区的 `<summary>` 仍显示 `cursor: pointer`，但点击被 `regionToggleProps` 的 `preventDefault` + `return` 拦掉 —— 指针可点却点不动；同时 `aria-disabled` 在 `<summary>` 与内层 `<div>` 重复标注，读屏可能重复播报「不可用」。
- **门禁行为**（F9、F5、F4）：退役键的登记与值级一致性校验存在绕过路径；退役名单文件写坏时报错不可定位、写成字符串时静默失效；放行 gate 与中文措辞耦合。
- **探针行为**（F10、F11、F2、F1）：箭头元素丢失时探针读伪元素的 `'none'` 而非空串，回归被掩盖；恢复默认态依赖前置流程状态，原始区无采后断言、污染静默进入运行期证据；注释与实现的正文选择器口径不一致；`metaColor` 是「采集了但从不判」的死证据。
- **代码结构**（F8）：三区 meta 外壳仍三处手写，收敛未完成。
- **不影响本轮功能交付**：三区样式统一的主体效果（共用 `RegionHead`、真实箭头、`.dsh-po-textbox` 统一正文容器、meta 锚点统一）本身已达成。

### 兼容性

- 未涉及对外 API、协议、依赖或数据格式变更；
- `data-*` 锚点为新增（`data-dsh-po-region-head` / `-arrow` / `-title` / `-meta`），既有锚点（`data-dsh-po-result` / `data-dsh-po-original-text` / `data-dsh-po-history-group`）保留；
- `scripts/locale-retired.json` 为新增门禁输入文件，`history.title` 仍在 `locale/zh.json:63` 与 `locale/en.json:63` 中保留（按退役决定）；
- `CONTRIBUTING.md` 门禁表与 `<!-- gate-counts: gates=17 probes=104 steps=5 -->` 计数已同步（probes 102 → 104）。

### 验证与限制

- 本轮为只读审核，**未运行** `pnpm run verify:full` / `verify:ui`；所有判定基于静态源码阅读与基点 diff 对照；
- F11、F12 属行为类问题，静态证据充分但**未做运行期确认**，修复后建议以 `verify:ui` 与探针重跑验证；
- OCR 的第 2 轮在 5 个客户端文件上超时失败，该组的自动结论覆盖度低于其它文件，宿主已逐条补齐源码复核，但无法排除「因该轮中断而未发现的额外问题」；
- `test/` 三个文件未被 OCR 评审（`default_path`），本报告对该范围只做了「OCR 建议是否会打破既有用例」的定向核对（对应 F7），**未对 215 行测试改动做全面评审**。

### Pre-merge maintainer decisions

1. **F12 修法取向**：推荐「`RegionHead` 去掉 `aria-disabled` + 光标规则改挂 `summary[aria-disabled='true']`」；若选择保留内层 `aria-disabled`，则必须另行处理 summary 光标，否则回归仍在。
2. **F1 口径取舍**：把 `metaColor` 纳入三区互等（更严，但历史/优化区的 meta 颜色若确有差异会转红），还是删掉采集项并在注释写明豁免（保持现状但注释自洽）——二选一。
3. **F3 是否连带补锚点**：在 `OptRegion.tsx` 补 `data-dsh-po-result-tab="result|edit"` 并收敛探针，还是把 `check-probe-selectors.mjs` 的拦截面从类名扩到本仓库自有 id 前缀。
4. **F9 的修复口径**：退役键登记判定改用 §7 行键集（需确认 §7 表结构对历史条目的兼容性）。
