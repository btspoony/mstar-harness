# QC Orchestration & Findings Reference

QC dispatch, consolidation, findings. L1–L4 SSOT → `mstar-review-qc/references/review-responsibility-boundaries.md`; dispatch → **`mstar-dispatch-gates`**; leaf QC → **`mstar-roles/references/qc-specialist/`**; capture → **`mstar-collaboration`「Issue capture」**.

**L3 reminder:** diff/lens review only, no test/build/lint runs in shared `Review cwd` → **`mstar-review-qc`** § L3 是什么.

## SDD path: plan QC over selected seats (L3)

**When:** `Execution mode: sdd` (single plan or `mstar-iteration` Phase 2). Seat selection (single owner: `--pr-bot`, Seat-2 risks, `--dual`, L2 opt-in, inline/hotfix) → **`mstar-review-qc`** § 分派时机 + **`mstar-dispatch-gates`**.

Bounded low-risk fixes: `mstar-core` → PM Acceptance; expanded plans keep QC (`mstar review seats`: one seat default; risk lenses/`--dual` seat 2; PR-bot 0) → **`skills/pm/references/routing-and-dev-allocation.md`** § Verification Tier.

Checklist when seats > 0:

0. Read `mstar-review-qc`.
1. Optional helper: `review-package MERGE_BASE HEAD` under `{SDD_DIR}/review/` (not required for 0 seats).
2. Dispatch selected seats in **one** message with identical alignment fields.
3. Write consolidated decision + main plan durable summary; on fixes use targeted re-review in place (naming → **`mstar-review-qc`** § 分派时机).

**NEVER** treat a single seat as covering undeclared risks: declare `--risks` (`none` when assessed).

## Inline / hotfix: single-seat QC (exception)

Route, optional review-package, seat, report path (`{SDD_DIR}/review/qc.md`) and re-review update → **`mstar-review-qc`** § 分派时机.

## QC / Findings NEVER (PM)

- **NEVER** dispatch QC without a `review-package` or explicit diff range (optional for 0 seats).
- **NEVER** dispatch fewer seats than `mstar review seats` selected, or skip a declared risk's lens seat.
- **NEVER** dispatch only QC#2 on a dual override, or treat one of two reports arriving as sufficient (`Blocked`).
- **NEVER** consolidate to `Approve` when any report's alignment fields differ from Assignment.
- **NEVER** write a non-canonical `severity` (`mstar-artifacts/references/status-and-residuals.md`).
- Cleanup modes, issue capture and targeted re-review → **`mstar-review-qc`** § Findings 留档门禁 + § 分派时机.

## Consolidated Decision Template

```markdown
## QC Consolidated Decision

**Decision**: Approve | Request Changes | Needs Discussion | Unconfirmed
**Blocking Items**: {list or None}
**Open findings**: {id + severity + tracking + owner/target, or `N/A — none open`}
**Assigned Fix Owners**: {role list}
**Next Step**: {back to dev fix | to PM Acceptance verification}
```

## Quick Decision Rules

- Any seat `Unconfirmed` (channel failure) → `Unconfirmed` (never `Approve`)
- Unresolved `Critical` → `Request Changes`
- High-impact warning disagreement (no `Critical`) → `Needs Discussion`
- Otherwise → `Approve`

## Findings (Mandatory)

Mode semantics, capture SSOT (`mstar-collaboration`「Issue capture」), severity enum, disclosures, and Red/Yellow `plan done` rules → **`mstar-review-qc`** § Findings 留档门禁 + **`mstar-artifacts/references/status-and-residuals.md`**.

- Capture confirmed findings linked to this plan before leaving `InReview` (`mstar plan issue-add` / `mstar issue add`; `residuals.json` is retired migration history), each carrying `title`, `severity`, `source`, `scope`, and evidence.
- Main plan durable gate summary indexes issue ids and decisions; `Approve with residuals` requires zero unresolved blocking items (under `zero-residual`, only blocker-defers).

## Finding Closure

- Close via `mstar plan issue-close --issue <id> --disposition <resolved|waived|duplicate|superseded> [--evidence <json> | --file <evidence.json>]`, or unscoped `mstar issue close|waive|duplicate|supersede`.
- Disposition + evidence are durable records (`residuals.json` archival retired). Never leave a confirmed finding uncaptured.
