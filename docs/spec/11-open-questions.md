# 11 未定项与假设台账

> 状态：draft
> 最后更新：2026-12-04
> 上游依赖：`00-overview.md`、`01-requirements.md`

## 1. 未定项

| 编号 | 问题 | 当前处理 | 影响文档 | 关闭条件 |
|---|---|---|---|---|
| OQ-01 | `iterate-soul` 类模板（SOUL 定向迭代）是否本期实现 | 本期剔除；模板库只保留 `iterate-general` 一个迭代模板 | `05-templates.md` | 用户明确要「SOUL 迭代」能力时重新评估 |
| OQ-05 | 切换会话时卡片是否自动关闭 | 自动关闭（FR-03） | `02-flows.md` | 运行时验证会话切换事件可达后确认 |
| OQ-07 | 「重新生成」是否保留上一版以便对比 | 已定：不再有「重新生成」；每次「开始优化」新建优化组，旧组完整进入历史；组内「继续优化」追加版本，不覆盖、不设全局版本号（FR-20、FR-44、FR-45、ADR-008） | `02-flows.md`、`03-data-model.md`、`06-ui.md` | 已关闭；若历史组过多导致内存压力，再评估条数上限 |
| OQ-08 | 草稿含引用 chip 时，替换会把 chip 降级为纯文本，是否可接受 | 可接受；仅在 `draftRev` 变化时弹确认，不额外提示 chip 丢失 | `02-flows.md`、`06-ui.md` | 若用户反馈 chip 丢失不可接受，改为「只插入不替换」或禁用替换 |
| OQ-09 | 倒计时默认 5 秒是否需按用户群体分档 | 不分档，全局默认 5 秒 | `03-data-model.md` | 有使用数据后再评估 |
| OQ-10 | 是否需要让用户强制指定模板语言（而非跟随界面语言） | 本期不提供，跟随请求头 `Accept-Language` | `05-templates.md` | 用户反馈中英混用影响使用后加配置项 |
| OQ-11 | 卡片是否提供独立的「迭代」入口（对已生成结果继续修改） | 已定：`DONE` 态提供「继续优化」；模态框内基于当前选中版本 vN、方向必填 1–500 字符，确认后在当前组追加 vN+1；`iterate` 模板只在模态框使用，主下拉不列 `iterate` 组（FR-43、FR-46） | `05-templates.md`、`06-ui.md` | 已关闭；若实际使用频率低，再评估是否收起入口 |

## 2. 技术假设

以下假设已于 2026-12-04 在 DSH 0.2.2-rc.5 测试 profile 中实测，完整证据见 `docs/spikes/host-contract-probes.md`。

| 编号 | 假设 | 实测结果 | 若不成立的退路 |
|---|---|---|---|
| OQ-02 | 宿主 `webServer.register`、`connection.requestRejection`、`llmModels`、`agentDefaultModel`、`tools.register`、`schemastery Config` 的签名与勘察一致 | `agentDefaultModel` 与 `schemastery Config` 按行为实测通过；`webServer.register`、`connection.requestRejection`、`llm.stream`、`tools.register` 仅核对句柄存在性（`typeof === 'function'`），行为未逐条验证；0.2.2-rc.5 未暴露 `llmModels`，模型调用统一走 `ctx.llm.stream` | 已按实测调整：后续工单不依赖 `llmModels`；四条句柄的行为验证并入各工单的集成测试 |
| OQ-03 | `shell.overlay` 可渲染自定义浮层；`conversation.input.left` 接受第三方按钮 | 通过；`shell.overlay` 图层为 click-through，卡片需 portal 到 `document.body` | 入口退到命令通道，结果走对话流（不需要） |
| OQ-04 | `useInput(s => s.draft)` 可读到草稿全文；`inputActions.setDraft(text)` 可整段写回且不触发额外副作用 | `draft` 无防抖、`draftRev` 严格递增、`setDraft` 可写回并递增 `draftRev` 均通过；chip 清除行为尚未构造引用 chip 验证 | 暂保留「替换」能力；若 chip 丢失不可接受，改为只插入不替换 |

## 3. 编码第 0 步核验清单

原 7 项清单已于 2026-12-04 核验完毕（证据见 `docs/spikes/host-contract-probes.md`，与 §2 同一轮实测）：6 项已验证，1 项部分验证，剩余未覆盖项见本节末尾。

| # | 编码第 0 步原条目 | 结论 | 依据 |
|---|---|---|---|
| 1 | `inputActions.setDraft` 真实行为 | 部分已验证：整段写回与 `setDraft('')` 清空已验证；chip 清除行为未覆盖 | spike 第 5 项：`draftRev 18 → 19`，长度 17；`setDraft('')` 可清空 |
| 2 | `useInput(s => s.draft)` 的更新时机 | 已验证（见 spike）：无防抖，逐字符同步 | spike 第 3 项：草稿与输入框逐字符一致，长度 17 |
| 3 | `draftRev` 是否对外可读、每次变更是否严格递增 | 已验证（见 spike） | spike 第 4、5 项：输入后 `draftRev=17`，写入后 18 → 19 |
| 4 | `shell.overlay` 的 `pointer-events` 与层级是否与卡片遮罩共存 | 已验证（见 spike）：图层 click-through，卡片需 portal 到 `document.body` | spike 第 2、6 项 |
| 5 | 自建 Tooltip 需要复刻的行为 | 已验证（hover 650ms 可见；Escape 由卡片处理） | spike §2「补充 UI 证据」 |
| 6 | `webServer.register` 的 `requestRejection` 在同源 fetch 下是否按预期放行 | 已验证（脚本观测同源放行；探针仅判句柄存在性） | spike 第 9 项 + §2.1 |
| 7 | SSE 在宿主开发服务器（Vite）下是否被缓冲 | 已验证（见 spike）：3 帧分块到达，首帧 132 ms、总耗时 376 ms；`x-accel-buffering: no` 见 §2.1 脚本观测 | spike 第 15 项 |

**残余待验证**（编码第 0 步未覆盖，需运行时确认）：

1. 草稿含引用 chip 时 `setDraft` 是否清空 chip、是否进入 undo 栈（OQ-04 的残余假设，决定 OQ-08 的处理方式）。
2. 切换会话时卡片是否自动关闭（OQ-05 的关闭条件）。
