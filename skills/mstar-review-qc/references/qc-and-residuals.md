# QC Orchestration & Findings Reference

QC dispatch, consolidation, findings. L1–L4 → `mstar-review-qc/references/review-responsibility-boundaries.md`; dispatch → **`mstar-dispatch-gates`**; leaf QC → **`mstar-roles/references/qc-specialist/`**; capture → **`mstar-collaboration`「Issue capture」**.

**L3 reminder:** diff/lens review only; no test/build/lint in shared `Review cwd` → **`mstar-review-qc`** § L3 是什么.

## SDD path: plan QC over selected seats (L3)

**When:** `Execution mode: sdd` (single plan or `mstar-iteration` Phase 2). Seats (`--pr-bot`, Seat-2 risks, `--dual`, L2 opt-in, inline/hotfix) → **`mstar-review-qc`** § 分派时机 + **`mstar-dispatch-gates`**.

Bounded single-issue/single-module low-risk fixes default to `mstar-core` (Goal Contract + locked failing contract test + fast read-only independent `verifier`) → PM Acceptance, no mandatory blocking dual-seat QC. Multi-task/cross-domain/high-risk/security-sensitive plans retain full dual-seat QC: `qc-specialist` + `qc-specialist-2` via `mstar review seats --dual "<owner>: <reason>"`; other/PR-bot flows follow seat rules → **`skills/pm/references/routing-and-dev-allocation.md`** § Verification Tier.

Checklist when seats > 0:

0. Read `mstar-review-qc`.
1. Optional helper: `review-package MERGE_BASE HEAD` under `{SDD_DIR}/review/` (not required for 0 seats).
2. Dispatch selected seats in **one** message with identical alignment fields.
3. Write consolidated decision + main plan durable summary; on fixes use targeted re-review in place (naming → **`mstar-review-qc`** § 分派时机).

**NEVER** treat one seat as covering undeclared risks: declare `--risks` (`none` when assessed).

## Inline / hotfix: single-seat QC (exception)

Route, review-package, seat, report (`{SDD_DIR}/review/qc.md`) and re-review → **`mstar-review-qc`** § 分派时机.

## QC / Findings NEVER (PM)

- **NEVER** dispatch QC without a `review-package` or diff range (optional for 0 seats).
- **NEVER** dispatch fewer seats than selected, or skip a declared risk lens.
- **NEVER** dispatch only QC#2 on a dual override, or accept one of two reports (`Blocked`).
- **NEVER** consolidate to `Approve` when report alignment differs from Assignment.
- **NEVER** write a non-canonical `severity` (`mstar-artifacts/references/status-and-residuals.md`).
- Cleanup, issue capture and targeted re-review → **`mstar-review-qc`** § Findings 留档门禁 + § 分派时机.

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
- High-impact warning disagreement → `Needs Discussion`
- Otherwise → `Approve`

## Findings (Mandatory)

Mode, capture (`mstar-collaboration`「Issue capture」), severity, disclosures, Red/Yellow `plan done` → **`mstar-review-qc`** § Findings 留档门禁 + **`mstar-artifacts/references/status-and-residuals.md`**.

- Capture confirmed findings before leaving `InReview` (`mstar plan issue-add` / `mstar issue add`; `residuals.json` retired), each with `title`, `severity`, `source`, `scope`, and evidence.
- Plan gate summary indexes issue ids/decisions; `Approve with residuals` requires zero unresolved blockers (under `zero-residual`, only blocker-defers).

## Finding Closure

- Close via `mstar plan issue-close --issue <id> --disposition <resolved|waived|duplicate|superseded> [--evidence <json> | --file <evidence.json>]`, or unscoped `mstar issue close|waive|duplicate|supersede`.
- Disposition + evidence are durable (`residuals.json` retired). Never leave a finding uncaptured.
