# 本轮重构 open-code-review 审核报告

- 时间：2026-12-20 19:30（Asia/Shanghai）
- 审核人：ocr-reviewer（AgentTeams refactor-review / t2）
- 范围：固定点 `dc8a9ae` → HEAD `6bfb204`（23 个提交，31 文件，+3558/−1378）
- 工作目录：`.agents/worktrees/dsh-3c0df7bd-f66f`（只读审核，未改 `src/`、`test/`，未 commit）
- 原始 OCR 结果：`/tmp/ocr_t2_result.json`（完整 JSON，含 thinking 等内部字段，未改动）
- Analysis 全文：见 §5（原样渲染自 OCR `analysis` 字段）

## 1. 执行过程（命令与退出码）

| 步骤 | 命令                                                                                                                                                                                                                                             | 退出码                         | 结果                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ---------------------------------- |
| 1    | `ocr review --audience agent --analysis --format json --from dc8a9ae --to HEAD --output /tmp/ocr_t2_result.json --background "…"`（首次）                                                                                                        | 127                            | `ocr: 未找到命令`                  |
| 2    | `npm i -g @alibaba-group/open-code-review@latest`                                                                                                                                                                                                | 0                              | 安装 v1.14.16                      |
| 3    | `ocr review …`（重跑）                                                                                                                                                                                                                           | 1                              | `no valid LLM endpoint configured` |
| 4    | `ocr config set llm.url / llm.auth_token_cmd / llm.use_anthropic / llm.model / language`（按技能 Manual setup，指向本机已有网关 `http://127.0.0.1:3425/v1/messages`；token 经 `auth_token_cmd` 从本机 `~/.claude/settings.json` 读取，未写明文） | 0                              | 配置完成                           |
| 5    | `ocr llm test`                                                                                                                                                                                                                                   | 1→0（url 从 18787 改 3425 后） | `✓ Connection test successful`     |
| 6    | `ocr review --audience agent --analysis --format json --from dc8a9ae --to HEAD --output /tmp/ocr_t2_result.json --background "…"`（正式）                                                                                                        | 0                              | 完成：22 文件、19 条发现、7m1s     |

运行期 OCR 两条内部告警（不影响结论）：

- `file_read failed: file "docs/analysis/20261220-151000-000-analysis_重构方案_卡片与优化管线.md" does not exist in revision 6bfb204`（OCR 用下划线重排了文件名；实际文件存在，仅其自取路径错误）
- `file_read failed: invalid line range: start_line 100 is greater than end_line 40`（LLM 工具调用参数错误，OCR 自行跳过）

覆盖情况（`manifest.coverage`）：selected 22 / completed 22 / failed 0 / waived 0；excluded 若干 `test/*`（`default_path` 默认排除，即测试文件未进入 LLM 审核）。

## 2. 发现清单（逐条编号，OCR 顺序；已逐条对照源码核实）

严重度沿用 OCR 分级；`核实结论` 标注本机验证方式。

### 2.1 Reproduced（核实成立）

1. **[high/security] `src/server/template-library.ts:218` — 模板体积 DoS 预检被删**。基线 `dc8a9ae` 在 `readFileSync` 前有 `if (stat.size > MAX_TEMPLATE_BYTES) throw`（基线 255–257 行）；HEAD（S2 `8cd176f`）改为先整文件读入再 `assertTemplateFileSize(text)` 按 `byteCount` 判定。核实：`git show dc8a9ae:src/server/template-library.ts` 与 HEAD 对照确认。影响：超大文件先完整进内存才被拒，且判定口径从磁盘字节变为解码后文本字节（BOM/非法字节会差几字节，接受/拒绝结论与错误消息不变）。建议：`scan` 侧恢复 `stat.size` 预检，`assertTemplateFileSize` 作兜底。
2. **[medium/documentation] `src/server/template-parse.ts:55-56` — 注释与实现不符**。注释称「扫描阶段在 readFileSync 之前用 stat.size 先判一次」，实际 HEAD 无此预检。核实：读 53–58 行 + 2.1 对照。与发现 1 同根因，修一处即可。
3. **[medium/bug] `src/client/card/use-card-run.ts:226-231` — 模板加载失败时自动开始被静默消耗**。effect 在 `templatesSettled && phase==='ready'` 即置 `armedRef=true` 并调 `start()`；`start()` 在 `!current.templates.some(item => item.id === current.templateId)` 时静默 return（172 行）。核实：读两处源码，机制成立。后果：模板加载失败（非 E_AUTH）时这次一次性自动开始白费，按钮可点但同样静默无效，无相位/错误反馈。建议按 OCR 建议在 effect 里加模板就绪判断。
4. **[medium/documentation] `src/client/card/VersionChips.tsx` — 注释与实现不符**。文件头注释（4–5 行）称「`onSelect` 缺省时选中事件直接派发给 reducer 的 `version` 动作」，实现（69 行）是 `onSelect?.(item.id)`，缺省时点击不动状态。核实：读源码。当前两个调用点均显式传入，不出错，但注释误导。（OCR 报在 21 行，实际注释在文件头，位置偏差不影响结论。）
5. **[medium/maintainability] `src/server/prober-wiring.ts:9` — 对入口文件的类型反向依赖**。`import type { HostContext } from '../index.ts'`，而 `src/index.ts:42` 值导入 `probeHandler/readService/streamHandler`，模块图成环。核实：读两个 import。当前是 `import type`（编译期抹除）无运行时问题；`src/server/host.ts` 已存在且承载同类「宿主最小面」，可下沉 `HostContext` 消环。
6. **[low/maintainability] `src/server/confige-schema.ts:1` — 文件名拼写错误**。`confige-schema` 应为 `config-schema`。核实：`ls` + 引用点（`src/index.ts:41,53`、`src/server/prober-wiring.ts:10`）。改名需同步 3 处引用。
7. **[low/maintainability] `src/client/Card.tsx:41-42` — `FLASH.historyCopied/historyReplaced` 死字段**。无引用；HistoryRegion.tsx:18-19 用字面量重复定义同两前缀。核实：grep 两文件。改前缀会单边失配，建议单一来源。
8. **[low/maintainability] `src/client/Card.tsx:305-310` — Ctrl/Cmd+C 内联复制回显**。与 `createResultActions` 的按钮路径重复同一段「写剪贴板→成功回显」。核实：读源码。建议抽 `copyWithFlash` 收口。
9. **[low/maintainability] `src/client/card/card-view.ts:127` — `view.replaced` 无 src 消费者**。「已替换」标签现由 `useFlash` 驱动（`result-actions.ts:66` 用 `flashing(replaceFlashId)`），`view.replaced` 仅剩 card-view 单测消费；Card 仍保留 `clock` state 与 `[state.replacedAt]` 2 秒定时器（Card.tsx:219-222），每次替换空转一次重渲染。核实：grep src 排除 test 后无消费者。可删字段+定时器。
10. **[low/documentation] `src/server/sse-writer.ts:33` — `DRAIN_TIMEOUT_MS` 注释误导**。注释称导出是为了「让测试把等待压到毫秒级」，但 `test/sse-writer.test.ts` 未导入（grep 0 次），实际测试以手动 `emit('drain')` 绕开超时。核实：grep。建议修注释或把超时做成可注入参数。
11. **[low/maintainability] `src/client/card/use-flash.ts:34,46,47,64` — 直接访问 `window` 无保护**。与 `clipboard.ts` 的 `typeof navigator` 防御写法不一致。核实：grep。客户端代码风险低，属一致性建议。
12. **[low/performance] `src/server/template-parse.ts:86-91` — `byteCount(message.text)` 重复计算**。`assertBytes` 内已算一次，循环里又算一次。核实：读源码。
13. **[low/style] `src/index.ts:26-28` — `HostContext` 接口夹在 import 块中间**。核实：`grep -n` 显示 26 行接口、41 行仍是 import。可移到 import 之后。
14. **[low/style] `src/client/card/OptRegion.tsx:55` / [low/style] `src/client/card/IterateModal.tsx` — 解构与 `props.xxx` 混用**。核实：grep `props\.`（IterateModal 4 处）。
15. **[low/style] `src/client/card/OptRegion.tsx:40,50` — `React.KeyboardEvent`/`React.RefObject` 命名空间引用与本仓风格不一致**。bug 断言见 §2.3 第 18 条的更正：不会编译报错，但与 `focus.ts`、`IterateModal.tsx` 的具名导入风格不一致属实。建议改具名导入。

### 2.2 Uncertain（无法在本回合完全裁决，需维护者判断）

16. **Analysis 提出的两项 pre-merge 决策**（见 §5 末节）：① 文件体积预检口径（`stat.size` vs 解码后 `byteCount`）没有用例锁住，是否恢复读取前短路由维护者裁决；② `MAX_VARIABLES=10` 删除是否与规格 `05-templates.md` 表述漂移。核实：基线确有该分支（`dc8a9ae` 336–338 行），HEAD 已删、白名单仅 4 变量故不可达——分析成立，但规格对齐属维护者决策。
17. **测试文件覆盖缺口**：OCR 默认排除 `test/*`（`default_path`），本轮 9 个新增/重写测试文件未进 LLM 审核。测试正确性依赖 `pnpm run verify` 结论，本次未运行全量门禁（避免与并行审核互相干扰），如需可另行跑 `pnpm run verify:full`。

### 2.3 证据相抵（OCR 声明被本机证据否定，从默认发现清单剔除，保留原始记录）

18. **[high/bug] `OptRegion.tsx:40,50`「`React` 命名空间不可引用，typecheck 会报 Cannot find namespace 'React'」— 不成立**。`pnpm run typecheck`（`tsc --noEmit`，tsconfig include `src/test/scripts`）通过（EXIT=0）；用仓库 `@types/react@18.3.32` 的独立 tsconfig 最小复现（`export as namespace React` + 模块内类型位置引用）亦无错误——UMD 全局命名空间在**类型位置**模块内可用，`allowUmdGlobalAccess` 只影响值位置。保留的价值仅剩风格一致性（已并入 §2.1 第 15 条）。
19. **[critical/bug] `clipboard.ts:10-11`「变量名拼错、未声明标识符、ReferenceError、复制全程静默失败」— 不成立（误报）**。实际代码 `const clipboard = …; if (clipboard === undefined) return undefined`（10–11 行）声明与使用同名且合法；OCR 的 `suggestion_code` 与 `existing_code` 完全相同。验证：HEAD blob 与工作区 md5 一致（`89ebf1ae…`）、`tsc` 通过、node 运行时复现返回 `undefined` 无异常。
20. **[critical/bug] `use-flash.ts:38-41`「`kept` 未声明、会抛 ReferenceError」— 不成立（误报）**。实际代码已是 `const kept = [...current].filter(…); return new Set(kept)`，与 OCR 建议逐字一致；node 运行时复现 updater 正常返回。

## 3. 摘要

- OCR 共报 **19 条**：critical 2 / high 3 / medium 4 / low 10。
- 逐条核实后：**15 条成立**（1 high + 3 medium + 11 low；其中 1 条 high 的 bug 断言部分被否定、降为风格建议）、**2 条待维护者裁决**、**2 条 critical 为误报**（clipboard、use-flash 均被源码 + typecheck + 运行时复现否定）。
- 真正需要处理的是三件事：**① 模板体积预检回退**（high，S2 拆分时把 `stat.size` 读取前短路弄丢了，连带注释失真）；**② 模板加载失败时自动开始被静默消耗**（medium，`use-card-run.ts` effect 缺模板就绪守卫）；**③ 两处注释与实现不符**（VersionChips、template-parse，后者与①同修）。其余为低危一致性/收口建议。
- 重构方案的四条硬约束（CardState、`data-dsh-po-*`、STYLES、无新依赖）在 OCR 分析中判定全部遵守，拆分主体为逐行搬移、行为等价；实质行为变化两处（预检时机、不可达 `MAX_VARIABLES` 分支删除）见 §5。

## 4. 复核命令记录（只读验证）

```
git show dc8a9ae:src/server/template-library.ts | sed -n '250,260p'
git show dc8a9ae:src/server/template-library.ts | grep -n 'MAX_VARIABLES'
pnpm run typecheck                       # EXIT=0
node 运行时复现 clipboard.ts / use-flash.ts updater   # 均正常
./node_modules/.bin/tsc -p /tmp/umdcheck/tsconfig.json   # React UMD 类型引用无错
grep 系列：FLASH 死字段 / view.replaced 消费者 / DRAIN_TIMEOUT_MS / window. / props. / confige-schema
```

## 5. Analysis（OCR 原样渲染）

## 结论

这是一次以「加缝」为目标的纯重构：把 `Card.tsx`（1317 行）与 `routes.ts`/`template-library.ts`/`index.ts` 拆成深模块，硬约束（不改 `CardState` 字段与事件、不改 `data-dsh-po-*` DOM 锚点、不改 `STYLES`、不引新依赖）在可见改动内均被遵守。逐文件比对后，绝大多数拆分是逐行搬移、行为等价；只有两处需要维护者确认的实质变化：**模板文件体积预检的时机与判定口径**（`stat.size` → 解码后 `byteCount`），以及**删掉了 `MAX_VARIABLES=10` 这条不可达上限分支**。二者都不改变对合法模板的接受/拒绝结果，但前者改变了「超大文件在读取前还是读取后被拒」的资源行为。

### 行为变化与影响

| 场景                                                            | 旧行为（dc8a9ae）                                                                                   | 新行为（HEAD）                                                                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 用户模板文件原始字节 > 64 KiB                                   | 扫描时先 `statSync` 取 `stat.size`，**读取前**即抛 `模板文件不能超过 65536 字节`，不读入内存        | 先 `readFileSync(path,'utf8')` 读入整文件，再 `assertTemplateFileSize(text)` 按 `byteCount(解码文本)` 判定，超限才抛同一条消息 |
| 模板声明变量数 > 10                                             | `variables.length > MAX_VARIABLES` 抛 `变量不能超过 10 个`（因白名单仅 4 个变量，此分支实际不可达） | 删除该分支，仅保留白名单校验 `出现未知变量：…`                                                                                 |
| HTTP 无错误体的状态码兜底（502/499）                            | `statusToCode`：502→`E_INTERNAL`、499→`E_BAD_REQUEST`；`retryable` 写死 `E_MODEL_FAILED‖E_INTERNAL` | 搬进 `shared/errors.ts` 的 `codeForStatus`，逐字保留 502/499 分叉；`retryable` 改用 `ERROR_RETRYABLE[code]`                    |
| SSE 流式响应（帧序 / 单帧上限 / 心跳 / 背压 / abort）           | `routes.ts` 内 `streamResponse`                                                                     | 搬到 `sse-writer.ts` 的 `writeSseStream`，`routes.ts` 仅调用                                                                   |
| 卡片派生（组号、历史、preview、replaced、canConfirmIterate 等） | 组件体内约 15 个内联派生                                                                            | 抽成纯函数 `viewOf(state, ui)`，`Card.tsx` 只铺字段                                                                            |
| 复制/替换回显（本次结果 + 历史组共四处）                        | 四个 state + 三个计时 ref 分散三处                                                                  | 一个 `useFlash` 计时表按 id 管理；历史组用 `exclusivePrefix` 保证「同时只回显被点的那一组」                                    |

关键机制说明：

- **文件体积预检**：对合法 UTF-8 文件，`byteCount(解码文本)` 与 `stat.size` 基本相等（仅 BOM/非法字节会差几字节），因此接受/拒绝结论不变、错误消息字面不变（`模板文件不能超过 65536 字节`）。真正的差别是**顺序与内存**：旧路径在读取前用 `stat.size` 短路，新路径把整个超大文件读入内存后才拒绝。对恶意/误放的大文件，这扩大了内存占用面（属于既有上限的暴露面变化，非新逻辑缺陷）。
- **`MAX_VARIABLES` 删除**：`ALLOWED_VARIABLES` 只有 4 个名字，`variables` 去重后长度恒 ≤ 4，`> 10` 永远为假，故删除不改变任何输入的结果。
- **`codeForStatus` 去重**：`toFailure` 的 `retryable` 从硬编码两项改为查 `ERROR_RETRYABLE` 表；因表内仅 `E_MODEL_FAILED`/`E_INTERNAL` 为 true，逐字等价。502/499 分叉被 D-1 裁决保留，新增用例把 401/403/409/413/500/502/499/418 全部钉住。
- **客户端派生等价性**：`historyEntries` 的 `ordinal` 仍是「在完整 `groups` 数组里的下标 +1」；`replaced` 仍由 `state.replacedAt` 与 `clock` 计算。`historySelection` 仍留在组件本地（D-2 不做）。
- **编排 hook**：`use-card-run.ts` 保留 `armedRef` 一次性、abort 走 STOPPING→stopped、`start`/`continueOptimize` 的相位与互斥守卫，逐条对应旧 `Card.tsx` 闭包。

### 兼容性

- 对外契约不变：`CardState`/事件、`data-dsh-po-*` 锚点、`STYLES`、`shared/api.ts` 常量均未改。`index.ts` 仍 `export { Config }`（类型与值双义）。
- 新增模块均被 `Card.tsx`/`routes.ts`/`index.ts` 重新接线，无遗留旧实现副本。

### 验证与限制

- 新增/更新的纯函数与 jsdom 用例已覆盖主要搬迁路径（card-view、use-flash、result-actions、sse-writer、template-parse、client-api、routes）。
- 未观察到执行结果：以上为测试源码断言，未取得本 revision 的运行日志。
- 证据缺口：`test/template-library.test.ts` 未被本次改动触及，「文件体积预检从 `stat.size` 改为 `byteCount(解码文本)`」这一口径变化没有被现有用例直接锁住。

### Pre-merge maintainer decisions

- **验收检查（文件体积预检口径）**：构造原始字节 > 64 KiB 的模板文件放入用户模板目录，期望仍报 `模板文件不能超过 65536 字节` 且不进 `list()`；建议补用例固化口径；若维护者认为「先读后判」的内存暴露不可接受，则在 `scan` 侧恢复读取前的 `stat.size` 短路。
- **确认取舍（`MAX_VARIABLES` 删除）**：删除不可达分支不改变行为；若规格仍要求「变量最多 10 个」作为独立约束，应确认白名单恒满足它。

---

_原始 OCR JSON（含全部 19 条 comment、thinking 内部字段、analysis_raw）保留在 `/tmp/ocr_t2_result.json`，本报告未改动其内容。_
