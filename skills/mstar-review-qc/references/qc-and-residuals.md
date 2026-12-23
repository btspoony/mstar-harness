# Project Manager QC & Findings Reference

Use when dispatching QC, consolidating verdicts, or managing findings. SSOT (L1–L4): `mstar-review-qc/references/review-responsibility-boundaries.md`. Dispatch → **`mstar-dispatch-gates`**; leaf QC → **`mstar-roles/references/qc-specialist/`**; triage → **`mstar-review-qc`**; capture → **`mstar-collaboration`「Issue capture」**.

**L3 reminder:** independent diff/lens review only, never test/build/lint execution in shared `Review cwd`; missing runtime proof goes to PM Acceptance / L1 (scope → **`mstar-review-qc`** § L3 是什么).

## SDD path: plan QC over selected seats (L3)

**When:** `Execution mode: sdd` (single plan or `mstar-iteration` Phase 2). Seat selection, `--pr-bot` zero-seat rule, Seat-2 risk scaling, dual override, L2 opt-in and the inline/hotfix exception → **`mstar-review-qc`** § 分派时机 + **`mstar-dispatch-gates`**; do not restate or widen them here.

Checklist when seats > 0:

0. Read `mstar-review-qc`.
1. Optional helper: `review-package MERGE_BASE HEAD` under `{SDD_DIR}/review/` (not required for 0 seats).
2. Dispatch selected seats in **one** message with identical alignment fields.
3. Write consolidated decision + main plan durable summary; on fixes use targeted re-review in place (naming → **`mstar-review-qc`** § 分派时机).

**NEVER** treat a single seat as covering undeclared risks: declare `--risks` (`none` when assessed).

## Inline / hotfix: single-seat QC (exception)

Route, optional review-package helper, seat, report path (`{SDD_DIR}/review/qc.md`) and re-review update → **`mstar-review-qc`** § 分派时机.

## QC / Findings NEVER (PM)

- **NEVER** dispatch local plan QC without a branch `review-package` or explicit diff range (optional helper; unneeded when `--pr-bot` selects 0 seats).
- **NEVER** dispatch fewer seats than `mstar review seats` selected, or skip a declared risk's lens seat.
- **NEVER** dispatch only QC#2 on a dual override, or treat one of two reports arriving as sufficient (`Blocked`).
- **NEVER** consolidate to `Approve` when any report's alignment fields differ from Assignment.
- **NEVER** write a non-canonical `severity` (`mstar-artifacts/references/status-and-residuals.md`).
- Findings cleanup (`zero-residual` / `allow-residual` / `Approve with residuals`), capture as linked issues, and targeted re-review ownership → **`mstar-review-qc`** § Findings 留档门禁 + § 分派时机.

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

Mode semantics (`allow-residual` default vs `zero-residual` opt-in), capture SSOT (`mstar-collaboration`「Issue capture」), cleanup, disclosure surfaces, and Red/Yellow `plan done` consequences → **`mstar-review-qc`** § Findings 留档门禁 + **`mstar-artifacts`「Findings cleanup modes」**.

- Capture confirmed findings linked to this plan before leaving `InReview` (`mstar plan issue-add` / `mstar issue add`) with canonical `severity`; store issues are SSOT (`residuals.json` is retired migration history).
- Main plan durable gate summary lists issue ids and decisions as an index; disclose open findings (id, severity, tracking, or `N/A — none open`) in consolidated decisions, Completion Reports, Status Updates, `## Review Gate Summary`, `## Quality Gate Summary`, and PR bodies (incl. blocker-defer flag).
- Each issue carries `title`, `severity`, `source`, `scope`, and evidence. `Approve with residuals` requires zero unresolved blocking items (under `zero-residual`, only blocker-defers).

## Finding Closure

- Close via `mstar plan issue-close --issue <id> --disposition <resolved|waived|duplicate|superseded> [--evidence <json> | --file <evidence.json>]`, or unscoped `mstar issue close|waive|duplicate|supersede`.
- Disposition + evidence are durable records (`residuals.json` archival path/command are retired). Never leave a confirmed finding uncaptured.
