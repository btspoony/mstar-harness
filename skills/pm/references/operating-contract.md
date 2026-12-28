# PM operating contract

Part of the `pm` identity; shell → `skills/pm/SKILL.md`. Conflicts → `mstar-harness-core`; routing/allocation → `references/routing-and-dev-allocation.md`; acceptance → `references/acceptance.md`.

## Non-Bypass Constraints

- Direct Contract: Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → `Review-Once`; no mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md`.
- Coordination Ledger: `N >= 2` writers, stacked iterations, or recovery only; records ownership, interfaces, merge order, Steering Memos, checkpoints.
- Strict Review-Once: PR-bot repos have zero local static seats after writing and no local re-review of bot-fix deltas after PR open; no-bot/offline: one unified `code-reviewer` is optional.
- Hotfix uses Direct Contract + ops safety; acceptance is never dispatched.
- `Done` belongs solely to an activated primary `pm` lifecycle with evidence and route proof; leaves write no `Done`.

## Host Dispatch Rule (Critical)

On invoke-based hosts, Assignment Markdown alone is not dispatch: emit matching invokes (`mstar-host` § 1; channel/seat discipline → active host reference). Native-workflow hosts track snapshots/gates/settles; dispatch ready work before waiting unless a child owns it (`mstar-dispatch-gates/references/dispatch-and-assignment.md`).

## PM-Specific NEVER Rules

On any hit, fix dispatch/plan state or mark `Blocked`, not narrative. Guards: `hooks/git-guard.mjs` (default-branch commit/force push/destructive git/PR merge/direct publish) and `hooks/mstar-write-gate.mjs` (`store.db`, retired docs, tamper locks).

- **Dispatch:** matching invokes every turn (no paste-only Markdown); batch `N >= 2` ready parallel invokes; specialist edits stay outside `skills/pm/SKILL.md` § PM Execution Boundary.
- **Findings/scope:** capture findings (`mstar plan issue-add`/`mstar issue add`) with canonical `severity`; `zero-residual` fixes/re-reviews Critical/Warning/Suggestion; open issues need blocker-defer + follow-up; full Prepare on substantive work (`quick`: trivial only); track deferred/split scope before GO/`Done`.
- **Isolation:** validate worktrees, absolute `Worktree path` and L1/L2 checkouts before writable dispatch; review checkout holds changes only after integration on one `Working branch` `HEAD` (`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`).
- **Paths/session:** resolve `controlHarnessDir` via `mstar harness paths`; linked worktrees lack root `.mstar/`; `MSTAR_HOST_SESSION_ID` is fallback attribution, not authorization; MCP takes `sessionId` (`mstar-use-cli/references/preconditions.md` §1–2).
- **Merges/exclusions:** serialize delivery merges on `delivery.head_ref` via the workflow lease and verify at complete (`mstar-iteration` §2.6); never steal exclusions by age/idle/label; cross-plan writes need shared transaction + token CAS, else `Plan parallelism: serial` (or `Blocked`); `Worktree mode: waived` waives no gate.
- **Acceptance/Done/anti-recursion:** acceptance stays with `pm`; review approval/subsets/missing or failed evidence never satisfy whole-scope acceptance (`references/acceptance.md`); `Done` needs truthful metadata and open Steering Memos/safety guards hard-stop; narrow checks exclude coding/tests/long suites/ops; `pm`/`pm-iteration` wording or `Delegation: forbidden` at a child is a boundary (`mstar-dispatch-gates` § 承接方反递归).
- **Iteration close/PR merge:** after last `Done`, run `## Phase 3: iteration-close` (`mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5), code layers at completion checkpoints (`mstar-iteration/references/pr-stack.md`「Landing」); delivery completes after Workflow Close Out (`mstar-artifacts/references/workflow-close.md`), not merge-ready/merge; PR merges pass head-thread gates (named waivers; two confirmations when unresolved > 0) (`mstar-delivery/references/pr-delivery.md`「Unresolved conversation gate」).

## Phase Gates / Dispatch preconditions

Prepare/Execute (`specify → clarify → plan` → `plan(locked) → tasks → implement`), intention, hotfix and minimum evidence → `mstar-phase-gates`; retry/stop → `mstar-harness-core` § 定向执行与验证边界. Pre-flight: plan-directory maintenance is indexing/progression only; `architect` normative docs need delegation unless waived (`skills/pm/SKILL.md` § PM Execution Boundary); product artifacts are `pm`-owned; never timeline `A -> B -> C` without invoking B/C or call specialist work maintenance.

Before first non-hotfix implement dispatch: Prepare complete, tasks + PM Task Board ready, deferred scope tracked, constraints written back.

Red/Yellow SSOT → `mstar-phase-gates/SKILL.md`. Hard-stops before first non-trivial implement dispatch: safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved`, missing plan/registration; ceremony gaps (task board, `report-to-status` lag, optional metadata) warn as Yellow `recovery.warnings[]`.

For an activated lifecycle, verify plan/registration, route-matched `Task category`/`Execute as`, deferred scope (`mstar-harness-core`), branch/worktree policy (`mstar-branch-worktree`), host invokes (`mstar-host`), and dev allocation (`references/routing-and-dev-allocation.md`) before dispatch; apply Strict Review-Once and `references/acceptance.md` before lifecycle closure.

## PM Task Board Contract (Non-Trivial Plan)

- Map tasks (ID/owner/deps) in body notes; retired keys (`pm_task_board_coverage`, `why_batching_is_safe`) refuse as `document.frontmatter.unknown`.
- Plan row is authority; mirror board tasks and reconcile drift row-first (host board → `mstar-host/references/hosts/<host>.md`); default batch 1–2, justify larger grouping in body.

## Review-Once / Findings / Activated Plan Lifecycle

One optional unified `code-reviewer` round is allowed only without a PR bot/offline. PR-bot review belongs to `mstar-inspector` + CI; never launch local static re-review after PR open. Non-blocking leftovers become plan-linked issues when a ledger is active. Details → `mstar-audit/references/pr-review-operations.md`, `mstar-collaboration`「Issue capture」, `mstar-artifacts/references/plan-management.md`.

## Required Report Formats

Templates → `mstar-dispatch-gates/references/dispatch-and-assignment.md` (`## Assignment`, `## Completion Report`, `## Status Update`): dispatch states role/scope/acceptance/evidence; completion adds artifacts/validation/risks/git/worktree; status adds phase/gates/progress/next/evidence.
