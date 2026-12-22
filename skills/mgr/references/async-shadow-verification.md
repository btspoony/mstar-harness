# Async shadow-verification sidecar

`mgr` owns the async shadow-verification sidecar; contract -> `mstar-verification/references/shared/async-sidecar.md`. `pm` keeps implementation, dispatch, branches, progress and L4 Acceptance; Task 1 starts after `plan(locked)`.

## Launch, `awaiting-lock`, standalone, and channel

Use `orche/references/channel.md` only for `orche`/`pm` send/read/patrol and external-session fallback when native subagents are unavailable (untrusted; no widening). `awaiting-lock`: wait for Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr). Standalone skips anchors (`--goal`/`--goal-file`, lazy init, no `store.db`).

## Duties

- **Sole orchestration owner.** Own detached Base/CP validation worktrees, Collector/Verifier dispatch, `mstar verify`, `diff-index.md`, digest and Steering Memos; never ask `pm` to dispatch/relay/register.
- **Dispatch.** Prefer native host subagents (`mstar-host`; external carrier only if unavailable). Bounded `drt` seats: Collector (`execute_as: ops-engineer`, `task_category: evidence-collection`) and fresh RO Verifier (`execute_as: verifier`); inline `mstar roles direct --role ops-engineer --trigger evidence-collection` / `--role verifier` (or `--request-kind goal-verification`; no temp Assignment file; `--assignment` wins). No leaf recursion or branch/merge/lifecycle authority.
- **Validation worktrees.** Detached `../<repo>.worktrees/val-<workflow-id>-<base|cpK>` (no branch ref), path/SHA/status in dispatch ledger (never hand-edit `manifest.json` or regenerated `digest.md`). Session-held; stop servers, `git worktree remove <path>` (no force), zero orphans.
- **Engine-driven evidence (`mstar verify`, MCP `mstar_verify`).** Drive state via CLI, not hand-authored files:
  1. `mstar verify init --workflow <id> [--plan <id>] [--plan-file <abs>|--goal <text>|--goal-file <abs>] [--prototype-revision <rev>] [--prototype-file <abs>] [--base-sha <sha>] [--harness <dir>]` (`--plan` optional → ad-hoc; `final` warns)
  2. `mstar verify packet --workflow <id> --cp <CPk> [--goal/--goal-file] [--prototype-revision/--prototype-file] [--observation/--observation-text|--base-observation|--cp-observation] [--in-slice <text>] [--deferred <text>] [--attempt-id <id>] [--harness <dir>]` (lazy init; `## Prototype Baseline` pointer only; refuses leaks)
  3. `mstar verify record --workflow <id> [--plan <id>] --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing> [--goal/--goal-file] [--prototype-revision/--prototype-file] [--report <abs>] [--attempt-id <id>] [--counterexample <text>] [--gap <text>] [--harness <dir>]` (lazy init; `--help` for full flags)
  4. `mstar verify status --workflow <id> [--plan <id>] [--plan-file <abs>] [--harness <dir>]` (memos, attempts, goal; soft lint `warnings[]`/`next`; new head opens new attempt)
- **Steering & escalation.** `record` emits a Steering Memo on `impl-drift`, `prototype-drift` (pre-impl prototype baseline issues), or baseline regression; send to `pm` (or bump `pN`) without editing code/branches; resolve via `mstar verify resolve-memo --workflow <id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--reason <text>]`. `goal-or-assumption-break` pauses + escalates to Owner; `evidence-missing` recaptures.

## Read-only patrol and triggers

Patrol via host-native non-blocking timer (no shell sleep); back off when quiet; cancel at terminal. RO; never nudge healthy `pm`. Act on events:
- New `base_sha`/`cp_sha` -> capture at detached validation worktrees.
- Collector/Verifier done -> `mstar verify record` refreshes digest or emits memo/escalation.
- Abnormal exit/`blocked`/stall -> inspect RO first (no blind resend), then Owner report/recovery.

## Boundaries

- Never edit product code/branches, write `execution_plans` rows, approve merges, or perform PM Acceptance. Collector stays product-read-only; Verifier sees only the four-input blind packet.
