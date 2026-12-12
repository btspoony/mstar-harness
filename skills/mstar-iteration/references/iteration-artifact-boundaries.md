# iteration-start 产物边界（specs · iterations · knowledge）

> **When**: Phase 1 prototype checkpoint (§1.2.5), formal drafting (§1.3) and Review & Edit (§1.6). The confirmed prototype revision stays under `prototypes/` as the acceptance baseline for visual and behavioral criteria; iteration specs under `<iteration-id>/specs/`. Existing execute/close boundaries below remain unchanged.
> **Conflict**: 三层语料的边界以 **`mstar-doc-corpus`**（SKILL.md § The three layers）为准，过程产物边界以 `mstar-artifacts/references/knowledge-and-designs.md` 为准；冲突以 **`mstar-harness-core`** 为准。

## 三棵树分工（HARD）

三棵树中 **specs · knowledge** 的落点、长期价值与写者 → **`mstar-doc-corpus`**（SKILL.md § The three layers；specs 骨架 → `mstar-doc-corpus/references/specs.md`，knowledge 形状 → `mstar-doc-corpus/references/knowledge-format.md`）；**iterations** 的落点与写者 → `mstar-artifacts` `mstar-artifacts/references/knowledge-and-designs.md`。本文件其余各节只补充 iteration package 布局、`{SPECS_DIR}/` 准入与角色编辑域。

## `{ITERATION_DIR}/<iteration-id>/` 迭代 package（目录优先）

**Canonical layout** (new starts): create the package early for the §1.2.5 prototype. Autonomous starts retain the direction rationale in root `direction-lock.md` before the prototype; interactive starts retain HTML and its feedback history. Only after the checkpoint disposition does §1.3 author compass/guides/specs. The rationale is not a host action; registration, coordinator binding and hook timing belong to `phase-1-prepare.md` §1.5.

```text
{ITERATION_DIR}/
  README.md                         # 散文导览（可选；不再作迭代登记表）
  <iteration-id>/
    direction-lock.md               # Autonomous lock-time rationale; retained after drafting
    prototypes/                     # Design preview, revision/feedback and confirmation or autonomous disposition
    delivery-compass.md             # 迭代状态 SSOT（frontmatter status）
    README.md                       # 散文导览（可选；文档按路径与 frontmatter 发现）
    guides/                         # 探索笔记、过程指南、未锁定权衡
    specs/                          # 迭代级规格草案
```

| 子路径 | 放什么 | 不放什么 |
|--------|--------|----------|
| **`delivery-compass.md`** | 范围、plans 表、验收、分支策略、close 摘要 | 长文探索正文（链到 `guides/` / `specs/`） |
| **`prototypes/`** | Plain-language visual HTML for interactive review; HTML/Markdown/JSON with rationale for autonomous mode; retained feedback/disposition context, and the confirmed revision as the acceptance baseline for visual and behavioral criteria | Frozen specs, production code/API or runnable acceptance evidence |
| **`guides/`** | 候选方案、调研、会议记录、实施过程说明 | 已锁定的仓库级规范 |
| **`specs/`** | 本迭代演进中的规格、迭代内契约草稿 | 已锁定、跨迭代的仓库级权威（Phase 3 提升时写入 `{SPECS_DIR}/`） |
| **`README.md`** | 散文导览（可选；可留 package 说明、`Promoted to:` 标注） | 作为 documents 登记表（文档归属由路径与 frontmatter 决定，见下） |

**身份与发现（Git 权威）**：

- 迭代 identity 是 ACTIVE workflow 行加其 compass（`delivery-compass.md` frontmatter `iteration_id`）；compass 位置、description 与 package 内文档由文件路径与 frontmatter 决定——`listDocuments` / `getDocument` 直接发现，没有登记行，也没有 discover/import 步骤。
- `{ITERATION_DIR}/README.md` 与 `<iteration-id>/README.md` 保留为**散文**（导览、`Promoted to:` 标注）；**不再**维护「一行 = 一次迭代」登记行或 package Documents 登记表。新 clone 直接读到 tracked 正文；`store.db` 是本地进程产物，执行历史不随 clone 传递。

**Compass 解析顺序**（读）：

1. `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`（canonical）
2. Legacy flat：`{ITERATION_DIR}/<iteration-id>-delivery-compass.md`（仅兼容读；新写禁止）

**禁止（新写）**：根目录 `<iteration-id>-delivery-compass.md`、根目录 `<iteration-id>-working-guide.md`。轻量入口一律进 `<iteration-id>/guides/`。

## `{SPECS_DIR}/` 准入（仓库级长期）

**Phase 1 角色写入 `<iteration-id>/specs/`；全局 `{SPECS_DIR}/` 在 Phase 3 iteration-close 提升时写入。** 进入 `{SPECS_DIR}/` 的内容须满足**至少一条**：

- 决策**已锁定**，变更需显式评审
- 跨 plan、跨迭代仍成立
- 本迭代及后续 plan 的 **`primary_spec` / `spec_refs`** 权威来源

**迭代期产物的去向**（均落在 `<iteration-id>/` package）：

- 迭代内演进的规格草案 → **`<iteration-id>/specs/`**
- 探索 scratch → **`<iteration-id>/guides/`**
- 实施踩坑（未整理）→ 该 plan `Done` 后 capture（**`mstar-knowledge`**）

## Knowledge capture 与 Phase 3 语料提升

- **per-plan**：每个迭代 plan `Done` 后 → **`mstar-knowledge`** capture；迭代行在 delivery worktree 写 tracked `{KNOWLEDGE_DIR}` / `CONCEPTS.md`，有 tracked 变更时立即推进该 plan 的 layer ref（无变更的 reasoned `skipped` 不提交），独立 plan 在 delivery branch 写并随 PR 交付。
- **Phase 3**：只提升 specs/ADR（**`mstar-doc-corpus`**：specs 准入/骨架、ADR 记录契约）；不重复 knowledge 盘点。本轨写入 delivery worktree，随 close commit 交付。
- **iteration-start §1.6**：product / architect **不得**向 `{KNOWLEDGE_DIR}/` **新增**；误写由 writing-specialist 迁回 **package**。

## §1.6 selected-role editing scope

Selection/reassessment and include/omit rationale → `phase-1-prepare.md` §1.6. Prototype-stage participation is optional and its contributions are reused; it does not force a formal product/architect round or replace one when selected.

| Role | Edit scope when invoked | Prohibited | Marker duty |
|------|-------------------------|------------|-------------|
| **product-manager (selected as needed)** | Compass, plans and relevant package guides/specs; align product criteria with the retained prototype | New `{KNOWLEDGE_DIR}/` documents | Clear owned product scope/priority/acceptance markers |
| **architect (selected as needed)** | Same package/documents, technical specs/contracts in particular; consume prototype feasibility decisions | New `{KNOWLEDGE_DIR}/` documents | Clear owned architecture/contract/design markers |
| **writing-specialist (mandatory, last)** | Current edited documents, package corpus hygiene and directly related existing knowledge references | Compound promotion or replacing unresolved specialist design work | Clear owned writing/hygiene markers; check all markers/questions, return missing specialist work for PM re-selection |

Marker syntax/owners → `phase-1-prepare.md` §1.3; clearance, reports and lock obligations → §1.6. Omitted roles have no fake receipts and leave no specialist markers or blocking questions.

Phase 2 执行期：各角色可继续向 **`<iteration-id>/`** 追加 guides/specs；**仍不**直写 `{KNOWLEDGE_DIR}/`。

## plans[].metadata 挂接

| 内容 | 挂接键 | 路径 |
|------|--------|------|
| 仓库级锁定规格 | `primary_spec` / `spec_refs` | `{SPECS_DIR}/` |
| 迭代上下文 | `iteration_compass` / `iteration_refs` | `{ITERATION_DIR}/<iteration-id>/delivery-compass.md` + 同目录下 docs |
| Retained prototype baseline | Existing `iteration_refs` (normal producer path) + compass/plan links | `{ITERATION_DIR}/<iteration-id>/prototypes/`; path/revision and genuine confirmation or autonomous disposition; the confirmed revision is the acceptance baseline each visual criterion (evidence type `screenshot/video`) names in its `Prototype revision` cell (plan `prototype_revision` / `prototype_confirmation`) and each capture record is compared against; a nonvisual criterion (`test`, `trace`, `manual checklist`) keeps `N/A` in that cell and owes no capture, and the prototype is never runnable evidence |
| 知识库（已有） | 仅历史链接 | `{KNOWLEDGE_DIR}/` — **start 不新增** |

## 反模式

- 用 `{KNOWLEDGE_DIR}/` 存迭代探索（应进 `<iteration-id>/guides/`）
- Putting a prototype in specs/knowledge, using it as runnable acceptance evidence, or losing its approved revision when revising the design
- iteration-close **不**盘点 knowledge（per-plan 已完成）；只做 specs/ADR 提升
- 把迭代 package 草案直接复制进 `{SPECS_DIR}/` 而不锁定评审
- 提升时整文件复制（应结构化重写）
- 新写仍把 compass 放在 `{ITERATION_DIR}/` 根目录（应用 `<iteration-id>/delivery-compass.md`）
