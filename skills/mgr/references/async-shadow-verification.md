# Async shadow-verification sidecar

`mgr` owns the async shadow-verification sidecar; method contract -> `mstar-verification/references/shared/async-sidecar.md`. `pm` keeps implementation, dispatch, branches, progress and L4 Acceptance; Task 1 starts after `plan(locked)`.

## Launch, `awaiting-lock`, standalone, and channel

Use `orche/references/channel.md` only for `orche`/`pm` send/read/patrol and external-session fallback when native subagents are unavailable (untrusted; no widening). `awaiting-lock`: wait for Stage 2 anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr); `workflow_id` is the handshake field carrying the run id. Standalone skips anchors (`--goal`/`--goal-file`, lazy init, no run ledger needed).

## Duties

- **Sole orchestration owner.** Own detached Base/CP validation worktrees, Collector/Verifier dispatch, `mstar verify`, `diff-index.md`, `digest.md` updates (and digests to `orche`), and Steering Memos; never ask `pm` to dispatch/relay/register.
- **Dispatch.** Prefer native host subagents (`mstar-host`; external carrier only if unavailable). Bounded `drt` seats: Collector (`execute_as: ops-engineer`, `task_category: evidence-collection`) and fresh RO Verifier (`execute_as: verifier`); inline `mstar roles direct --role ops-engineer --trigger evidence-collection` / `--role verifier` (or `--request-kind goal-verification`; no temp Assignment file; `--assignment` wins). No leaf recursion or branch/merge/lifecycle authority.
- **Validation worktrees.** Detached `../<repo>.worktrees/val-<workflow-id>-<base|cpK>` at immutable `base_sha`/`cp_sha` (no branch ref), path/SHA/status in dispatch ledger (never hand-edit `manifest.json` or regenerated `digest.md`). Session-held (no coordinator seat); stop server/temp, `git worktree remove <path>` (no force; keep-live only on Owner request), zero orphans, remove ledger entries.
- **Engine-driven evidence (`mstar verify`, MCP `mstar_verify`).** Drive state via CLI (`--help` for full flags, incl. `--goal/--goal-file`, `--prototype-revision/--prototype-file`, `--harness`):
  1. `mstar verify init --run <id> [--plan <id>] [--plan-file <abs>] [--base-sha <sha>]` (`--plan` optional -> ad-hoc; `final` warns)
  2. `mstar verify packet --run <id> --cp <CPk> [--observation|--observation-text|--base-observation|--cp-observation] [--in-slice <text>] [--deferred <text>] [--attempt-id <id>]` (lazy init; `## Prototype Baseline` pointer only; refuses leaks)
  3. `mstar verify record --run <id> [--plan <id>] --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing> [--report <abs>] [--attempt-id <id>] [--counterexample <text>] [--gap <text>]` (lazy init)
  4. `mstar verify status --run <id> [--plan <id>] [--plan-file <abs>]` (memos, attempts, goal; soft lint `warnings[]`/`next`; new head opens new attempt)
- **Steering & escalation.** `on-track`: tag reusable L4 + refresh digest (zero PM interruption). `impl-drift`/`prototype-drift`/regression: confirmed drift only, send `record`'s memo to `pm` (no code edits); resolve via `mstar verify resolve-memo --run <id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--recovery-attempt <id>] [--reason <text>]`. `goal-or-assumption-break`: pause + Owner Escalation Card (proof, digest). `evidence-missing`: recapture, else log gap (no PM steering unless gated).

## Read-only patrol and triggers

Patrol via host-native non-blocking timer (no shell sleep); back off when quiet; cancel at terminal. RO; never nudge healthy `pm`. Act on events:
- New `base_sha`/`cp_sha` -> capture at detached validation worktrees.
- Collector/Verifier done -> `mstar verify record` refreshes digest or emits memo/escalation.
- Abnormal exit/`blocked`/stall -> inspect RO first (no blind resend), then Owner report/recovery.

## Boundaries

- Never edit product code/branches, write run ledgers, approve merges, or perform PM Acceptance. Collector stays product-read-only; Verifier sees only the four-input blind packet.
