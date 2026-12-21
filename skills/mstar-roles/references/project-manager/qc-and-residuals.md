# Project Manager QC & Findings Reference

Use when dispatching QC, consolidating verdicts, or managing findings. SSOT (L1–L4): `mstar-review-qc/references/review-responsibility-boundaries.md`. Dispatch → **`mstar-dispatch-gates`**; leaf QC → **`references/qc-specialist/`**; triage → **`mstar-review-qc`**; capture → **`mstar-collaboration`「Issue capture」**.

**L3 reminder:** QC is independent diff/lens review, never test/build/lint execution in shared `Review cwd`. Missing runtime proof goes to PM Acceptance / L1.

## SDD path: plan QC over selected seats (L3)

**When:** `Execution mode: sdd` (single plan or `mstar-iteration` Phase 2). **L2:** fresh `code-reviewer` only when declared; never `qc-specialist`.

**After all tasks (L3):** run `mstar review seats <assignment> --mode sdd --risks <list|none> [--pr-bot] [--dual "<owner>: <reason>"]`. With `--pr-bot` + `--risks none`, 0 local seats (`seats: []`) — no local dispatch or consolidated report owed. Without bot: 1 seat (`qc-specialist` → `qc1.md`), scaling to 2 on Seat-2 risks or `--dual`. Refs → **`mstar-review-qc`** § 分派时机 · **`mstar-dispatch-gates`**. Checklist when seats > 0:

0. Read `mstar-review-qc`.
1. Optional helper: `review-package MERGE_BASE HEAD` under `{SDD_DIR}/review/` (not required for 0 seats).
2. Dispatch selected seats in **one** message with identical alignment fields.
3. Write consolidated decision + main plan durable summary. On fixes → targeted re-review in place; full dual-review (`qcN-rev2.md`, `qc-consolidated-rev2.md`) only when both seats had findings.

**NEVER** treat single seat as covering undeclared risks: declare `--risks` (`none` when assessed).

## Inline / hotfix: single-seat QC (exception)

**When:** `Execution mode: inline` or hotfix. Optional `review-package`, one `qc-specialist` → `{SDD_DIR}/review/qc.md`; re-review updates `qc.md`.

## QC / Findings NEVER (PM)

- **NEVER** dispatch local plan QC without a branch `review-package` or explicit diff range (optional helper; unneeded when `--pr-bot` selects 0 seats).
- **NEVER** dispatch fewer seats than `mstar review seats` selected, or skip a declared risk's lens seat.
- **NEVER** dispatch only QC#2 on a dual override, or treat one of two reports arriving as sufficient (`Blocked`).
- **NEVER** consolidate to `Approve` when any report's alignment fields differ from Assignment.
- **NEVER** write a non-canonical `severity` (`mstar-artifacts/references/status-and-residuals.md`).
- **NEVER** under `zero-residual`, use `Approve with residuals` or leave fixable findings open.
- **NEVER** leave confirmed `allow-residual` findings chat-only — capture as linked issues.
- **NEVER** re-dispatch both seats when only one had blockers; targeted re-review updates the active wave in place.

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

Mode semantics (`allow-residual` default vs `zero-residual` opt-in) → **`mstar-artifacts`「Findings cleanup modes」**. Capture → **`mstar-collaboration`「Issue capture」**.

- Capture confirmed findings linked to this plan before leaving `InReview` (`mstar plan issue-add` / `mstar issue add`), using canonical `severity`. Store issues are SSOT (`residuals.json` is retired migration history).
- Main plan durable gate summary lists issue ids and decisions as an index, never replacing the store.
- Disclose open findings (id, severity, tracking, or `N/A — none open`) in consolidated decisions, Completion Reports, Status Updates, and close surfaces (`## Review Gate Summary`, `## Quality Gate Summary`, PR body + blocker-defer flag).
- Missing local disclosures or imperfect local QC/acceptance reports soft-land at `plan done` as Yellow `recovery.warnings[]` (`completion.qc-advisory`, `completion.acceptance-advisory`; backstopped by PR CI + `mstar-inspector` + Steering Memo → `mstar-phase-gates`); Red hard stops stay for unresolved `Critical`, explicit `zero-residual` (`coordination.findings-open`), and undisposed Steering Memos (`coordination.steering-unresolved`).
- Each issue carries `title`, `severity`, `source`, `scope`, and evidence. `Approve with residuals` requires zero unresolved blocking items (under `zero-residual`, only blocker-defers).

## Finding Closure

- Close via `mstar plan issue-close --issue <id> --disposition <resolved|waived|duplicate|superseded> [--evidence <json> | --file <evidence.json>]`, or unscoped `mstar issue close|waive|duplicate|supersede`.
- Disposition + evidence are durable records (`residuals.json` archival path/command are retired). Never leave a confirmed finding uncaptured.
