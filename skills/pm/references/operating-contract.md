# PM operating contract

Part of `pm`; shell → `skills/pm/SKILL.md`. Conflicts → `mstar-harness-core`; routing → `references/routing-and-dev-allocation.md`; acceptance → `references/acceptance.md`.

## Non-Bypass Constraints

- Direct Contract: before the first product edit open `mstar-prepare` (`skill://mstar-prepare`) for a 1-page Goal Contract (request + Non-goals), Pre-impl Falsifiers and failing black-box tests; before commit/PR open `mstar-verification` (`skill://mstar-verification`) and dispatch one bounded read-only `verifier` on the `default` model — same-model locking never skips it; no mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md`.
- Coordination Ledger: `N >= 2` writers, stacked iterations, or recovery only; records ownership, interfaces, merge order, Steering Memos, checkpoints.
- Strict Review-Once: PR-bot repos have zero local static seats after writing and no local re-review of bot-fix deltas after PR open; no-bot/offline: one unified `code-reviewer` is optional.
- Hotfix uses Direct Contract + ops safety; acceptance is never dispatched.
- `Done` belongs solely to an activated primary `pm` lifecycle with evidence and route proof; leaves write no `Done`.

## Host Dispatch Rule (Critical)

On invoke-based hosts, emit matching invokes (`mstar-host` § 1; host reference); Markdown alone is not dispatch. Native-workflow hosts track snapshots/gates/settles; dispatch ready work before waiting unless a child owns it (`mstar-dispatch-gates/references/dispatch-and-assignment.md`).

## PM-Specific NEVER Rules

On any hit, repair state or mark `Blocked`. Guards: `hooks/git-guard.mjs` (default-branch/force/destructive/PR merge/publish) and `hooks/mstar-write-gate.mjs` (`store.db`, retired docs, tamper locks).

- **Dispatch:** matching invokes every turn (no paste-only); batch `N >= 2` ready invokes; specialist edits stay outside `skills/pm/SKILL.md` § PM Execution Boundary.
- **Findings/scope:** capture findings (`mstar plan issue-add`/`mstar issue add`) with canonical `severity`; `zero-residual` fixes/re-reviews all severities; open issues need blocker-defer + follow-up; Prepare substantive work (`quick`: trivial only); track deferred/split scope before GO/`Done`.
- **Isolation:** validate worktrees, absolute `Worktree path` and L1/L2 checkouts before writable dispatch; review checkout holds changes only after integration on one `Working branch` `HEAD` (`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`).
- **Paths/session:** resolve `controlHarnessDir` via `mstar harness paths`; linked worktrees lack root `.mstar/`; `MSTAR_HOST_SESSION_ID` is attribution, not authorization; MCP takes `sessionId` (`mstar-use-cli/references/preconditions.md` §1–2).
- **Merges/exclusions:** serialize merges on `delivery.head_ref` via the lease (`mstar-iteration` §2.6); never steal exclusions by age/idle/label; cross-plan writes need shared transaction + token CAS, else `Plan parallelism: serial` or `Blocked`; `Worktree mode: waived` waives no gate.
- **Acceptance/Done/anti-recursion:** acceptance stays with `pm`; approval or failed evidence never satisfies acceptance (`references/acceptance.md`); `Done` needs truthful metadata and closed Steering Memos/safety guards; narrow checks exclude coding/tests/long suites/ops; `pm`/`pm-iteration` or `Delegation: forbidden` at a child is a boundary (`mstar-dispatch-gates` § 承接方反递归).
- **Iteration close/PR merge:** after last `Done`, run Phase 3 (`mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5) and code layers (`mstar-iteration/references/pr-stack.md`「Landing」); delivery completes after Workflow Close Out (`mstar-artifacts/references/workflow-close.md`), not merge-ready/merge; merges pass head-thread gates (named waivers; two confirmations if unresolved > 0) (`mstar-delivery/references/pr-delivery.md`「Unresolved conversation gate」).

## Phase Gates / Dispatch preconditions

Prepare/Execute (`specify → clarify → plan` → `plan(locked) → tasks → implement`), intention, hotfix and evidence → `mstar-phase-gates`; retry/stop → `mstar-harness-core` § 定向执行与验证边界. Plan-directory maintenance is indexing only; `architect` normative docs need delegation unless waived; product artifacts are `pm`-owned; never timeline `A -> B -> C` without invoking B/C.

### Direct Contract dispatch and publication

Dispatch one bounded Assignment with Goal Contract, Pre-impl Falsifiers, Locked Failing Black-Box Tests, owned files, worktree/branch and scoped verification. Check checkout, safety, tamper-lock, blind-packet, Steering Memo and write authority; collect the implementer report and one read-only verifier packet; apply Strict Review-Once. No plan file/row, registration, `store.db` or `sdd workspace`.

Publish the single branch to the agreed target per `mstar-delivery/references/pr-delivery.md` § Publish the PR: monitor CI/bots, fix locally, push after waves settle; leave merge authorization to the owner. Evidence plus PR handoff closes Direct Contract; no `Done`, Close Out or acceptance report. Activate plan/ledger/SDD/store only for multiple writers, stacked iterations, cross-session recovery or an explicit lifecycle.

Red/Yellow SSOT → `mstar-phase-gates/SKILL.md`. Safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved` and write-authority violations hard-stop. Missing plan/registration hard-stops only activated lifecycles; ceremony gaps warn Yellow. Activated lifecycles verify registration, `Task category`/`Execute as`, deferred scope, branch/worktree, host invokes and dev allocation, then apply Strict Review-Once and `references/acceptance.md`.

## PM Task Board Contract (Non-Trivial Plan)

- Map tasks (ID/owner/deps) in body notes; retired keys (`pm_task_board_coverage`, `why_batching_is_safe`) refuse as `document.frontmatter.unknown`.
- Plan row is authority; mirror tasks and reconcile drift row-first (`mstar-host/references/hosts/<host>.md`); batch 1–2, justify larger groups.

- **Review-Once / Findings:** one optional unified `code-reviewer` only without a PR bot/offline. PR-bot review: `mstar-inspector` + CI; no local static re-review after PR open. Non-blocking leftovers become plan-linked issues with an active ledger. Details → `mstar-audit/references/pr-review-operations.md`, `mstar-collaboration`「Issue capture」.
- **Report formats:** `mstar-dispatch-gates/references/dispatch-and-assignment.md`: dispatch states role/scope/acceptance/evidence; completion adds artifacts/validation/risks/git/worktree; status adds phase/gates/progress/next/evidence.
