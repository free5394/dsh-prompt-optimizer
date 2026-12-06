# dsh-prompt-optimizer 规格文档索引

> 状态：维护中（实现阶段）
> 最后更新：2026-12-06
> 上游依赖：—

本目录是 `dsh-prompt-optimizer` 插件的规格与设计文档，遵循 SDD（Spec-Driven Development，规格驱动开发）。**产品已进入实现阶段：实现位于 `src/`、`test/`，本目录的规格需与代码同步。** 技术细节仅以伪代码、接口签名、数据结构描述、示例片段呈现，均标注「仅用于说明，不用于实现」。

## 文档清单

| 文件                   | 内容                                                                           | 状态                 | 批次 |
| ---------------------- | ------------------------------------------------------------------------------ | -------------------- | ---- |
| `README.md`            | 索引、阅读顺序、编号规则                                                       | draft                | B1   |
| `00-overview.md`       | 目标、范围、明确不做、读者、术语表、与上游关系                                 | draft                | B1   |
| `01-requirements.md`   | 用户故事、功能需求、非功能需求、优先级                                         | draft                | B1   |
| `02-flows.md`          | 主流程时序、8 态状态机、异常流程、降级                                         | draft                | B2   |
| `03-data-model.md`     | 配置项、卡片状态模型、SSE 帧、错误码枚举                                       | draft                | B2   |
| `04-api.md`            | HTTP 路由、SSE 帧、工具契约、Config、包清单契约                                | draft                | B3   |
| `05-templates.md`      | 模板分类模型、7 个模板规格、证据护栏、双语与冲突规则                           | draft                | B4   |
| `templates/*.md`       | 7 个模板的中英正文（每模板一文件）                                             | draft                | B4   |
| `06-ui.md`             | 入口按钮、卡片布局、控件、状态视图、上下对照、版本链、历史、继续优化、样式约束 | draft                | B5   |
| `07-security-nfr.md`   | 鉴权、限额、隐私、错误边界、许可隔离、性能、日志                               | draft                | B5   |
| `08-acceptance.md`     | 验收标准、测试用例、冒烟清单、需求可追溯矩阵                                   | draft                | B6   |
| `09-plan.md`           | 里程碑、任务拆分、风险、编码启动条件                                           | draft                | B6   |
| `10-adr.md`            | 架构决策记录                                                                   | draft（ADR-001–009） | B6   |
| `11-open-questions.md` | 未定项与假设台账                                                               | draft                | B6   |

## 阅读顺序

1. 只想了解做什么：`00-overview.md` → `01-requirements.md`
2. 要评审行为与数据：`02-flows.md` → `03-data-model.md`
3. 要对接实现：`04-api.md` → `05-templates.md` → `templates/*.md`
4. 要评审界面：`06-ui.md`
5. 要验收或排期：`08-acceptance.md` → `09-plan.md`
6. 要追溯「为什么这么定」：`10-adr.md`；「还没定的」：`11-open-questions.md`

## 编号规则

| 前缀      | 含义                                                        | 出现位置                                |
| --------- | ----------------------------------------------------------- | --------------------------------------- |
| `US-xx`   | 用户故事                                                    | `01-requirements.md`                    |
| `FR-xx`   | 功能需求（`FR-01`–`FR-47`，编号不连续，已删除的编号不复用） | `01-requirements.md`，被 `04`/`08` 引用 |
| `NFR-xx`  | 非功能需求                                                  | `01-requirements.md`，被 `07` 引用      |
| `S-xx`    | 范围内能力                                                  | `00-overview.md`                        |
| `D-xx`    | 明确不做项                                                  | `00-overview.md`                        |
| `AC-xx`   | 验收标准                                                    | `08-acceptance.md`                      |
| `TC-xx`   | 测试用例                                                    | `08-acceptance.md`                      |
| `T-xx`    | 实施任务                                                    | `09-plan.md`                            |
| `TM-xx`   | 卡片状态迁移                                                | `02-flows.md`                           |
| `ADR-xxx` | 架构决策                                                    | `10-adr.md`                             |
| `OQ-xx`   | 未定项 / 假设                                               | `11-open-questions.md`                  |
| `E_*`     | 错误码                                                      | `03-data-model.md` 定义，`04` 引用      |

编号一经分配不再复用；删除的编号留空，不重新分配。编号按**分配顺序**递增，不要求与文档中的出现顺序一致（如 `TC-49` 位于集成用例段、`TC-50`–`TC-53` 与 `TC-54`–`TC-65` 位于异常用例段）。

## 写作约定

- 正文简体中文；标识符、字段名、错误码、命令保持英文原样。
- 术语首次出现按「English term（中文释义）」标注，行业通用缩写（API、SDK、SSE、HTTP）豁免。
- 需求、约束、接口、验收一律条目化，一句一条，可单独判定通过与否。
- 引用上游 `linshenkx/prompt-optimizer` 时只写结论与文件行号出处，不搬运其 AGPL 模板正文。
- 任何未经宿主实测验证的接口行为，作为假设登记到 `11-open-questions.md`，正文中以 `（假设 OQ-xx）` 标注。

## 相关材料

`docs/analysis/` 下两份勘察报告为本文档的输入材料，非本阶段交付主体：

- `docs/analysis/prompt-optimizer.md`：上游项目的定位、架构、模板模型、注入机制、许可风险
- `docs/analysis/dsh-plugin-api.md`：宿主 0.2.2-rc.5 的插件接口、槽位、模型调用、路由、已知限制
