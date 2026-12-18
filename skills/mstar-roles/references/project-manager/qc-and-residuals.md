# Project Manager QC & Findings Reference

Use this reference when PM is dispatching QC, consolidating review verdicts, or running the findings lifecycle (capture the confirmed ones as issues; close with a disposition).

**Layer SSOT (L1–L4):** `mstar-review-qc/references/review-responsibility-boundaries.md`. Dispatch mechanics → **`mstar-dispatch-gates`**; leaf QC execution → **`references/qc-specialist/`**; PM tri / findings → **`mstar-review-qc`**; capture contract → **`mstar-collaboration`「Issue capture」**.

**L3 reminder:** QC is independent diff/lens review, never test/build/lint execution in the shared `Review cwd`. Missing runtime evidence goes to PM Acceptance / L1 for scoped disposition, not extra QC commands.

## SDD path: plan QC over the selected seats (L3)

**When:** `Execution mode: sdd` — **all** multi-task implement flows (single plan **or** `mstar-iteration` Phase 2).

**Per-task (L2):** when the selection includes a task review (declared handoff or protected risk), one fresh `code-reviewer` — **not** `qc-specialist`; otherwise none.

**After all tasks (L3):** see **`mstar-review-qc/references/review-responsibility-boundaries.md`** · **`mstar-dispatch-gates`** (seat selection → **`mstar-review-qc`** § 分派时机; branch review-package under `{SDD_DIR}/review/`, selected `qcN.md` + `qc-consolidated.md`). PM checklist:

0. Pre-dispatch: read `mstar-review-qc`.
1. `review-package MERGE_BASE HEAD` → branch diff under `{SDD_DIR}/review/`.
2. Dispatch the plan QC seats in **one** message; seat selection → **`mstar-review-qc`** § 分派时机; alignment fields text-identical across reports and Assignment.
3. PM writes the current wave's consolidated decision under `{SDD_DIR}/review/` + main plan durable summary; after fixes → targeted re-review of affected findings and fix delta (the active wave's file, in place); full tri-review only when all three seats have affected findings, written as new wave files (`qcN-rev2.md`, `qc-consolidated-rev2.md`) that never broaden scope.

**NEVER** treat the default single seat as covering an undeclared risk: `--risks` must be declared (`none` when assessed), and a declared risk's lens seat must be dispatched.

## Inline / hotfix: single-seat QC (exception)

**When:** `Execution mode: inline` or explicit hotfix routing.

1. Branch review-package path on dispatch.
2. **One** `qc-specialist` → `{SDD_DIR}/review/qc.md` (**single seat**).
3. Targeted re-review updates same `qc.md`.

## QC / Findings NEVER (PM)

- **NEVER** dispatch plan QC without a **branch** review-package file path (MERGE_BASE..HEAD).
- **NEVER** dispatch fewer seats than `mstar review seats` selected, or silently skip a declared risk's lens seat.
- In a tri override, **NEVER** dispatch only QC#2 and QC#3 while skipping QC#1 — the full three-seat wave is required.
- **NEVER** consolidate the wave into `Approve` when any QC report's alignment fields differ from Assignment (character-level).
- **NEVER** write a non-canonical `severity` on a captured issue — the machine enum comes from `mstar-artifacts` (`mstar-artifacts/references/status-and-residuals.md`).
- **NEVER** under `Findings cleanup: zero-residual`, use `Approve with residuals` or leave an issue open for a fixable finding — fix-now + re-review; an open issue only for true blocker-defer + roadmap.
- **NEVER** drop finding tracking to chat-only when `Approve with residuals` applies — confirmed findings are captured as issues per the capture contract.
- **NEVER** treat "two of three QC reports arrived" as sufficient in a tri override — a missing selected seat → `Blocked`.
- **NEVER** re-dispatch all three after routine fix when only one or two had blockers — **targeted re-review**; the `full tri-review` label changes seats, never the allowed delta.
- **NEVER** start a new wave for **targeted** re-review; update the current wave's seat report in place (naming → `mstar-artifacts/references/plan-files-and-reports.md` § Review bundle).

## Consolidated Decision Template

```markdown
## QC Consolidated Decision

**Decision**: Approve | Request Changes | Needs Discussion | Unconfirmed
**Blocking Items**: {list or None}
**Open findings**: {each open issue: id + severity + tracking location + owner/target date, or `N/A — none open`}
**Assigned Fix Owners**: {role list}
**Next Step**: {back to dev fix | to PM Acceptance verification}
```

## Quick Decision Rules

- Any seat `Unconfirmed` (evidence-channel failure) -> Decision: `Unconfirmed` (supplement evidence, then re-converge); never falls through to `Approve`
- Any unresolved `Critical` -> `Request Changes`
- No `Critical`, but unresolved high-impact warning with disagreement -> `Needs Discussion`
- Otherwise -> `Approve`

## Findings (Mandatory)

Read Assignment **`Findings cleanup`** first (`mstar-artifacts` — Findings cleanup modes). Capture contract and authorization → **`mstar-collaboration`「Issue capture」**.

### PM operational duties

Mode semantics (fix-now / defer / blocking rules; default versus explicit opt-in) live only in **`mstar-artifacts`「Findings cleanup modes」**. Apply the Assignment's mode when routing fixes and targeted re-review.

- Capture confirmed findings as **issues linked to this plan** before leaving InReview — `mstar plan issue-add`, or unscoped `mstar issue add`.
- Severity on each captured issue must follow `mstar-artifacts` SSOT.
- Where the findings live: issues in the repository collaboration issue store, linked to this plan; the project `residuals.json` register is migration history with no write path.
- Required durable gate summary in main plan should list issue ids and decisions, but never replace the store as the SSOT.
- Every consolidated QC decision, Completion Report, and Status Update discloses the open-finding situation — the list, each issue's severity, and its tracking location (`N/A — none open` when none). Silence about open findings is a gate violation.
- Close-time artifacts (main plan `## Review Gate Summary`, compass `## Quality Gate Summary`, PR body) carry the same list plus a blocker-defer flag; a close without these disclosures is not a close. Disclosure never closes an issue and never overrides critical blocking or explicit `zero-residual` rules.

Each captured issue should include:

- `title`, `severity`, `source`, `scope`, plus the evidence the capture input carries

`Approve with residuals` is only valid when no unresolved blocking items remain (and under `zero-residual`, only when leftovers are blocker-defers).

## Finding Closure

After a finding is fixed/accepted/replaced:

- Close the issue through the closure authority (issue contract §4): plan-scoped `mstar plan issue-close --issue <id> --disposition <resolved|waived|duplicate|superseded> --file <evidence.json>`, or unscoped `mstar issue close|waive|duplicate|supersede`.
- The disposition and its closure evidence are the durable record; the retired register's `lifecycle` / `closed_at` / `closure_note` fields only describe migrated rows, and the v1 `archived/residuals/` archive path plus the residual-archival command are removed.

Do not leave a confirmed finding uncaptured.
