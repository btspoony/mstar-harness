# Capture workflow

## Workflow — Capture

**Inflow workflow**: a solved problem or a completed plan exists, and must be judged (Q1–Q8) and possibly written. Full step detail (Gather context / Overlap detection / Write incl. frontmatter schema + path + validate / Discoverability check / CONCEPTS.md synergy / Document placement / Refresh trigger) → **`references/compound-workflow.md`**。

### Integration with mstar lifecycle

Compound 是**被生命周期流程调用**的知识结晶流程：本 SKILL 只拥有**执行步骤**（下方 + `references/compound-workflow.md`）；**触发时机、cwd、写入面与结果记录面由调用方流程声明**。本 SKILL **不复述调用方细节，也不维护调用方清单** —— 调用方各自指向本技能的步骤文件。

每个 development plan `Done` 后执行一次（迭代行与独立 plan 相同），产出 `created` / `updated` / reasoned `skipped`。知识文档是 Git 通道的 durable 产物；run lifecycle 记录在 `{RUNS_DIR}/<run-id>/ledger.{json,md}`，收口由 `mstar run archive --run <id>` 完成：

- **迭代行**：在 delivery worktree 写 tracked `{KNOWLEDGE_DIR}` / `CONCEPTS.md`；有 tracked 变更时立即推进该 plan 的 layer ref（交付线），无变更的 reasoned `skipped` 只记录、不产生空 commit。disposition 记入该 plan 的 `## Review Gate Summary`。Child row 无 workflow delivery evidence。
- **独立 development plan**：在 delivery branch 写；PR head 定稿前把 disposition 记入任务/PR completion 或 plan `## Review Gate Summary`；不要手写生成的 `ledger.md`。Direct Contract 无 run 时同样记入任务/PR completion。

Phase 3 的 specs/ADR 提升不属本技能 → **`mstar-doc-corpus`**；plan 级 ADR 判定在 `Done` 前完成（`mstar-artifacts/references/plan-files-and-reports.md` 的 `ADR:` 行），不经过本技能的结晶评分。

### 是否值得结晶（自检门禁）

调用本 skill 前，PM（或触发方）**必须**对候选问题逐条自检 Q1–Q8（诊断耗时 / 非显而易见性 / 可复用性 / 项目特异性 / 既有重叠 / 架构影响 / 失败尝试价值 / 跨模块）。完整问题表、决策矩阵（Yes≥4 强烈建议；Yes=3 Lightweight；Yes≤2 跳过；Q5=Yes 高重叠不新建）与示例判定 → **`references/compound-workflow.md`**「是否值得结晶」。

**快判**：Q5 高重叠 → 更新已有文档，**不新建**；其余按决策矩阵 Yes 数。

### Two tracks

| Track | What it captures |
|-------|-----------------|
| **Bug** | Incident-level fix — "X broke, here's why and how we fixed it" |
| **Knowledge** | Durable guidance — "this is how we do X, and why" |

Track 由 `problem_type` 决定（完整映射 → **`mstar-doc-corpus`** `mstar-doc-corpus/references/category-mapping.md`）。每轨的正文小节结构在 **`mstar-doc-corpus`** `mstar-doc-corpus/assets/knowledge-skeleton.md`；本 skill 只决定写哪一轨，不复述小节清单。

### Execution modes

| Mode | When | Behavior |
|------|------|----------|
| **Full** (default) | Most cases | Dispatches research subagents for context analysis, solution extraction, overlap detection |
| **Lightweight** | Simple fixes, context-tight sessions | Single-pass documentation, no subagents, faster |

Full mode dispatches research subagents through the host's task tool. PM selects mode.

### Workflow skeleton（Phase 1–7）

完整步骤细节（Gather context / Overlap detection / Write document 含 frontmatter schema + path + validate / Discoverability check / CONCEPTS.md synergy / Document placement / Refresh trigger）→ **`references/compound-workflow.md`**。每 Phase 一个关键决策：

1. **Gather** — 读对话史 + plan 素材；分类 track/category（**`mstar-doc-corpus`** `mstar-doc-corpus/references/category-mapping.md`）
2. **Overlap** — 高重叠 → 更新已有（加 `last_updated`）；中度 → 新建并标 consolidation review；低/无 → 正常新建
3. **Write** — path + frontmatter（SSOT **`mstar-doc-corpus`** `mstar-doc-corpus/references/schema.yaml`）+ body（**`mstar-doc-corpus`** `mstar-doc-corpus/assets/knowledge-skeleton.md`）+ YAML validate
4. **Discoverability** — seeded 检索技能 `.agents/skills/corpus-discovery/SKILL.md`（`mstar harness init` 写入、只读、不依赖 harness 运行时）只是额外的可读发现路径：仅当活跃宿主在该契约的证据节中被记录为已观察项目 `.agents/skills` 加载时，它才算满足本步；否则 root `AGENTS.md`/`CLAUDE.md` 未提 `{KNOWLEDGE_DIR}` 时仍按同意规则提议最小补充（改 root 指令文件始终需用户同意；拒绝则仅跳过该编辑，doc 仍写）。证据与各宿主支持强度见 `docs/specs/architecture/document-corpus.md` § The seeded read-side retrieval skill
5. **CONCEPTS.md** — 项目特定领域词满足 qualifying bar 时提议入 `CONCEPTS.md`（规则见 `references/concepts-vocabulary.md`）；全仓 bootstrap 归本 skill `## Workflow — Maintain`
6. **Placement** — 文档写为 `{KNOWLEDGE_DIR}/<category>/<slug>.md` 的 tracked 文件即完成：identity / kind / lifecycle 由路径与 frontmatter 提供，`listDocuments` / `getDocument` 直接发现，**没有登记步骤**（有无 store 都一样）。provenance / supersession 写在正文的来源引用里。**不再**要求 `{KNOWLEDGE_DIR}/README.md` 索引行（README 是散文，不是登记表）。snapshot `plans[].metadata.knowledge_refs` 属退役的文件时代，无读写路线也不被导入，不是写入面。
7. **Refresh trigger** — 新知识暗示旧 doc 过时 → 推荐本 skill 的 `## Workflow — Maintain`（经 `pm` skill 并指明 scope；不自动跑，仅 flag）

> **Engine check (optional validator):** run `mstar lint --type compound <doc-path>` (engine `validateSchemaYaml`, `assertKnowledgeDocumentCompleteness`) to validate the frontmatter against `mstar-doc-corpus` `mstar-doc-corpus/references/schema.yaml` (Capture Phase 3 Write); `mstar lint --type knowledge [dir]` additionally discovers every knowledge document under the configured `{KNOWLEDGE_DIR}` and holds each to the schema — it needs a resolved harness root, but no store and no registration step (Capture Phase 6 Placement). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
