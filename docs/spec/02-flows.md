# 02 流程与状态机

> 状态：draft
> 最后更新：2026-12-04
> 上游依赖：`00-overview.md`、`01-requirements.md`

本文件描述卡片从打开到关闭的全部流程、状态迁移与异常边界。所有状态名、按钮名与配置名以本文件为准，`06-ui.md` 只负责视觉呈现，不重新定义行为。

## 1. 状态定义

卡片共 8 个状态：

| 状态 | 含义 | 是否可见 | 是否有进行中的请求 |
|---|---|---|---|
| `EMPTY` | 打开时草稿为空，无内容可优化 | 是 | 否 |
| `READY` | 有草稿，等待用户手动开始（`autoStart=false` 或已停止/出错后） | 是 | 否 |
| `COUNTDOWN` | 有草稿，倒计时中，尚未发请求 | 是 | 否 |
| `RUNNING` | 请求已发出，正在接收 SSE 流 | 是 | 是 |
| `STOPPING` | 已点「停止」，等待 `AbortController` 确认中止（瞬态，通常 < 100 ms） | 是 | 中止中 |
| `DONE` | 已收到完整结果，可复制/替换/重新生成 | 是 | 否 |
| `ERROR` | 请求失败或服务端返回错误码 | 是 | 否 |
| `CLOSED` | 卡片已关闭，状态重置 | 否 | 否 |

**不变量**：

- `DONE` 之前不存在「复制」「替换」按钮（FR-19/FR-38 只在 `DONE` 可用）。
- 同一时刻最多一个非 `CLOSED` 卡片（FR-03）。
- 任一状态进入 `CLOSED` 都必须清理计时器与 `AbortController`，不留悬挂引用。
- 卡片状态只存在于内存，刷新页面即丢失（`03-data-model.md` §6）。

## 2. 主流程（正常路径）

```
用户输入草稿
   │
   ├─ 点工具栏图标按钮（仅图标，悬停出 tooltip）
   │      │
   │      ├─ 读取草稿：useInput(s => s.draft)
   │      ├─ 记录快照：draftRev、draftText
   │      └─ 按配置分流
   │             ├─ 草稿为空 ──────────────→ EMPTY
   │             ├─ autoStart=false ────────→ READY
   │             ├─ countdownSeconds=0 ─────→ RUNNING（立即发请求）
   │             └─ 其余 ──────────────────→ COUNTDOWN（5 秒）
   │
   ├─ COUNTDOWN：显示 5→4→3→2→1，可选「立即开始」或「停止」
   │      ├─ 归零 / 立即开始 ──────────────→ RUNNING
   │      └─ 停止 ────────────────────────→ READY
   │
   ├─ RUNNING：POST /optimize，SSE 流式渲染
   │      ├─ start ─→ 记录 requestId
   │      ├─ delta ─→ 追加到缓冲区，实时渲染
   │      ├─ done  ─→ DONE（定稿）
   │      ├─ error ─→ ERROR
   │      └─ 停止  ─→ STOPPING → READY（丢弃缓冲区）
   │
   └─ DONE：并排对照默认视图
          ├─ 复制 ─────→ 写剪贴板，停留 DONE
          ├─ 替换 ─────→ 校验 draftRev → setDraft，停留 DONE
          ├─ 重新生成 ─→ RUNNING（清空旧结果，立即重发）
          └─ 关闭 ─────→ CLOSED
```

**时序（自左至右）**：

| 步骤 | 用户 | 卡片 | 宿主 / 服务端 |
|---|---|---|---|
| 1 | 在输入框输入提示词 | — | 宿主维护 draft 与 draftRev |
| 2 | 点图标按钮 | 读取 `draft` 与 `draftRev` | — |
| 3 | — | 进入 `COUNTDOWN`，启动计时器 | — |
| 4 | 等待或点「立即开始」 | 计时结束 → `RUNNING` | — |
| 5 | — | `POST /optimize`（SSE） | 校验、选模板、调模型 |
| 6 | — | 逐帧渲染 `delta` | 持续推送 |
| 7 | — | 收到 `done` → `DONE`，定稿 | 关闭流 |
| 8 | 点「替换」 | 校验 `draftRev` → `setDraft(结果)` | 宿主写入草稿、合并 undo |

## 3. 倒计时流程

| 场景 | 行为 |
|---|---|
| `autoStart=true`，`countdownSeconds=5` | 打开卡片即开始倒数，显示 `5→4→3→2→1`，归零自动发请求 |
| `autoStart=true`，`countdownSeconds=0` | 不显示倒计时，直接进 `RUNNING` |
| `autoStart=false`，任意 `countdownSeconds` | 不显示倒计时，进 `READY`，显示「开始优化」 |
| 倒计时中点「立即开始」 | 清除计时器，立即进 `RUNNING` |
| 倒计时中点「停止」 | 清除计时器，进 `READY`，显示「开始优化」 |
| 倒计时中关闭卡片 | 清除计时器，进 `CLOSED`，不残留 |
| 浏览器后台节流 | 以「开始时间 + 秒数」的时间戳计算剩余，不依赖 tick 累加；回到前台时若已超时则立即发起（NFR-11） |

倒计时显示使用整数秒，不显示毫秒；`countdownSeconds` 变更只在下次打开卡片时生效（配置读取发生在打开时）。

## 4. 停止流程

「停止」在两个阶段有不同后果，但都回到 `READY`：

| 阶段 | 触发 | 动作 | 结果 |
|---|---|---|---|
| `COUNTDOWN` | 点「停止」 | `clearTimeout`，丢弃待发请求参数 | 进 `READY`，草稿不动，显示「开始优化」 |
| `RUNNING` | 点「停止」 | `AbortController.abort()` → `STOPPING` | 等待 abort 确认后进 `READY`；缓冲区**整段丢弃**，不展示、不可复制、不可替换 |
| `STOPPING` | 收到迟到的 `done` | 忽略该帧，不进入 `DONE` | 仍进 `READY`（停止优先） |
| `STOPPING` | abort 超时（> 2s） | 强制清理本地状态 | 进 `READY`，后台请求结果丢弃 |

**为什么丢弃**：`DONE` 之前的文本没有完整语义，允许替换会把截断内容写回输入框（Q7 决策 b）。`ERROR` 态同样不提供复制/替换。

停止后再次点「开始优化」为**完整重新请求**（FR-42），不复用半截流。

## 5. 重新生成流程

| 项 | 规则 |
|---|---|
| 触发条件 | 仅 `DONE` 态可见 |
| 是否倒计时 | **否**，点击立即发起（Q6 决策） |
| 参数 | 与上一次完全相同：`templateId`、`direction`、`mode`、`modelOverride` |
| 原文 | 仍使用**打开卡片时的草稿快照**，不重新读取输入框（避免用户已改草稿导致结果与对照原文对不上） |
| 旧结果 | 立即清空，进入 `RUNNING`；不保留历史版本（OQ-07） |
| 失败 | 进 `ERROR`，可点「重试」 |

## 6. 替换流程

```
DONE ──点「替换」──→ 校验 draftRev
                        │
                        ├─ 一致 ──────────────→ setDraft(结果) → toast「已替换」
                        └─ 不一致 ─→ 弹确认「输入框内容已变化，仍要整体替换？」
                                        ├─ 确认 ─→ setDraft(结果)
                                        └─ 取消 ─→ 停留 DONE，草稿不动
```

| 项 | 规则 |
|---|---|
| 写入方式 | `inputActions.setDraft(resultText)`，单次调用，整段替换（NFR-12） |
| 写入内容 | 结果纯文本；不带 Markdown 代码块包裹（模板已要求） |
| 引用 chip | 被清除，降级为文本形式（OQ-08 已接受） |
| 撤销 | 依赖宿主原生 `Ctrl+Z`，插件不维护撤销栈 |
| 成功后 | 卡片停留 `DONE`，按钮变为「已替换」并在 2 秒后恢复「替换」 |
| 降级路径 | 若 `setDraft` 不可用（OQ-04 不成立），隐藏「替换」，只保留「复制」+ 提示「请按 Ctrl+V 粘贴到输入框」 |
| 草稿变化检测 | 以打开卡片时记录的 `draftRev` 与当前 `draftRev` 比对；`draftRev` 不可得时退化为文本比对 |

## 7. 关闭流程

| 关闭方式 | 行为 |
|---|---|
| 点卡片右上角 X | 等同停止 + 关闭 |
| 按 `Esc` | 同上（焦点在卡片内时） |
| 点卡片外遮罩 | 同上 |
| 再次点入口按钮 | 同上（toggle） |
| 切换会话 | 同上（FR-03） |
| `DONE` 态关闭 | 仅关闭，草稿保留（若已替换则保留替换后的内容） |
| `RUNNING`/`STOPPING` 态关闭 | 先 `abort()` 再关闭；结果丢弃 |

## 8. 状态迁移表

| # | 起始 | 事件 | 终止 | 副作用 |
|---|---|---|---|---|
| TM-01 | — | 点按钮，草稿为空 | `EMPTY` | 记录 `draftRev` |
| TM-02 | — | 点按钮，`autoStart=false` | `READY` | 记录 `draftRev`、`draftText` |
| TM-03 | — | 点按钮，`autoStart=true`、`countdown>0` | `COUNTDOWN` | 启动计时器 |
| TM-04 | — | 点按钮，`autoStart=true`、`countdown=0` | `RUNNING` | 立即发请求 |
| TM-05 | `EMPTY` | 关闭 | `CLOSED` | 无 |
| TM-06 | `READY` | 点「开始优化」 | `RUNNING` | 发请求 |
| TM-07 | `READY` | 切换模板 | `READY` | 仅更新 `templateId`，不重启 |
| TM-08 | `COUNTDOWN` | 倒数归零 | `RUNNING` | 清计时器、发请求 |
| TM-09 | `COUNTDOWN` | 点「立即开始」 | `RUNNING` | 清计时器、发请求 |
| TM-10 | `COUNTDOWN` | 点「停止」 | `READY` | 清计时器、丢弃参数 |
| TM-11 | `COUNTDOWN` | 关闭 | `CLOSED` | 清计时器 |
| TM-12 | `RUNNING` | 收到 `delta` | `RUNNING` | 追加缓冲、渲染 |
| TM-13 | `RUNNING` | 收到 `done` | `DONE` | 定稿 |
| TM-14 | `RUNNING` | 收到 `error` | `ERROR` | 记录错误码、清缓冲 |
| TM-15 | `RUNNING` | 点「停止」 | `STOPPING` | `abort()` |
| TM-16 | `STOPPING` | abort 确认 | `READY` | 清缓冲、丢弃结果 |
| TM-17 | `STOPPING` | 收到迟到 `done` | `READY` | 忽略该帧 |
| TM-18 | `DONE` | 点「重新生成」 | `RUNNING` | 清旧结果、立即重发 |
| TM-19 | `DONE` | 点「替换」 | `DONE` | 校验 `draftRev` → `setDraft` |
| TM-20 | `DONE` | 关闭 | `CLOSED` | 保留草稿 |
| TM-21 | `ERROR` | 点「重试」 | `RUNNING` | 同参数重发 |
| TM-22 | `ERROR` | 关闭 | `CLOSED` | 无 |
| TM-23 | 任意 | 切换会话 | `CLOSED` | 若在 `RUNNING`/`STOPPING` 先 `abort()` |
| TM-24 | `DONE` | 切换模板 | `DONE` | 仅更新 `templateId`；当前结果保留并标注来源模板，下次「重新生成」按新模板发起 |
| TM-25 | `ERROR` | 切换模板 | `ERROR` | 仅更新 `templateId`；错误信息保留，下次「重试」按新模板发起 |

## 9. 异常与边界

| # | 场景 | 期望行为 | 对应需求 |
|---|---|---|---|
| E-01 | 草稿为空 | 进 `EMPTY`，提示「请先在输入框输入提示词」，不倒数、不发请求 | FR-32 |
| E-02 | 草稿仅含空白字符 | 同 E-01（`trim()` 后判空） | FR-32 |
| E-03 | 草稿超长（> `maxInputChars`） | 前端预检直接进 `ERROR`，文案「内容超出 20000 字符上限」，不发请求 | NFR-03、FR-27 |
| E-04 | 无可用模型 | `ERROR`，`E_NO_MODEL`，附「前往模型设置」链接 | FR-28 |
| E-05 | 鉴权失败（403） | `ERROR`，`E_AUTH`，文案「会话鉴权失败，请刷新页面」 | FR-27 |
| E-06 | 模型调用失败（502） | `ERROR`，`E_MODEL_FAILED`，提供「重试」 | FR-27 |
| E-07 | SSE 连接中断（非用户停止） | `ERROR`，`E_MODEL_FAILED`，已收文本丢弃，不提供复制/替换 | FR-27 |
| E-08 | 连点按钮 / 连点「开始优化」 | 按钮在 `RUNNING`/`STOPPING` 期间禁用；重复事件被忽略 | FR-17 |
| E-09 | 倒计时中关闭卡片 | 清计时器进 `CLOSED`，不残留定时任务 | FR-02 |
| E-10 | 优化中关闭卡片 | `abort()` 后进 `CLOSED`，结果丢弃 | FR-02 |
| E-11 | 优化中切换会话 | 卡片关闭 + `abort()` | FR-03 |
| E-12 | 优化中用户修改输入框 | 允许修改；`DONE` 后点「替换」时 `draftRev` 不一致 → 弹一次确认 | FR-39 |
| E-13 | 草稿含引用 chip / 附件 | 替换后 chip 降级为纯文本（`setDraft` 语义）；附件引用丢失需在确认框文案中提示 | OQ-08 |
| E-14 | 后台标签页节流 | 按时间戳算剩余，不累计 tick；回前台若已超时立即发起 | NFR-11 |
| E-15 | 首字超过 8 秒 | 显示「仍在生成…」占位，不自动取消；由用户决定是否停止 | NFR-02、FR-36 |
| E-16 | 卡片在 `DONE` 时草稿被清空 | 替换仍执行（写入结果）；不视为冲突 | FR-38 |
| E-17 | `setDraft` 不可用 | 隐藏「替换」，复制后提示「请按 Ctrl+V 粘贴到输入框」 | OQ-04、FR-38 |

## 10. 与其他文档的关系

- 状态字段与配置项的类型定义：`03-data-model.md`
- SSE 帧格式与错误码：`04-api.md`、`03-data-model.md`
- 各状态的视觉呈现：`06-ui.md`
- 对应验收用例：`08-acceptance.md`
