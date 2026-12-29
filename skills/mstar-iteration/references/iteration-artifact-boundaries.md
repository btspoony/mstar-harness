# Iteration artifact boundaries

三棵树分工以 `mstar-doc-corpus` 为准；本文件只规定 iteration package 布局与写者。Run 执行协调归 `{RUNS_DIR}/<run-id>/ledger.json`，不是 iteration 文档。

## Package layout

```text
{ITERATION_DIR}/<iteration-id>/
  direction-lock.md       # autonomous rationale (optional)
  prototypes/             # design preview/revision/feedback/disposition
  delivery-compass.md      # scope/plans/acceptance/branch policy/close summaries
  README.md               # optional prose; never a register
  guides/                 # exploration and process notes
  specs/                  # iteration-scoped drafts
```

- Prototype 保留在 `prototypes/`，确认 revision 是 visual/behavioral 验收基线；不是 production code 或 runnable acceptance evidence。
- 迭代草案只写 `<id>/specs/` 或 `guides/`；不得直接复制进 `{SPECS_DIR}/`。
- `{SPECS_DIR}/` 与 `{ADR_DIR}/` 仅在 Phase 3 提升已审、跨迭代成立的锁定内容，并结构化重写。
- `{KNOWLEDGE_DIR}/` 由 `mstar-knowledge` 在每个 plan `Done` 后 capture；Phase 1 编辑角色与 iteration-close 不新增 knowledge。
- Compass 唯一路径是 `<id>/delivery-compass.md`；不建立 flat 文件、根目录登记表或兼容副本。
- 文档 identity/kind 由路径与 frontmatter 决定；README 只写散文指针与 `Promoted to:`。

## Plan metadata

| Content | Key | Path |
|---------|-----|------|
| Locked repository spec | `primary_spec` / `spec_refs` | `{SPECS_DIR}/` |
| Iteration context | `iteration_compass` / `iteration_refs` | `<id>/delivery-compass.md` + sibling docs |
| Prototype baseline | existing `iteration_refs` + links | `<id>/prototypes/`; confirmed revision, nonvisual `N/A` |

## Selected-role scope (§1.6)

- `architect`：编辑当前 package/技术契约，复用 prototype 的可行性结论；不得新增 knowledge，清除自己的架构/契约 markers。
- `writing-specialist`（可选、最后）：编辑当前文档、直接相关 knowledge 引用与 package hygiene；不得代替未决 specialist 设计，清除自己的 markers 并检查全部 markers/questions。
- Omitted roles 没有 fake receipt，也不留下 specialist markers 或阻塞问题。Phase 1 错置知识由 writing-specialist 迁回 package。
