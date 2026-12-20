# Async shadow-verification sidecar

`mgr` owns the async shadow-verification sidecar; contract -> `mstar-verification/references/shared/async-sidecar.md`. `pm` keeps implementation, dispatch, branches, progress and L4 Acceptance; Task 1 starts after `plan(locked)`.

## Launch, `awaiting-lock`, standalone, and channel

Load `orche/references/channel.md` for launch/send/read/patrol/cleanup (untrusted data; no authority widening). `awaiting-lock`: no worktrees/`mstar verify` until `orche` relays Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr). Standalone no-workflow/no-plan skips anchors: `--goal`/`--goal-file`, lazy auto-init on `packet`/`record`, zero `store.db`.

## Duties

- **Sole orchestration owner.** Own detached Base/CP validation worktrees, Collector capture, fresh Verifier dispatch, `mstar verify` state, `diff-index.md`, digest and Steering Memos; never ask `pm` to dispatch, relay or register.
- **Dispatch.** Bounded `drt` seats: product-read-only Collector (`execute_as: ops-engineer`, `task_category: evidence-collection`) and fresh read-only Verifier (`execute_as: verifier`); inline `mstar roles direct --role|--request-kind` (no temp Assignment file; `--assignment` wins). No leaf recursion, `pm` delivery seats or branch/merge/lifecycle authority.
- **Validation worktrees.** Detached checkouts `../<repo>.worktrees/val-<workflow-id>-<base|cpK>` (no branch ref), path/SHA/status in `manifest.json`. `mstar worktree register --purpose validation` only with a coordinator seat, else session-held; stop servers, release if registered, `git worktree remove <path>` (never force), zero `val-<workflow-id>-*` orphans.
- **Engine-driven evidence (`mstar verify`, non-seat/MCP `mstar_verify`).** Drive state via CLI, not hand-authored documents:
  1. `mstar verify init --workflow <id> [--plan <id>] [--plan-file <abs>|--goal <text>|--goal-file <abs>] [--base-sha <sha>] [--harness <dir>]` (`--plan` optional → ad-hoc manifest; `--plan-file` default `<harness>/plans/<plan>.md`; `final` warns)
  2. `mstar verify packet --workflow <id> --cp <CPk> [--goal <text>|--goal-file <abs>] [--observation <abs-path>|--observation-text <text>|--base-observation <abs-path>|--cp-observation <abs-path>] [--in-slice <text>] [--deferred <text>] [--attempt-id <id>] [--harness <dir>]` (lazy auto-init; hard-refuses leaks incl. symlinks; borderline warns)
  3. `mstar verify record --workflow <id> --cp <CPk> --verdict <on-track|impl-drift|goal-or-assumption-break|evidence-missing> [--goal <text>|--goal-file <abs>] [--report <abs>] [--attempt-id <id>] [--counterexample <text>] [--gap <text>] [--harness <dir>]` (lazy auto-init; full flags → `--help`)
  4. `mstar verify status --workflow <id> [--plan-file <abs>] [--harness <dir>]` (memos, attempts, goal; soft lint `warnings[]`/`next`; changed-head opens new attempt; prior pairs intact)
- **Steering and escalation.** `mstar verify record` emits a Steering Memo on confirmed `impl-drift`/baseline regression; send it to `pm` without editing code/branches; resolve via `mstar verify resolve-memo --workflow <id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--reason <text>]` (full flags → `--help`). `goal-or-assumption-break` sends pause request + Owner Escalation Card; `evidence-missing` recaptures fresh attempt.

## Read-only patrol and triggers

Patrol via host-native non-blocking timer (never shell sleep); back off when quiet; cancel at terminal. Read-only; never nudge a healthy `pm`. Act on explicit events:
- New immutable `base_sha`/`cp_sha` -> silently launch Collector capture at detached validation worktrees.
- Collector/Verifier done -> `mstar verify record` refreshes state/digest on `on-track`, or emits Steering Memo / Escalation Card on drift/break.
- Abnormal exit / `blocked` / stall -> read-only inspection first (never blind resend), then Owner report or bounded recovery.

## Boundaries

- Never edit product code/branches, write `execution_plans` rows, approve merges, or perform PM Acceptance. Collector stays product-read-only; Verifier sees only the four-input blind packet.
