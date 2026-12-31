---
module: harness skills
date: 2026-08-22
last_updated: 2026-12-04
problem_type: best_practice
category: best-practices
severity: medium
plan_id: <plan-id>
tags:
  - knowledge-usage
  - knowledge-index
  - info-source-priority
  - iteration-research
  - pre-implement
applies_when:
  - 任何 mstar 项目开始非平凡工作前
  - iteration Phase 1 Research 阶段
  - implement 派发前
---

# Knowledge 使用门禁：结晶必须可被发现并被使用

## Context

`{KNOWLEDGE_DIR}` 是项目经验结晶的 SSOT（iteration-close 经 `mstar-knowledge` 写入）。但「只结晶不使用」会让知识库沦为死档案：101 篇知识文档若无消费路径，等于没有。

Audit 2026-08-22 发现：原 harness 中 knowledge 的使用是**条件式**的——implement 前读取依赖 `plans[].metadata` 登记了 `primary_spec`/`spec_refs` 等链接；PM 若忘了登记，implementer 默认不读知识库。核心入口（信息源优先级、iteration Phase 1 Research）也没有 knowledge 索引。

## Guidance

**发现（discover）而非仅登记（honor）**：knowledge 消费分两层，两层都要：

1. **发现级（默认）**：直接扫描 `{KNOWLEDGE_DIR}` 的 tracked 文件——目录树加每个文件的 frontmatter（`title` / `document_kind` / `lifecycle` / `description`）就是索引，`listDocuments` / `getDocument` 直接返回；没有登记步骤，`{KNOWLEDGE_DIR}/README.md` 若存在仅为散文导览。
   - `mstar-harness-core` 信息源优先级 = 用户指令 → `AGENTS.md`/`CLAUDE.md` → **当轮相关 knowledge 文档（按路径与 frontmatter 直接发现）** → `mstar-*` skills → 角色正文。
   - Knowledge **永不**高于用户 / AGENTS。
   - 只读筛选元数据（title/description/lifecycle）再读命中正文，不要求通读全库。
2. **链接级输入（增强）**：`plans[].metadata` 的 `primary_spec` / `spec_refs` / `iteration_compass` / `iteration_refs` 仍须读取（knowledge-and-designs.md）——冻结输入是强约束，发现式扫描是默认义务。

**生命周期位置**：iteration Phase 1 §1.1 Research 直接扫描 `{KNOWLEDGE_DIR}` 取 knowledge 候选；implement 派工前默认扫描（即使 metadata 无链接）；iteration-close 结晶时同时检查旧知识是否过时（`mstar-knowledge` `## Workflow — Maintain`）。

## Why This Matters

- 结晶成本（compound 结构化重写）只有在使用收益存在时才划算。
- 单一入口（`{KNOWLEDGE_DIR}` 目录树 + frontmatter）比「记得登记 metadata」可靠：metadata 是 PM 记忆负担，直接扫描是默认动作。
- 只读筛选元数据不读全库 → 上下文开销可控（每次约 1 次目录扫描）。

## When to Apply

- 新建 mstar 项目：确认 `{KNOWLEDGE_DIR}` 的文档在位且 frontmatter 完整（`listDocuments` 可发现），且 harness 信息源指向该目录。
- PM 派 implement 前：检查 plan 是否有 knowledge 链接；无链接也默认扫描 `{KNOWLEDGE_DIR}`。
- 任意非平凡任务开始：先查知识库，再向用户提问（`mstar-phase-gates` clarify 纪律同源）。

## Examples

- 本迭代（iter-<plan-id>）实现前，任务 reviewer 与 implementer 通过路径 + frontmatter 发现 `docs/knowledge/architecture-patterns/` 既有模式，避免重复设计。
- 反例（改造前）：`plans[].metadata` 未登记 knowledge 链接时，implementer 不读 `{KNOWLEDGE_DIR}`，重复了既有坑。

## 相关

- `mstar-phase-gates` 信息源优先级（harness-core §信息源）
- `mstar-iteration` §1.1 Research（扫描 `{KNOWLEDGE_DIR}`）
- `mstar-knowledge`（结晶写路径 + Maintain 维护，不新增读路径）
