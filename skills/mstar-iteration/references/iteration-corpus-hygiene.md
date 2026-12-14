# Iteration corpus hygiene（writing-specialist · §1.6）

> **When**: Phase 1 §1.6 — mandatory **writing-specialist**, after PM's draft, its own product edits and any included `architect` round have landed. If a specialist round reopens, writer closes the revised corpus again.
> **Boundaries**: `iteration-artifact-boundaries.md` — no new knowledge at start; prototypes remain under `prototypes/`, their confirmed revision the acceptance baseline for visual and behavioral criteria, formal iteration drafts under `guides/` or `specs/`.

## Scope

| | Path | Notes |
|--|------|-------|
| **Primary** | `{ITERATION_DIR}/<iteration-id>/**` | Only this round's affected prototypes/guides/specs, compass/plan links, draft-vs-locked status and current design baseline |
| **Existing only** | Directly related `{KNOWLEDGE_DIR}/` references | Archive / misplaced correction as needed — no new knowledge or whole-corpus scan |
| **Out of scope** | `{SPECS_DIR}/**` writes | 全局 specs 在 **Phase 3 iteration-close** 提升时写入 |
| **Out of scope** | New `{KNOWLEDGE_DIR}/` writes | → **`mstar-knowledge`** @ each plan's `Done` |

## Placement corrections

| Found in | Misplaced as | Move to |
|----------|--------------|---------|
| `{SPECS_DIR}/` | 迭代期草案等历史误入文件 | 登记到 package `README.md`（`Promotion candidate:`），Phase 3 提升流程统一处置 |
| Package `specs/` or `{KNOWLEDGE_DIR}/` | Prototype/feedback mislabeled as a spec or implementation knowledge | `<iteration-id>/prototypes/`; restore the acceptance-baseline links |
| `{KNOWLEDGE_DIR}/` | New exploration from start chain → `<iteration-id>/guides/` or archive |
| Flat `{ITERATION_DIR}/*-working-guide.md`（legacy） | → `<iteration-id>/guides/` |
| Flat `{ITERATION_DIR}/*-delivery-compass.md`（legacy） | Prefer migrate to `<iteration-id>/delivery-compass.md` when touching that iteration |

## Cross-links after edits

1. Check that compass and affected plans point to the retained prototype path and revision with genuine confirmation/autonomous disposition, and that formal criteria/constraints translate it rather than contradict it. A visual criterion — evidence type `screenshot/video` — names the confirmed revision as its acceptance baseline in its `Prototype revision` cell (the plan's `prototype_revision` / `prototype_confirmation`), which a capture record compares against; a nonvisual criterion (`test`, `trace`, `manual checklist`) keeps `N/A` in that cell and owes no capture; a prototype change after a comparison invalidates that comparison, not the criterion. Material design changes return to `phase-1-prepare.md` §1.2.5; stale approval cannot close the corpus.
2. Apply the existing metadata rules; README files are optional prose, not required registration tables (`mstar-artifacts` field authority; `mstar-conventions` § Markdown 索引退役). Prototype traceability uses existing `iteration_refs`; never `primary_spec`/`spec_refs`.
3. Check all §1.3 markers and Open Questions, not only writing-owned ones. An omitted specialist's technical gap returns to PM for re-selection, and a product gap stays PM's own edit; neither is silently deleted or reassigned to evade a round. §1.6 owns reporting and lock criteria.

## Done signals

- Package prototype retained separately from specs, with current revision/disposition as the acceptance baseline and aligned compass/plan links naming it
- Package specs hygiene complete (`<iteration-id>/specs/` draft vs locked clear); no specialist markers or blocking questions at lock
- Misplaced material corrected under the existing package/knowledge boundaries
- No new `{KNOWLEDGE_DIR}/` documents from this chain

## Close vs start

| Tree | Start (§1.6) | Close (§3.2 specs/ADR 提升) |
|------|--------------|------------------------|
| `{SPECS_DIR}/` | Git-tracked shared specs；写入发生在 close 提升 | **specs 提升**写入 |
| `{ITERATION_DIR}/<id>/` | Create/edit drafts（specs 在 `<id>/specs/`） | **specs/ADR 盘点**（knowledge 已随各 plan Done 处理） |
| `{KNOWLEDGE_DIR}/` | Hygiene / archive only | **不在 close 写入**（per-plan capture 已提交） |
