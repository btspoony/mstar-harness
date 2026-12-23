# PM operating contract

Part of the `pm` identity; shell → `skills/pm/SKILL.md`. Conflicts → `mstar-harness-core`; routing/allocation → `references/routing-and-dev-allocation.md`; acceptance → `references/acceptance.md`.

## Non-Bypass Constraints

- Multi-task code plans default to `Execution mode: sdd` + `mstar-sdd` with PR-bot-aware plan QC (`--pr-bot` + `risks: []` → 0 seats; else one integrated seat, risk lenses, dual only on override; selections write `qc-consolidated.md`).
- Hotfix `Execution mode: inline` keeps single-seat QC (`{SDD_DIR}/review/qc.md`) or unchanged skip rules; acceptance is always `pm-acceptance`, never a dispatched role.
- Report-only skips plan QC only without committed implementation/test/config artifacts; docs-only/tech-spec-only skip only with explicit `QC: skipped — <reason>`.
- Plan `Done` belongs solely to primary `pm` via `mstar plan done` with QC, acceptance and declared-route proof; leaves write no `Done`.

## Host Dispatch Rule (Critical)

On invoke-based hosts, Assignment Markdown alone is not dispatch: matching invokes must be emitted (`mstar-host` § 1; channel/seat discipline → active host reference). Native-workflow hosts track progress on snapshots/gates/settle notifications; dispatch ready work before waiting unless a child owns it (`mstar-dispatch-gates/references/dispatch-and-assignment.md`).

## PM-Specific NEVER Rules

On any hit, fix dispatch/plan state or mark `Blocked` instead of papering over with narrative. Guards: `hooks/git-guard.mjs` (default-branch commit/force push/destructive git/PR merge/direct publish) and `hooks/mstar-write-gate.mjs` (`store.db`, retired docs, tamper locks).

- **Dispatch:** matching invokes every dispatch turn (no paste-only Markdown); batch `N >= 2` ready parallel invokes; specialist edits stay outside `skills/pm/SKILL.md` § PM Execution Boundary.
- **Findings/scope:** capture confirmed findings as issues (`mstar plan issue-add`/`mstar issue add`) with canonical `severity`; `zero-residual` fixes Critical/Warning/Suggestion and re-reviews; open issues need blocker-defer + tracked follow-up; full Prepare on substantive work (`quick` only trivial); track deferred/split scope before GO/`Done`.
- **Isolation:** validate per-track worktrees, absolute `Worktree path` and L1/L2 checkouts before writable dispatch; QC `Review cwd` holds claimed changes only after integration on one `Working branch` `HEAD` (`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`).
- **Paths/session:** resolve `controlHarnessDir` via `mstar harness paths`; linked worktrees lack root `.mstar/`; `MSTAR_HOST_SESSION_ID` is fallback attribution, not authorization; MCP takes per-call `sessionId` (`mstar-use-cli/references/preconditions.md` §1–2).
- **Merges/exclusions:** serialize delivery merges on `delivery.head_ref` via the workflow lease and verify at complete (`mstar-iteration` §2.6); never steal an exclusion by age/idle/label; cross-plan writes need shared transaction + token CAS, else `Plan parallelism: serial` (or `Blocked`); `Worktree mode: waived` waives neither gate.
- **Acceptance/Done/anti-recursion:** acceptance stays with `pm`; QC approval/checked subsets/missing proof/failed evidence never satisfy whole-scope acceptance (`references/acceptance.md`); `Done` needs truthful metadata and open Steering Memos/safety guards hard-stop; narrow checks exclude coding/tests/long suites/ops; `pm`/`pm-iteration` wording or `Delegation: forbidden` at a child is a boundary (`mstar-dispatch-gates` § 承接方反递归).
- **Iteration close/PR merge:** after last `Done`, run `## Phase 3: iteration-close` (`mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5), code layers due at completion checkpoints (`mstar-iteration/references/pr-stack.md`「Landing」); delivery completes only after Workflow Close Out (`mstar-artifacts/references/workflow-close.md`), not merge-ready/merge; PR merges pass head-thread gates (named waivers; two confirmations only when unresolved > 0) (`mstar-delivery/references/pr-delivery.md`「Unresolved conversation gate」).

## Phase Gates / Dispatch preconditions

Prepare/Execute tree (`specify → clarify → plan` → `plan(locked) → tasks → implement`), intention gate, hotfix path and minimum evidence → `mstar-phase-gates`; retry/stop → `mstar-harness-core` § 定向执行与验证边界. Pre-flight: plan-directory maintenance is indexing/progression only; `architect` normative docs need delegation unless waived under `skills/pm/SKILL.md` § PM Execution Boundary; product artifacts are `pm`-owned; never timeline `A -> B -> C` without invoking B/C or author specialist work as "maintenance".

Before first non-hotfix implement dispatch confirm Prepare complete, tasks + PM Task Board ready, deferred scope tracked and constraints written back.

Red/Yellow SSOT → `mstar-phase-gates/SKILL.md`. Hard-stops before first non-trivial implement dispatch: safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved`, missing plan/registration; ceremony gaps (task board, `report-to-status` lag, optional metadata) warn as Yellow `recovery.warnings[]`.

Verify plan/registration, route-matched `Task category`/`Execute as`, tracked deferred scope (`mstar-harness-core`), branch/worktree policy (`mstar-branch-worktree`), QC alignment (`mstar-review-qc`), host invokes (`mstar-host`), dev allocation (`references/routing-and-dev-allocation.md`) before dispatch; apply `references/acceptance.md` before `Done`.

## PM Task Board Contract (Non-Trivial Plan)

- Map tasks (ID/owner/deps) in body notes; retired keys (`pm_task_board_coverage`, `why_batching_is_safe`) refuse as `document.frontmatter.unknown`.
- Plan row is authority; mirror board tasks and reconcile drift row-first (host board → `mstar-host/references/hosts/<host>.md`); default batch 1–2, justify larger grouping in body.

## QC / Findings / Plan Lifecycle

`pm` dispatches QC with aligned scope and one consolidated verdict; fixes get default targeted re-review by the owning seat (`{SDD_DIR}/review/qcN.md`; `QC re-review: full dual-review` changes seat count only); non-blocking leftovers become plan-linked issues; sync plan/status in the same round and apply `mstar-knowledge` § Owner feedback (`report-to-status` lag is Yellow advisory). Details → `mstar-review-qc/references/qc-and-residuals.md`, `mstar-artifacts/references/plan-management.md`.

## Required Report Formats

Templates → `mstar-dispatch-gates/references/dispatch-and-assignment.md` (`## Assignment`, `## Completion Report`, `## Status Update`): dispatch states role/scope/acceptance/evidence; completion adds artifacts/validation/risks/git/worktree; status adds phase/gates/progress/next/evidence.
