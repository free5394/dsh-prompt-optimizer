# 11 未定项与假设台账

> 状态：draft
> 最后更新：2026-12-04
> 上游依赖：`00-overview.md`、`01-requirements.md`

## 1. 未定项

| 编号 | 问题 | 当前处理 | 影响文档 | 关闭条件 |
|---|---|---|---|---|
| OQ-01 | `iterate-soul` 类模板（SOUL 定向迭代）是否本期实现 | 本期剔除；模板库只保留 `iterate-general` 一个迭代模板 | `05-templates.md` | 用户明确要「SOUL 迭代」能力时重新评估 |
| OQ-05 | 切换会话时卡片是否自动关闭 | 自动关闭（FR-03） | `02-flows.md` | 运行时验证会话切换事件可达后确认 |
| OQ-07 | 「重新生成」是否保留上一版以便对比 | 不保留，只留最新一份（FR-20） | `02-flows.md` | 用户提出对比需求时再评估 |
| OQ-08 | 草稿含引用 chip 时，替换会把 chip 降级为纯文本，是否可接受 | 可接受；仅在 `draftRev` 变化时弹确认，不额外提示 chip 丢失 | `02-flows.md`、`06-ui.md` | 若用户反馈 chip 丢失不可接受，改为「只插入不替换」或禁用替换 |
| OQ-09 | 倒计时默认 5 秒是否需按用户群体分档 | 不分档，全局默认 5 秒 | `03-data-model.md` | 有使用数据后再评估 |

## 2. 技术假设

以下假设来自源码勘察，未经宿主运行时实测；编码阶段第一步做 spike 验证。

| 编号 | 假设 | 依据 | 若不成立的退路 |
|---|---|---|---|
| OQ-02 | 宿主 `webServer.register`、`llmModels`、`agentDefaultModel`、`tools.register`、`schemastery Config` 的签名与勘察一致 | `dsh-host-webserver`、`dsh-llm`、`dsh-tools` 的类型定义 | 按实测签名调整 `04-api.md` |
| OQ-03 | `shell.overlay` 可渲染自定义浮层；`conversation.input.left` 接受第三方按钮 | `dsh-client-ui-layout`、`dsh-cordis-client-runner` 槽位目录 | 入口退到命令通道，结果走对话流 |
| OQ-04 | `useInput(s => s.draft)` 可读到草稿全文；`inputActions.setDraft(text)` 可整段写回且不触发额外副作用 | `contract/input.ts:306-326`、`input/facade.ts:229-237`、`slot-catalog.ts:1519` | 隐藏「替换」，只保留「复制 + 手动粘贴」 |

## 3. 已关闭

| 编号 | 问题 | 结论 | 关闭日期 |
|---|---|---|---|
| OQ-06 | 「载入上一条用户消息」在多模态消息、含工具结果时取什么 | 需求整条移除（FR-12 作废），不再存在该问题 | 2026-12-04 |
| — | 原 OQ-04「Client 可经 `ctx.remote.sessions.events` 读到会话内用户消息文本」 | FR-12 作废后不再需要读取历史消息，假设消解 | 2026-12-04 |
| — | 「宿主不提供写 composer draft 能力」（D-08 的前提） | 经源码核实不成立，`inputActions.setDraft` 可用（ADR-001） | 2026-12-04 |

## 4. 待验证清单（编码第 0 步）

1. `inputActions.setDraft` 真实行为：是否清空 chip、是否触发 `onChange`、是否进入 undo 栈。
2. `useInput(s => s.draft)` 的更新时机：是否在每次键入后同步，是否存在防抖延迟。
3. `draftRev` 是否对外可读、每次变更是否严格递增。
4. `shell.overlay` 的 `pointer-events` 与层级是否与卡片遮罩共存。
5. `Tooltip` 组件的完整 Props（`label`、`side`、`delayMs`、`portal` 已知可用，其余待确认）。
6. `webServer.register` 的 `requestRejection` 在同源 fetch 下是否按预期放行。
7. SSE 在宿主开发服务器（Vite）下是否被缓冲；必要时加 `X-Accel-Buffering: no`。
