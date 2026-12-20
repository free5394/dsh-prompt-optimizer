# dsh-prompt-optimizer 产品需求文档

> 版本：v2.0（draft）
> 日期：2026-12-19
> 状态：已完成需求澄清与共识确认，待进入宿主取证与契约设计（S1–S2）
> 权威地位：本文为项目演进后的**唯一顶层需求基准**；与旧 [docs/requirements.md](../requirements.md)（v1.4）或 `docs/spec/`、`docs/specs/` 冲突处，一律以本文为准（覆盖关系见 §1.3）。
> 许可边界：本仓库为 **MIT**；参考上游 `linshenkx/prompt-optimizer` 为 **AGPL-3.0-only**，严格执行洁净室隔离（见 §5.4）。

---

## 1. 需求背景

### 1.1 起因与问题

用户希望参考开源项目 `linshenkx/prompt-optimizer` 的设计思路与实现方式，在 DeepSeek Harness（DSH，下称“宿主”）中构建一个面向 AI Agent（智能体）的提示词工具插件，覆盖**优化、评估、历史**三大能力，兼容 `dsh >= 0.3.0-rc.1`，同时支持 Web 端与 Desktop 端，并复用宿主既有模型能力。

经前期仓库勘察（见 `package.json`、`docs/spec/00-overview.md`、`docs/spec/04-api.md`、`src/server/tool.ts`、`src/server/tool-host.ts`、`docs/spikes/host-contract-probes.md`），当前工作区 `dsh-prompt-optimizer` 已进入实现阶段，具备 MIT 干净室边界、7 个内置模板、用户模板目录热重扫、JSON 证据块防注入护栏、纯逻辑/宿主适配分层（`tool.ts` / `tool-host.ts`）、`optimize_prompt` 工具与 Web UI 浮层卡片，以及完整自动化门禁（`pnpm run verify:full`）。但相对新目标存在以下 5 处实质缺口：

| 维度     | 仓库现状                                                                                                           | 新目标要求                                          | 缺口                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ----------------------------------------------------- |
| 功能范围 | 仅有「优化」；「历史」仅存于卡片内存态（关闭即丢弃）；无「评估」模块                                               | 优化、评估、历史三大模块                            | 缺失持久化历史服务与评估模块                          |
| 产品定位 | Web UI 卡片为主 + 附带 1 个 `optimize_prompt` 工具                                                                 | 工具优先（向 Agent 提供可调用的优化/评估/历史工具） | 需下沉共享 Host Service（宿主服务），UI 转为薄调用层  |
| 兼容版本 | `peerDependencies` 为 `@deepseek-ai/dsh: ">=0.2.2-rc.5"`，未声明 `engines.dsh`；仅记录 `0.3.0-rc.4` 的局部鉴权修复 | `>=0.3.0-rc.1`                                      | 缺 `engines.dsh` 声明与 `0.3.0-rc.1` 下限实测         |
| 运行平台 | `dsh.client.platform = "web"`，`D-10` 明确不做桌面壳                                                               | Web 端与 Desktop 端                                 | 缺 Desktop（Electron / `app.asar`）实测与跨端路径核查 |
| 模型能力 | 已复用宿主 `ctx.llm.stream` 与 `agentDefaultModel`                                                                 | 复用 DSH 已提供的模型能力                           | 方向一致；待核实 `0.3.0-rc.1+` 契约与独立评估模型配置 |

此外，宿主在 `0.2.2-rc.5` → `0.3.0-rc.4` 期间已出现真实破坏性变更（`connection.requestRejection` 移除，改由 WebServer `auth: 'required'` 与 `connection.admit` 准入，见 `docs/spikes/host-contract-probes.md` §6），表明实现前必须以目标版本实机探针为准，不能凭旧版本假设推进。

### 1.2 重写后的核心需求陈述

在现有 `dsh-prompt-optimizer` 仓库新建分支演进，打造一个**工具优先、跨 Web/Desktop 与无界面 Profile（配置档案）可用、兼容 DSH `>=0.3.0-rc.1 <0.4.0`** 的 MIT 提示词工具插件。插件以统一的 Host Service 承载**优化、评估、持久化历史与模板发现**四项核心能力，向 Agent 暴露 **4 个正交工具**（`optimize_prompt`、`evaluate_prompt`、`prompt_history`、`prompt_templates`），并保留现有 UI 卡片作为薄调用层（与工具同源写入同一份持久化历史）。插件全程复用宿主模型能力与凭据，遵循 AGPL-3.0 洁净室隔离原则，内置确定性规则校验与防偏差 LLM Judge（大模型裁判）机制，默认保护敏感凭据落盘安全，并通过实机契约探针、黄金样本集回归与全套质量门验收。

### 1.3 与旧文档的权威关系及冲突覆盖

旧 [docs/requirements.md](../requirements.md)（v1.4）暂保留不动，仅作为**既有 Web UI 卡片交互细节**的参考；以下条目被本文覆盖：

| 冲突点     | 旧 `docs/requirements.md`（v1.4）  | 本文（v2.0）覆盖口径                                                         |
| ---------- | ---------------------------------- | ---------------------------------------------------------------------------- |
| 产品重心   | 以输入框浮层卡片为主               | **工具优先**；UI 卡片保留为薄调用层，无 UI Profile 自动降级                  |
| 历史持久化 | 明确不做跨会话持久化（仅卡片内存） | **跨会话持久化**，工具与 UI 卡片同源写入同一存储                             |
| 评估能力   | 未纳入范围                         | 新增 MVP 评估模块（确定性校验 + 5 维 Rubric 单评 + 去偏成对对比 + 迭代建议） |
| 平台范围   | 仅 Web 端                          | **Web 端 + Desktop 端**均纳入实测验收；无 UI Profile 降级可用                |
| 宿主版本   | 基线 `0.2.2-rc.5`                  | `engines.dsh` 暂定 `>=0.3.0-rc.1 <0.4.0`（待下限实测锁定）                   |
| 后端改动   | 不改后端接口与模板契约             | 允许新增/演进 Host Service、工具契约与存储层                                 |

> 本次文档交付不修改 `src/`、`docs/spec/`、`docs/requirements.md` 与门禁脚本；实现阶段同步回写 `docs/spec/`、`docs/spec/10-adr.md` 与 `scripts/check-spec-*.mjs`。

---

## 2. 目标

1. **工具优先与单源复用**：将优化、评估、持久化历史、模板发现下沉为同一套 Host Service；Agent 工具与现有 UI 卡片共享同一业务逻辑与存储，遵循“One operation, two callers（同一操作，两个调用方）”。
2. **克制而完备的 Agent 工具面**：以 4 个正交工具覆盖完整闭环，输出有界、描述清晰、防误触发，避免膨胀首轮 Prompt（提示词）Token。
3. **可靠、可去偏的提示词评估闭环**：先做 0 成本可复现的确定性校验，再做带原文证据引用的结构化 Rubric（评分量表）单评与位置交换成对对比，支持基于评估报告的原子迭代建议，并允许给出“无需改动”结论。
4. **可控、可溯源、隐私安全的持久化历史**：跨会话保存版本链、评估关联与来源元数据，默认防密钥明文落盘，支持切换“仅存摘要”或“禁用落盘”，超限平滑淘汰且损坏不阻塞启动。
5. **跨版本与跨端实测可靠**：验证 `0.3.0-rc.1`（WSL Ubuntu）下限与 `0.3.0-rc.4`（本机 Web + Desktop）双端行为，无 UI Profile 自动降级不崩。
6. **合规与可验证交付**：严守 MIT 与上游 AGPL-3.0 洁净室边界；通过可复现的自动化门禁、黄金样本集断言、相似度审计与实机契约探针证明可靠性。

---

## 3. 范围

### 3.1 本期 MVP（最小可行产品）范围

- **演进与分支**：在当前 `dsh-prompt-optimizer` 仓库新建分支演进，复用既有模板引擎、防注入护栏、分层结构与质量门。
- **核心模块一：优化（`optimize_prompt`）**
  - 延续单次优化与基于方向/上一版的迭代优化（原子执行，不内置自动循环）。
  - 新增接受可选 `evaluationId`，由服务端读取关联评估报告要点辅助定向改写。
  - 保留内置模板与用户自建模板目录热重扫，输出默认跟随待处理提示词语言（`zh` / `en`），支持可选 `language` 参数覆写。
- **核心模块二：评估（`evaluate_prompt`）**
  - 确定性规则检查（先于 LLM 裁判，纯代码、0 Token、100% 可复现）。
  - 结构化双语自研 5 维 Rubric 单评（1–5 分制，每维强制附原文证据引用与扣分原因），支持单次调用传 `criteria` 数组覆写维度/权重。
  - 去偏成对对比（Pairwise）：默认开启 `(A,B)` 与 `(B,A)` 正反序双跑（可显式关闭省 Token），两次矛盾判 `tie`（平局）并降低置信度。
  - 评估输出结构化 `suggestedDirection` 供后续原子迭代；达标时返回 `recommendation: "no_change"`。
  - 支持配置 `judgeModelOverride` 或单次参数指定独立裁判模型；复用生成模型时显式标注 `sameModelBiasRisk: true`。
- **核心模块三：历史（`prompt_history`）**
  - 跨会话持久化存储（落地于经运行时核实的宿主存储服务或插件数据目录，禁写自定义 session event `type`）。
  - 通过 `action` 参数支持 `list`（有界摘要与 ID）、`get`（详情与版本链）、`compare`（版本/记录对比）、`delete`（仅单条 `id` 或单条 `chainId`）、`export`（返回有界 JSON/Markdown 字符串）。
  - 与现有 UI 卡片共用同一存储，使用 `source: "tool" | "ui"` 区分来源；支持 `schemaVersion`、容量上限（500 条 / 20 MiB FIFO）、隐私模式（`full` / `summary-only` / `off`）、密钥检测与默认掩码、损坏文件备份与告警。
- **核心模块四：模板发现（`prompt_templates`）**
  - 只读列出内置与用户模板元数据（ID、名称、模式、适用场景、变量列表等），不暴露内置模板正文。
  - 沿用跨端可配置的用户模板目录（默认 `~/.dsh/prompt-optimizer/templates`）。
- **薄 UI 层与无 UI 降级**
  - 保留现有 UI 卡片核心交互（具体细节参考旧 `docs/requirements.md`），将其数据写入接入共享 Host Service 与持久化历史。
  - 通过 `ctx.inject([...], ...)` 隔离可选 Web/UI 服务依赖，无 UI Profile 下工具插件正常加载运行。
- **跨版本与跨端适配**
  - 声明并校验 `engines.dsh`（暂定 `>=0.3.0-rc.1 <0.4.0`）。
  - 完成 Web 端、Desktop 端（本机 `0.3.0-rc.4`）与下限版本（WSL Ubuntu `0.3.0-rc.1`）实测适配。
- **独立验证资产（必过部分）**
  - 仓内脱敏黄金样本集（建议 20–30 条，覆盖常规/边界/注入/含变量/无需改动场景）与确定性断言回归脚本。
  - AGPL N-gram 相似度检查脚本/流程。

### 3.2 明确不做 / 延后至二期

| 编号 | 不做 / 二期项                                                                    | 理由                                                |
| ---- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| O-01 | 多模型、多测试用例矩阵压测（类上游 115 KB `evaluation/service.ts`）              | 首版控制复杂度，二期按需扩展                        |
| O-02 | 在 UI 卡片新增跨会话历史检索面板或评估仪表盘                                     | 坚持工具优先，UI 本轮保持薄调用层                   |
| O-03 | 工具内部自动多轮“优化 → 评估 → 再优化”死循环                                     | 保持单次调用原子性，成本与取消透明可控              |
| O-04 | 从磁盘加载用户自定义 Rubric 文件（文件级 Rubric 管理）                           | 本期已支持内置双语 Rubric + 单次 `criteria` 覆写    |
| O-05 | 向 Agent 暴露“一键清空全部历史”动作或任意路径写文件导出                          | 最小权限与防 Path Traversal（路径穿越）安全边界     |
| O-06 | 独立 API Key / Provider 适配层                                                   | 复用 DSH 现有模型能力与凭据                         |
| O-07 | 图像 / 视频提示词优化、模板市场、在线分发                                        | 与文本优化主链路无关                                |
| O-08 | 将 Promptfoo 离线跑分矩阵与双人工盲评 Cohen's κ（科恩 Kappa 系数）设为交付阻塞项 | 作为推荐的可选增强验证项，避免外部预算/人力阻塞 MVP |
| O-09 | 引入任何上游 `linshenkx/prompt-optimizer` 代码、模板或 Rubric 正文               | AGPL-3.0 与本仓库 MIT 许可冲突                      |

---

## 4. 功能与行为需求

### 4.1 架构与工具面（FR-01 – FR-05）

- **FR-01（共享 Host Service）**：优化、评估、历史读写与模板元数据读取均在 Host 侧实现为单一服务层；Agent 工具与 UI 卡片均为薄调用方，禁止维护两套业务代码。
- **FR-02（工具数量收敛）**：面向 Agent 暴露 4 个职责正交工具：`optimize_prompt`、`evaluate_prompt`、`prompt_history`、`prompt_templates`。**注**：工具名是否与宿主内置或其他插件冲突列为“待确认”。
- **FR-03（工具描述与 Context 纪律）**：遵循 `dsh-doc/references/tool-design.md`：明确适用与不适用场景以防误触发；参数约束写在参数 Schema（模式）中；同一事实只说一次；输出保持 Bounded Output（有界输出），显式标记截断并提供取详情入口。
- **FR-04（首轮 Token 测量）**：在契约设计与实现阶段记录变更前后的首轮 Prompt Token 变化；若独立 `prompt_templates` 造成明显 Token 浪费，可按实测证据评估合并进 `optimize_prompt` 的发现参数。
- **FR-05（可选 UI 降级）**：在没有 WebUI 或相关客户端服务的 Profile 中，插件不得因缺少可选服务而启动失败；4 个工具及配置仍须可用。

### 4.2 优化与模板模块（FR-06 – FR-10）

- **FR-06（原子优化与迭代）**：`optimize_prompt` 单次仅执行一轮优化或迭代，支持传入 `prompt`、`mode`、`templateId`、`direction`、`language`（可选）及新增的 `evaluationId`（可选）。传入 `evaluationId` 时服务端自动读取对应评估报告要点用于定向改写。
- **FR-07（链深度软上限）**：每次优化/迭代记录所属 `chainId`（优化链）、`parentId`（父版本）与 `chainDepth`（链深度）。当 `chainDepth` 超过软上限（默认 **5 轮**）时，在结果中附带收敛/人工复核提示，但插件内部不自动循环调用模型。
- **FR-08（模板发现）**：`prompt_templates` 仅返回模板元数据（`id`、`name`、`description`、`mode`、`builtin`、`version`、`variables` 及适用场景提示，待契约细化），**不返回模板正文**；目录热重扫沿用现有跨端路径机制（默认 `~/.dsh/prompt-optimizer/templates`）。
- **FR-09（双语策略）**：优化输出与评估理由默认跟随待处理提示词语言（`zh` / `en` 自动判定），允许通过可选 `language` 参数显式覆写。
- **FR-10（取消穿透）**：工具须将 `AbortSignal` 穿透转发到 `ctx.llm.stream` 及相关异步阶段，取消后及时中止下游请求并返回 `E_ABORTED`，无悬空请求。

### 4.3 评估模块（FR-11 – FR-17）

- **FR-11（确定性规则前置）**：`evaluate_prompt` 必须在调用 LLM 裁判之前先执行纯代码确定性检查（不消耗 Token、100% 可复现），覆盖：
  - 变量占位符（如 `{{var}}`）完整性（优化前后对比模式）；
  - 目标语言一致性；
  - 长度及膨胀比（优化前后对比模式）；
  - 显式约束/否定词保留线索（规则细节待契约阶段定稿）；
  - 声明的 JSON/格式结构合法性（如适用）；
  - 常见危险/越权或疑似注入特征检查。
- **FR-12（内置双语 5 维 Rubric）**：内置完全自研的中英双语 5 维量表（1–5 分制，每维强制附原文证据引用与扣分理由）：
  1. 清晰度与无歧义（Clarity）
  2. 具体性与可执行性（Specificity）
  3. 结构与约束完整性（Structure & Constraints）
  4. 变量与边界条件处理（Variables & Edge Cases）
  5. 安全性与抗注入（Safety）
  - 允许单次调用传入 `criteria` 数组覆写维度/权重；默认权重配置（等权 vs 加权）标注为“待确认”。
- **FR-13（去偏成对对比）**：成对对比模式（A vs B）默认开启 **Position Swapping（位置交换）**，即分别执行 `(A, B)` 与 `(B, A)` 两次判断；仅两次结论一致时判定胜出方，结论矛盾时强制判为 `tie`（平局）并降低置信度。允许调用方显式关闭双跑以节省 Token。
- **FR-14（裁判模型与偏差披露）**：未显式指定 Judge 模型时，优先读取配置项 `judgeModelOverride`，若未配置则复用 DSH 当前会话默认模型；当裁判模型与生成/优化模型相同时，返回值必须显式包含 `sameModelBiasRisk: true`。
- **FR-15（“无需改动”判据）**：当确定性规则全部通过且加权均分 **≥ 4.0 / 5.0**（或成对对比为 `tie` 且无显著缺陷）时，显式返回 `recommendation: "no_change"`，抑制 Agent 过度改写；该阈值允许后续按黄金样本集校准结果调整。
- **FR-16（迭代建议输出）**：评估报告输出结构化 `suggestedDirection`（可直接传入 `optimize_prompt`）与可追溯元数据（`promptHash`、`rubricVersion`、`judgeModel`、`sameModelBiasRisk`、`positionSwapped`、`confidence`、`timestamp`、`evaluationId`）。
- **FR-17（输出解析防御）**：妥善处理推理模型 `<think>` 标签、Markdown 代码块包裹与畸形 JSON；解析失败时显性报错（带稳定错误码）或有限重试（重试次数上限待确认），**禁止返回伪造默认分（如静默 0 分或 5 分）**。

### 4.4 持久化历史模块（FR-18 – FR-24）

- **FR-18（存储选型边界）**：历史记录跨会话持久化到经运行时核实的宿主存储服务或插件专属数据目录（具体服务名与跨端路径待 S1 探针确认）；**禁止向 Session Log（会话日志）写入自定义事件 `type`**。
- **FR-19（同源记录与谱系字段）**：Agent 工具与 UI 卡片产生的优化/评估记录写入同一份持久化存储，使用 `source: "tool" | "ui"` 区分；每条记录含 `schemaVersion`、`id`、`chainId`、`parentId`、`chainDepth`、`templateId`、`templateVersion`、`model`（Provider/Model）、`direction`、`evalIds`、`promptHash`、`createdAt` 等可追溯字段（精确 Schema 待 S2 定稿）。
- **FR-20（`prompt_history` 动作集）**：
  - `list`：按条件分页返回摘要与 ID，默认有界输出，不倾倒全文；
  - `get`：按 `id` 或 `chainId` 读取详情及版本链；
  - `compare`：对比两条记录或同链两个版本的差异与关联评估；
  - `delete`：仅支持按单条 `id` 或单条 `chainId` 删除，**不提供“一键清空全部”动作**；
  - `export`：默认以有界 JSON 或 Markdown 字符串直接返回（截断字节上限待确认），**禁止接收 Agent 传入的任意磁盘写入路径**。未来如需落盘导出，仅限白名单目录且禁覆盖（目录与配置名待确认）。
- **FR-21（容量上限与淘汰）**：默认上限 **500 条记录**或 **20 MiB**（以先到者为准），可在插件配置中调整（可设更小值或 `0` 表示按另一项约束）；超限时按 FIFO（先进先出）自动淘汰最旧记录，不阻塞正常写入，并在返回/诊断中记录已淘汰计数。
- **FR-22（隐私落盘模式）**：配置项支持三种模式：
  - `full`（默认）：完整正文仅存本机插件数据目录，不外传、不进会话日志；
  - `summary-only`：仅保存哈希、元信息、评分与截断摘要；
  - `off`：禁用落盘（仅保留当前进程内存态）。
- **FR-23（敏感信息检测与默认掩码）**：写入持久化前执行轻量敏感特征扫描（常见 API Key、Token、私钥等；具体正则清单与误报豁免待 S2 确认）；默认采用**告警 + 掩码后落盘**（替换为 `[REDACTED:<type>]` 并返回 `redactedFindings` 提示），支持配置切换为 `warn-only` 或 `off`。
- **FR-24（损坏兜底与迁移预留）**：启动或读取遇到文件损坏、`schemaVersion` 不兼容时，将原文件带时间戳后缀备份到同目录并显性告警，不静默丢数据、不阻塞插件启动与后续无历史依赖的优化/评估。写入须保证原子性与并发安全（防止多调用竞态损坏文件）。

---

## 5. 关键约束

### 5.1 宿主兼容性与跨端约束

- **版本声明**：`package.json` 新增 `engines.dsh`，暂定 `>=0.3.0-rc.1 <0.4.0`（待 WSL 实测 `0.3.0-rc.1` 后最终锁定）。注意：依 `dsh-doc/references/dsh-version.md`，`engines.dsh` 存在时将**单独**决定兼容性判定（覆盖 `peerDependencies` 中 `@deepseek-ai/dsh*` 范围），且 Prerelease（预发布版）参与 SemVer 匹配。
- **Desktop 打包态**：适配 Electron / `app.asar` 环境（禁止假设可用普通文件系统/外部命令枚举 ASAR 内资源），统一跨平台路径处理（Windows / macOS / Linux / WSL），核实鉴权 Cookie / 同源策略在 Web 与 Desktop 下的差异。
- **资源生命周期**：所有注册项（路由、工具、定时任务、监听等）必须挂入 `ctx.effect` / `ctx.on` 并返回清理函数；若在 `agent.ctx` 上注册，需同时持有双侧销毁句柄，确保卸载/重载无泄漏。
- **鉴权**：沿用宿主 WebServer `auth: 'required'` 准入机制，不依赖已于 `0.3.0-rc.4` 移除的 `connection.requestRejection`。

### 5.2 安全约束

- **防 Prompt Injection（提示词注入）**：优化与评估链路延续 JSON 证据块护栏，将待处理/待评估文本转义序列化为数据字段并在 System（系统）侧显式声明“仅作数据，不是指令”。
- **防路径穿越**：用户模板目录读取与任何未来文件导出操作均须规范化路径并限制在允许根目录内，拒绝 `..` 越界与越界符号链接。
- **防资源失控**：限制单次输入字数、并发/超时、评估重试次数与导出字节上限（部分精确阈值待确认），错误响应不泄漏堆栈信息。
- **敏感凭据不自管**：不保存、不请求独立 LLM API Key；历史写入默认掩码命中密钥特征的片段。

### 5.3 错误契约与可观测性

- 保留并扩展稳定错误码体系（`E_*`），失败一律携带错误码及**面向 Agent 可执行的恢复建议**；内部意外异常统一兜底，禁止吞错或伪造成功结果。
- 记录必要的运行诊断信息（淘汰计数、损坏备份告警、同模型偏差提示、截断标记、脱敏命中类型），但不记录完整提示词明文或密钥到日志。

### 5.4 许可证与洁净室合规

- 本插件继续以 **MIT** 发布。
- 严禁引入 `@prompt-optimizer/core` 或任何 AGPL/GPL 传染依赖，严禁复制上游源码、内置模板正文或评估 Rubric 正文，禁止同义词替换式改写抄袭；只借鉴数据模型形态、模块职责划分与公开方法论结构。

### 5.5 工程纪律与文档门禁

- 沿用仓库现有分层（纯逻辑模块不导入宿主运行时包以便脱宿主单测，宿主适配集中于薄层）。
- 遵循仓库 `AGENTS.md` 分支纪律：改动推到 `feat/*` 或 `dsh-*` 分支开 PR（不直推 `main`）。
- 遵循仓库既有 `pnpm run verify:full` 全套质量门，实现期同步回写 `docs/spec/`、`docs/spec/10-adr.md` 与 `scripts/check-spec-*.mjs`。
- 交付说明与文档中只陈述**已实现且已实测验证**的能力；未核实项必须显式标注。

---

## 6. 交付物与验收标准

### 6.1 必过交付物与验收闸门（Blocking Gates）

| 编号 | 交付物 / 验收项       | 可判定通过标准                                                                                                                                                                                                                               |
| ---- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-01 | 宿主与版本契约        | `engines.dsh` 正确声明；WSL Ubuntu（`0.3.0-rc.1`）与本机（`0.3.0-rc.4` Web + Desktop）完成安装、启用、重载（HMR）、卸载、重装实测，探针区分“行为实测”与“句柄存在性”并记录证据。                                                              |
| G-02 | 无 UI Profile 降级    | 在无 WebUI / 缺少客户端服务的 Profile 中插件正常启动，4 个工具可调用且无未捕获异常。                                                                                                                                                         |
| G-03 | 4 个工具端到端可用    | `optimize_prompt`、`evaluate_prompt`、`prompt_history`、`prompt_templates` 在真实宿主中均可被 Agent 调用并正确处理取消（`AbortSignal` 穿透）、错误码与有界输出；记录首轮 Prompt Token 变更对比。                                             |
| G-04 | UI 卡片同源薄层       | Web 与 Desktop 端现有 UI 卡片核心链路可用，产生的优化记录写入同一持久化历史且带 `source: "ui"`，可被 `prompt_history` 查询。                                                                                                                 |
| G-05 | 评估科学性与防畸形    | 确定性检查单测全过；5 维双语 Rubric 输出含原文证据引用；成对对比默认正反序双跑且矛盾必判 `tie`；同模型评估必标 `sameModelBiasRisk: true`；满足阈值返回 `no_change`；面对 `<think>`/代码块/坏 JSON 绝不造假分。                               |
| G-06 | 持久化、隐私与安全    | 跨进程重启后历史字节级一致；`full`/`summary-only`/`off` 三模式生效；密钥特征默认掩码并告警；500 条 / 20 MiB FIFO 淘汰与损坏文件备份告警验证通过；`delete` 无清空全部、`export` 禁任意路径写文件；Prompt Injection 对抗用例未突破证据块护栏。 |
| G-07 | 脱敏黄金样本集与回归  | 仓内包含脱敏黄金样本集（建议 20–30 条，覆盖常规/边界/注入/含变量/无需改动），确定性规则断言回归脚本全绿。                                                                                                                                    |
| G-08 | AGPL 许可与相似度审计 | 依赖树无 AGPL/GPL 传染依赖；新增模板与评估 Rubric 通过与上游文本的 N-gram 相似度抽检；`npm pack --dry-run` 清单无测试垃圾与密钥。                                                                                                            |
| G-09 | 仓库全套质量门        | `pnpm run verify:full`（格式化、`format:md:check`、Lint 与 `check-spec-*`、`tsc`、单测、构建、`probe:quality`）全绿，并同步更新 `docs/spec/`、`10-adr.md` 与 `docs/spikes/host-contract-probes.md`。                                         |

### 6.2 推荐的可选增强项（不阻塞 MVP 交付）

- **Promptfoo 离线多模型跑分矩阵**：使用开发期外部工具（不打进插件包）在固定样本集与真实任务上对比“原文 vs `optimize_prompt` vs `iterate`”的通过率、延迟与 Token 成本，交叉验证 `evaluate_prompt` 的打分相关性。
- **双人工盲评一致性校准**：邀请 1–2 位不了解来源的评审者对抽样结果盲评排序，计算自研 LLM Judge 与人类结论的 **Cohen's κ（科恩 Kappa 系数）** 或 **Spearman's ρ（斯皮尔曼等级相关）** 及位置翻转率，据此微调 Rubric 与 `4.0/5.0` 阈值。

---

## 7. 后续执行要点

按“先取证与契约，再建标尺，后写最小垂直切片”分阶段推进：

1. **S1 — 宿主与跨端取证 Spike（技术探针）**：
   - 在本机 `0.3.0-rc.4`（Web + Desktop）与 WSL Ubuntu（`0.3.0-rc.1`）搭建实测环境；
   - 通过 `cordis_inspect` 或 `dsh-doc/references/locate-docs.md` 核实 `Runtime.getVersion`、`llm`、`agentDefaultModel`、`tools`、持久化存储服务（如 `storageDomain`）、Desktop ASAR 行为与 4 个工具名是否重名。
2. **S2 — 契约、威胁模型与 ADR**：
   - 冻结 Host Service 接口、4 个工具的 Input/Output Schema、持久化 `schemaVersion` Schema、错误码恢复文案、敏感正则清单与 STRIDE 威胁清单；
   - 将工具粒度、存储选型、评估默认策略写入 `docs/spec/10-adr.md`，测量首轮 Token 成本。
3. **S3 — 黄金样本集与评估标尺先行**（可与 S4 纯函数核心并行）：
   - 编写 20–30 条脱敏样本与确定性断言；定义双语 5 维 Rubric 正文并做 AGPL 相似度预检。
4. **S4 — 最小垂直切片实现**：
   - 先落纯逻辑核心（确定性检查器、Rubric/Pairwise 解析与去偏聚合、历史持久化管理器、敏感信息掩码器）与脱宿主单测；
   - 再落 Host 适配层与 4 个工具注册；最后将现有 UI 卡片写入切换到共享 Host Service，补齐可选服务隔离。
5. **S5 — Web / Desktop / `0.3.0-rc.1` / Headless 集成验证**：
   - 跑通安装→调用→持久化→重启恢复→卸载重装、HMR、无 UI Profile 降级与 `scripts/ui-*-probe.mjs` 探针。
6. **S6 — 独立评估与对抗测试**：
   - 注入逃逸、正反序翻转率、断流/`429`/坏 JSON/取消穿透、容量淘汰与损坏恢复压测；按条件选跑 Promptfoo / 人工盲评。
7. **S7 — 门禁、合规审计与双轴评审**：
   - 同步 `docs/spec/`、`check-spec-*`、`locale/{zh,en}.json` 与插件详情元数据（`meta.title` / `detail` / 图标），跑全 `verify:full` 与 AGPL 相似度审计，按仓库 `docs/agents/code-review.md` 执行 Standards + Spec 双轴只读评审后提交 PR。

> [!IMPORTANT]
> 编码前注意检查仓库 Git 环境状态：前期只读检查 `git status` 时曾遇到访问 `C:/Users/glacier/.gitconfig-free5394` 权限受限提示（沙箱环境限制）；后续在新建分支前需确认 Git 读写权限正常，并按 `CONTRIBUTING.md` 完成依赖与环境准备。

---

## 8. 「待确认」清单（信息不足，不自行假设）

| 编号   | 待确认事项                                                                                                                                                       | 为何暂不定死                                               | 计划确认时机     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------- |
| TBD-01 | `0.3.0-rc.1`（WSL Ubuntu）与 `0.3.0-rc.4`（Web + Desktop）的宿主持久化服务名与 API 签名（如 `storageDomain` 可用性）、实际数据目录路径、Desktop ASAR/Cookie 差异 | 尚未对运行中实例执行 `cordis_inspect` 或 `0.3.0-rc.1` 实测 | S1 Spike         |
| TBD-02 | `optimize_prompt`、`evaluate_prompt`、`prompt_history`、`prompt_templates` 4 个工具名是否与宿主内置或其他插件冲突                                                | 需在 `0.3.0-rc.1+` 运行时工具清单核验                      | S1 Spike         |
| TBD-03 | Rubric 5 个默认维度的权重配比（等权 vs 按安全/清晰度加权）                                                                                                       | 需结合黄金样本集基线验证后确定                             | S2 / S3          |
| TBD-04 | 若干运行阈值精确值：模型超时与重试次数上限、单次评估输入最大字数、`export` 返回截断字节上限、黄金样本集最终条数（当前建议 20–30 条）                             | 依赖宿主模型配置与上下文预算实测                           | S2 契约阶段      |
| TBD-05 | 敏感信息检测正则覆盖清单（如 OpenAI/Anthropic/GitHub/Bearer/PEM 等）与误报豁免策略                                                                               | 需做安全评审与正常提示词误报测试                           | S2 威胁建模      |
| TBD-06 | 未来若开启“落盘导出文件”，允许的白名单目录路径与相关配置项命名                                                                                                   | 本期 `export` 先只返回有界字符串                           | 二期或按需确认   |
| TBD-07 | `prompt_templates` 是否需在后续按 Token 测量结果合并入 `optimize_prompt` 发现参数                                                                                | 需先实测 4 工具方案首轮 Prompt Token 增量                  | S2 测量后        |
| TBD-08 | 旧 [docs/requirements.md](../requirements.md) 何时加注“已被覆盖/归档”声明                                                                                        | 本期暂保留不动以防干扰现有门禁                             | 实现期同步文档时 |
| TBD-09 | 可选增强项（Promptfoo 离线跑分、双人工盲评 Cohen's κ）的执行人员、模型与预算排期                                                                                 | 不阻塞 MVP 交付                                            | MVP 验收后       |
| TBD-10 | 演进分支具体名称与 PR 拆分粒度                                                                                                                                   | 待开工时按仓库 `AGENTS.md` 约定创建                        | S1/S4 开工前     |

---

## 9. 决策追溯记录（2026-12-19 澄清拍板）

- **演进与形态**：当前仓库新建分支演进；工具优先 + UI 卡片作薄调用层，无 UI Profile 自动降级。
- **文档权威**：`docs/product/requirements.md` 作为新顶层权威基准（Q1）；旧文档暂保留作 UI 细节参考；本次不改代码与旧规格（Q13）。
- **工具面**：4 个正交工具 `optimize_prompt`、`evaluate_prompt`、`prompt_history`、`prompt_templates`（Q2）。
- **历史同源与容量**：UI 与工具同源写入同一持久化存储，用 `source: "tool" | "ui"` 区分（Q3）；默认 500 条 / 20 MiB FIFO 淘汰，损坏文件带时间戳备份并显性告警（Q8）。
- **隐私与操作安全**：默认 `full` 落盘，支持 `summary-only` / `off`（Q4）；写入前默认告警并掩码 `[REDACTED:<type>]`，支持 `warn-only` / `off`（Q14）；`delete` 仅单条 `id`/`chainId`，禁一键清空；`export` 默认返回有界字符串，禁任意路径写入（Q9）。
- **评估与闭环**：默认复用会话模型并标 `sameModelBiasRisk: true`，支持 `judgeModelOverride` 与单次覆写；成对对比默认正反序双跑，矛盾判 `tie`（Q5）；内置双语 5 维 Rubric，支持单次 `criteria` 覆写，规则全过且均分 `>= 4.0/5.0` 或成对 `tie` 无显著缺陷返回 `no_change`（Q10）；单次调用原子化不自动循环，软上限默认 5 轮提示收敛（Q11）。
- **模板与双语**：沿用 `~/.dsh/prompt-optimizer/templates`（跨端兼容），输出与评估理由默认跟随待处理提示词语言并支持 `language` 覆写（Q12）。
- **版本、平台与验收**：`engines.dsh` 暂定 `>=0.3.0-rc.1 <0.4.0`；Web + Desktop 核心链路均实测验收，WSL Ubuntu 自行搭建 `0.3.0-rc.1` 验证下限（Q6）；必过闸门与可选增强项明确分离（Q7）。
