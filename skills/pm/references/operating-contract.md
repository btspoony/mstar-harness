# PM operating contract

Part of `pm`; shell → `skills/pm/SKILL.md`. Conflicts → `mstar-harness-core`; routing → `references/routing-and-dev-allocation.md`; acceptance → `references/acceptance.md`.

## Non-Bypass Constraints

- Direct Contract: before first edit lock a 1-page Goal Contract, Pre-impl Falsifiers and failing black-box tests via `mstar-prepare`; before commit/PR run one bounded read-only `verifier` on `default` model via `mstar-verification` (same-model locking never skips it); no run registration, SDD workspace or formal acceptance report.
- Coordination Ledger: `N >= 2` writers, stacked iterations, or recovery only; records ownership, interfaces, merge order, Steering Memos, checkpoints.
- Strict Review-Once: PR-bot repos have zero local static seats after writing and no local re-review of bot-fix deltas; no-bot/offline: one unified `code-reviewer` is optional.
- Hotfix uses Direct Contract + ops safety; acceptance is never dispatched.
- `Done` belongs solely to an activated primary `pm` lifecycle with evidence and route proof; leaves write no `Done`.

## Host Dispatch Rule (Critical)

On invoke-based hosts, emit matching invokes (`mstar-host` § 1); Markdown alone is not dispatch. Dispatch ready work before waiting unless a child owns it (`mstar-dispatch-gates/references/dispatch-and-assignment.md`).

## PM-Specific NEVER Rules

On any hit, repair state or mark `Blocked`. Guards: `hooks/git-guard.mjs` (default-branch/force/destructive/PR merge/publish) and shared `evaluateHostWriteGate` across host write gates (retired paths, tamper locks, `write.verification-state-protected`).

- **Dispatch:** matching invokes every turn (no paste-only); batch `N >= 2` ready invokes; specialist edits stay outside `skills/pm/SKILL.md` § PM Execution Boundary.
- **Findings/scope:** capture with `mstar issue add --actor <role> --payload '<CaptureInput JSON>'` (or `--file`), link provenance via `mstar issue link`; use canonical `severity`; `zero-residual` covers all severities; open issues need blocker-defer/follow-up; prepare substantive work (`quick`: trivial only); track deferred/split scope before GO/`Done`.
- **Isolation:** validate worktrees, absolute `Worktree path` and L1/L2 checkouts before writable dispatch; review checkout holds changes only after integration on one `Working branch` `HEAD` (`mstar-branch-worktree`).
- **Paths/session:** resolve `controlHarnessDir` via `mstar harness paths`; linked worktrees lack root `.mstar/`; `MSTAR_HOST_SESSION_ID` is attribution, not authorization.
- **Merges/exclusions:** serialize delivery-line merges through the single pusher (`mstar-iteration` §2.6); cross-plan writes need explicit ownership and serialization, else `Plan parallelism: serial` or `Blocked`.
- **Acceptance/Done/anti-recursion:** acceptance stays with `pm`; approval or failed evidence never satisfies acceptance (`references/acceptance.md`); `Done` needs truthful metadata and closed Steering Memos/safety guards; narrow checks exclude coding/tests/long suites/ops; `pm`/`pm-iteration` or `Delegation: forbidden` at a child is a boundary (`mstar-dispatch-gates`).
- **Iteration close/PR merge:** after last `Done`, run Phase 3 (`mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5) and code layers (`mstar-iteration/references/pr-stack.md`「Landing」); `mstar run archive --run <id>` follows whole-chain proof, not merge-ready/merge; merges pass head-thread gates (named waivers; two confirmations if unresolved > 0) (`mstar-delivery/references/pr-delivery.md`「Unresolved conversation gate」).
- **Goal-Contract-first review triage:** fix real bugs/regressions consistent with the locked Goal Contract and Clean Cut strategy; explicitly refuse and resolve threads demanding retired shims/aliases or execution-store fallback, citing the contract. Never restore dead code to satisfy a bot → `mstar-delivery/references/pr-delivery.md`「Goal-Contract-first review triage」.

## Phase Gates / Dispatch preconditions

Prepare/Execute (`specify → clarify → plan` → `plan(locked) → tasks → implement`), intention, hotfix and evidence → `mstar-phase-gates`; retry/stop → `mstar-harness-core` § 定向执行与验证边界. Plan-directory maintenance is indexing only; `architect` normative docs need delegation unless waived; product artifacts are `pm`-owned; never timeline `A -> B -> C` without invoking B/C.

### Direct Contract dispatch and publication

Dispatch one bounded Assignment with Goal Contract, Pre-impl Falsifiers, Locked Failing Black-Box Tests, owned files, worktree/branch and scoped verification. Check checkout, safety, tamper-lock, blind-packet, Steering Memo and write authority; collect the implementer report and one read-only verifier packet; apply Strict Review-Once. No plan row, run registration or SDD workspace.

Publish the single branch per `mstar-delivery/references/pr-delivery.md` § Publish the PR: monitor CI/bots, fix locally, push after waves settle; leave merge authorization to the owner. Evidence plus PR handoff closes Direct Contract; no `Done`, run archive or acceptance report. Activate plan/ledger/SDD/run tracking only for multiple writers, stacked iterations, cross-session recovery or explicit lifecycle.

Red/Yellow SSOT → `mstar-phase-gates/SKILL.md`. Safety/merge/tamper locks, `verify.packet-contaminated`, `coordination.steering-unresolved` and write-authority violations hard-stop. Missing plan/registration hard-stops only activated lifecycles; ceremony gaps warn Yellow. Activated lifecycles verify registration, `Task category`/`Execute as`, deferred scope, branch/worktree, host invokes and dev allocation, then apply Strict Review-Once and `references/acceptance.md`.

## PM Task Board Contract (Non-Trivial Plan)

- Map tasks (ID/owner/deps) in body notes; retired keys (`pm_task_board_coverage`, `why_batching_is_safe`) refuse as `document.frontmatter.unknown`.
- Plan row is authority; mirror tasks and reconcile drift row-first (`mstar-host/references/hosts/<host>.md`); batch 1–2, justify larger groups.

- **Review-Once / Findings:** one optional unified `code-reviewer` only without a PR bot/offline. PR-bot review: `mstar-inspector` + CI; no local static re-review after PR open. Non-blocking leftovers become plan-linked issues with an active ledger. Details → `mstar-audit/references/pr-review-operations.md`, `mstar-collaboration`「Issue capture」.
- **Report formats:** `mstar-dispatch-gates/references/dispatch-and-assignment.md`: dispatch states role/scope/acceptance/evidence; completion adds artifacts/validation/risks/git/worktree; status adds phase/gates/progress/next/evidence.
