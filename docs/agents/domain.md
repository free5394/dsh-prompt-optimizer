# 领域文档

工程技能在探查代码库时应当如何使用这个仓库的领域文档。

## 布局结论

**本仓库使用 single-context**：全仓库共用根目录一份 `GLOSSARY.md`，架构决定放在 `docs/adr/`。不使用 `GLOSSARY-MAP.md`，也不设各子项目独立的 `GLOSSARY.md`。

## 探查之前，先读这些

- 仓库根目录的 **`GLOSSARY.md`**。
- **`docs/adr/`**：读与你要动的那块区域相关的 ADR。

如果这些文件里有缺失的，就**直接继续，不必声张**。不要指出它们缺失，也不要建议预先创建。`/domain-modeling` 技能（经由 `/grill-with-docs` 和 `/improve-codebase-architecture` 到达）会在术语或决定真正确定下来时按需创建它们。

## 文件结构

单上下文仓库（本仓库的布局）：

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

## 使用词汇表里的词

当你的产出需要命名一个领域概念时（在议题标题、重构提案、假设、测试名称里），使用 `GLOSSARY.md` 里定义的那个词。不要改用词汇表明确回避的同义词。

如果你需要的概念还不在词汇表里，那是一个信号：要么你在造一套这个项目不用的说法（重新考虑），要么这里确实有空白（记下来，交给 `/domain-modeling`）。

## 标出与 ADR 的冲突

如果你的产出与已有的 ADR 矛盾，明确说出来，而不是悄悄覆盖：

> _与 ADR-0007（事件溯源的订单）矛盾，但值得重新讨论，因为……_
