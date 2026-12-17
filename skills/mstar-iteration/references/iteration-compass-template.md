# Iteration Compass Template

Copy this template when creating `{ITERATION_DIR}/<iteration-id>/delivery-compass.md`.

```markdown
---
iteration_id: <id>
start_date: YYYY-MM-DD
status: active
iteration_base_branch: <branch-or-ref>
target_branch: <branch>
pr_merge_policy: <reviewed-auto | reviewed-bot | owner-gated>
plans: []
---

# <iteration-id> Delivery Compass

## Scope

本迭代锁定的 spec 点：

- <spec point 1>
- <spec point 2>

## Decisions

> Settled direction-lock items — the record a dispatched role reads instead of re-deriving context from a conversation it never saw.

| # | Decision | Rationale | Source |
|---|----------|-----------|--------|
| D1 | <settled decision> | <why it was settled this way> | user instruction / grill-me / autonomous ranking |

Record architect **include/omit rationale** here: technical complexity, remaining gaps, and prototype contributions reused; PM owns the product editing directly. Selection/lock obligations → `phase-1-prepare.md` §1.6; writing-specialist is always the final editing round.

## Open Questions

> Unresolved items owned by PM or a **selected** Phase 1 editing role; do not create questions for an omitted specialist. Row disposition before §1.6 lock → `phase-1-prepare.md` §1.3. Write `None` instead of a table when none remain.

| # | Question | Owner | Blocking? |
|---|----------|-------|-----------|
| Q1 | <open question> | architect / writing-specialist / PM | Yes / No |

## Prototype baseline

> Filled only after the §1.2.5 checkpoint. The confirmed revision is the acceptance baseline every visual criterion (evidence type `screenshot/video`) names in its `Prototype revision` cell and every capture record compares against — a nonvisual criterion (`test`, `trace`, `manual checklist`) keeps `N/A` there and owes no capture — and design context rather than a frozen spec or runnable acceptance evidence.

- Retained prototype: <package-relative `prototypes/` path and revision>
- Disposition: <explicit user confirmation of this revision, or autonomous disposition with rationale; link the retained evidence>
- Acceptance baseline: <the confirmed revision plans declare as `prototype_revision`, which each visual criterion (evidence type `screenshot/video`) names in its `Prototype revision` cell; a nonvisual criterion keeps `N/A` there>
- Feedback/decisions and contributor inputs: <retained record or summary>
- Formal compass/plans/specs reflect this baseline; material design changes reopen §1.2.5 before authoring/lock continues.

## Plans

| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| <plan-id-1> | <plan name> | Todo | |
| <plan-id-2> | <plan name> | Todo | |

Status values: `Todo` | `InProgress` | `InReview` | `Done` | `Blocked`

## Milestones

This table tracks **iteration delivery nodes**, not store `milestones` records. Repository milestone reads/writes follow **`mstar-collaboration`**; neither mechanism substitutes for the other.

| Milestone | Target date | Status |
|-----------|-------------|--------|
| Spec freeze | YYYY-MM-DD | pending |
| Dev complete | YYYY-MM-DD | pending |
| QC complete | YYYY-MM-DD | pending |
| Iteration close | YYYY-MM-DD | pending |

## Acceptance Criteria

- <迭代级验收项 1>
- <迭代级验收项 2>

## Non-Goals

- <明确排除项 1> — <排除理由>
- <明确排除项 2> — <排除理由>

## Roadmap Position

- **Current iteration（<iteration-id>）**：<what this iteration delivers>
- **Next iteration**：<what comes next>，触发条件：<condition>，owner：<who>
- **最终目标**：<the long-term Done definition this iteration contributes to>

## Delivery Branch Policy

> Mirror of frontmatter; keep in sync with the ACTIVE workflow branch anchors (store execution authority).

| Field | Value |
|-------|-------|
| `iteration_base_branch` | <branch-or-ref the delivery line starts from> |
| `target_branch` | <PR target after iteration-close> |

## PR stack

| # | Accountable plan | Repo / PR | Branch refs | Witnessed base → head | Build | Readiness | Size | Merge evidence |
|---|---|---|---|---|---|---|---|---|
| s1 | <plan-id> | <owner>/<repo> #<n> | <layer ref> ← <predecessor ref> | <base sha> → <head sha> | pass (<build command>) | reviewing / ready / landed | <band + split assessment, or the written exception> | <merge commit sha, or pending> |

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| <risk> | Low/Med/High | Low/Med/High | <mitigation> |

## Iteration package

> Sibling paths under `{ITERATION_DIR}/<iteration-id>/`, not `{SPECS_DIR}/` or `{KNOWLEDGE_DIR}/`. Prototypes remain iteration design history; eligible formal specs/ADR are considered at iteration-close under the existing promotion rules, while knowledge is captured per plan.

| Path | Purpose |
|------|---------|
| `prototypes/` | Retained design preview/revisions, feedback and confirmation or autonomous disposition, the confirmed revision being the acceptance baseline; mandatory checkpoint input |
| `guides/` | Exploration, process notes |
| `specs/` | Iteration-scoped spec drafts |
| `README.md` | Optional package prose/links; document identity belongs to the file path and frontmatter |

## Quality Gate Summary

> Filled at iteration-close. Human summary only; per-plan gate details stay in each main plan. Open findings SSOT is the plan-linked open issues in the repository collaboration issue store.

| plan_id | QC decision | PM Acceptance gate | Residuals | Durable summary |
|---------|-------------|---------|-----------|-----------------|
| <plan-id-1> | Approve / Approve with residuals / Request Changes / N/A | pm-acceptance | none / R1,R2 / accepted | `{PLAN_DIR}/<plan>.md#pm-acceptance-summary` |

Notes:

- Raw review bundle: `{SDD_DIR}/review/` (ephemeral; do not rely on it after Done).
- Open findings: store issue IDs + issue severity + tracking location; gate via `mstar status findings-cleanup <plan-id>`. Project `residuals.json` is migration history, never a live register.

## Corpus Promotion Summary

> Filled at iteration-close. Knowledge capture runs per plan; this summary covers specs/ADR promotion and points to each plan's compound disposition.

- Promoted specs：<N>（路径：<...>）
- Promoted ADRs：<N> / N/A
- Plan compound dispositions：<plan-id: created/updated/skipped (reason)>
- Skipped / retained package material：<reason>

## Iteration Retrospective (minimal)

> Filled at iteration-close.

- 做得好的：
- 可改进的：
- 下迭代建议：
```

## Fields guide

| Field | Required | When to fill |
|-------|----------|-------------|
| `iteration_id` | Yes | Phase 1 |
| `start_date` | Yes | Phase 1 |
| `end_date` | No | Phase 3 §3.4 only |
| `status` | Yes | Phase 1 → `active` / `locked`（§1.6 PM lock）；Phase 3 §3.4 → **`completed`**（YAML frontmatter，非 prose completion status） |
| `iteration_base_branch` | Yes | Phase 1; registered `branch.base` — the delivery line starts from this ref |
| `target_branch` | Yes | Phase 1; final PR target after Phase 3 |
| `pr_merge_policy` | Yes | Phase 1 at direction lock: exactly `reviewed-auto`, `reviewed-bot` or `owner-gated`, confirmed with the user (`interactive`) or recommended with recorded rationale (`autonomous`), never defaulted. PR delivery dispatches its review path on it (`reviewed-auto` = local `mstar-pr-loop`; `reviewed-bot` = monitor the attached bot's own review, never start a local loop); Workflow Close Out requires the merge authorization it names (`mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」). |
| `plans` (frontmatter) | Recommended | Phase 1 (initial), Phase 2 (add new) |
| `## Plans` table | Yes | Phase 2 (sync status), Phase 3 (final) |
| `## PR stack` | Yes (iteration delivery) | Layer publication: one row per layer from the first review-ready layer on; the primary coordinator alone writes it → `mstar-iteration/references/pr-stack.md` |
| `## Milestones` | Recommended | Phase 1, Phase 2 (update) |
| `## Acceptance Criteria` | Yes | Phase 1 |
| `## Non-Goals` | Yes | Phase 1; each entry carries its rationale |
| `## Decisions` | Yes | Phase 1 draft (appended in Phase 2); settled items with rationale and source |
| `## Open Questions` | Yes (`None` allowed) | Phase 1 draft; owners must be PM or selected editing roles; row disposition before lock → `phase-1-prepare.md` §1.3 |
| `## Roadmap Position` | **Yes** | Phase 1（必填节，非散落于 general context prose）；Phase 3 §3.3（记录投影候选）；`delivered` 投影在整链证明之后由 Workflow Close Out 的 Projection reconciliation 写入 |
| `## Risk Register` | Optional | Phase 1, Phase 2 (update) |
| `## Prototype baseline` | Yes | Phase 1 §1.3, from §1.2.5; retained path/revision and truthful confirmation/autonomous disposition, the confirmed revision being the acceptance baseline visual and behavioral criteria declare |
| Iteration package (`prototypes/`, optional `guides/` / `specs/`) | Yes (prototype) | Prototype before formal authoring; README is optional prose, not a required index |
| `## Quality Gate Summary` | Yes | Phase 3 §3.4 |
| `## Corpus Promotion Summary` | Yes | Phase 3 §3.4 |
| `## Iteration Retrospective` | Recommended | Phase 3 §3.4 |

## Legacy compass drift

无 YAML frontmatter、无 `## Roadmap Position`、或只有 prose completion status 的 compass 属 legacy：**新迭代**按本模板写入 **`{ITERATION_DIR}/<iteration-id>/delivery-compass.md`**，不延续 prose-only 或根目录 flat 惯例；**收口时** `mstar-iteration` §3.0.5 在 Phase 3 入口规范化，再执行 §3.3–§3.4。Legacy flat `{ITERATION_DIR}/<iteration-id>-delivery-compass.md` 读时兼容；本轮改写该迭代时迁入 `<iteration-id>/delivery-compass.md`。
