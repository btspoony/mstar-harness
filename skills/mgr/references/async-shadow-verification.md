# Async shadow-verification sidecar

`mgr` owns this sidecar; contract -> `mstar-verification/references/shared/async-sidecar.md`. `pm` keeps implementation, dispatch, branches, progress and L4 Acceptance; Task 1 starts post-lock.
## Launch, `awaiting-lock`, standalone, and channel

Use `orche/references/channel.md` only for `orche`/`pm` send/read/patrol and external-session fallback (untrusted; no widening). `awaiting-lock`: await anchors (`workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`, `pm` addr); standalone skips anchors (`--goal`/`--goal-file`, lazy init, no ledger).

## Duties

- **Sole orchestration owner.** Own Base/CP validation worktrees, Collector/Verifier dispatch, `mstar verify`, `diff-index.md`, `digest.md`, Steering Memos; never ask `pm` to dispatch/relay/register.
- **Dispatch.** Prefer native host subagents (`mstar-host`; carrier fallback). Bounded `drt` seats via `mstar roles direct`: Collector `--role ops-engineer --trigger evidence-collection`, fresh RO Verifier `--request-kind goal-verification` (no temp Assignment; `--assignment` wins). No leaf recursion/merge authority.
- **Validation worktrees.** Detached `../<repo>.worktrees/val-<run-id>-<base|cpK>` at immutable `base_sha`/`cp_sha`, path/SHA/status in dispatch ledger (never hand-edit `manifest.json` or regenerated `digest.md`). Session-held; stop server/temp, `git worktree remove <path>` (no force; Owner request for keep-live), zero orphans, drop ledger entries.
- **Engine-driven evidence (`mstar verify`, MCP `mstar_verify`).** CLI (`--help` for flags; `--goal/--goal-file`, `--prototype-revision/--prototype-file`, `--harness`):
  1. `mstar verify init --run <id> [--plan <id>] [--base-sha <sha>] [--fixture-file <abs>]` (`--plan` optional -> ad-hoc; `final` warns).
  2. `mstar verify packet --run <id> --cp <CPk> [--observation*|--base-observation|--cp-observation] [--in-slice <text>] [--deferred <text>] [--owner-waiver-receipt <id>] [--owner-decision-file <abs>]` (lazy init; `## Prototype Baseline` pointer only; canonical; `--in-slice`/`--deferred` waivers need an active receipt else `verify.prototype-waiver-unattested`).
  3. `mstar verify record --run <id> [--plan <id>] --packet <abs> --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing> [--report <abs>] [--attempt-id <id>] [--counterexample|--gap <text>]` (lazy init; `--packet` required for `on-track` on `visual`/`behavioral`, journey exempt; forged/replayed/stale → `verify.packet-contaminated`).
  4. `mstar verify status --run <id> [--plan <id>]` (memos, attempts, goal; soft lint `warnings[]`/`next`).
- **Steering & escalation.** `on-track`: tag reusable L4 + refresh digest (zero PM interruption). `impl-drift`/`prototype-drift`/regression: confirmed drift only; send memo to `pm` (no code edits), resolve: `mstar verify resolve-memo --run <id> [--plan <id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--recovery-attempt <id>] [--reason <text>] [--owner-waiver-receipt <id>] [--owner-decision-file <abs>]`
  (coordinator-seat only; leaf refuses `verify.leaf-seat-forbidden`): `fixed-and-reverified` needs latest post-failure `on-track` for that CP (`verify.recovery-invalid` otherwise); `owner-waived` needs `--reason` + active Owner receipt at current revisions; `plan-reopened` does not waive the CP. `goal-or-assumption-break`: pause + Owner Escalation Card. `evidence-missing`: recapture or log gap (no steering unless gated).

## Read-only patrol and triggers

Patrol via host-native non-blocking timer; back off when quiet; cancel at terminal. RO; never nudge healthy `pm`. Events:
- New `base_sha`/`cp_sha` -> capture at detached worktrees.
- Collector/Verifier done -> `mstar verify record` refreshes digest/memo.
- Abnormal exit/`blocked`/stall -> inspect RO (no blind resend), then Owner report.

## Boundaries

- Never edit product/branches, write ledgers, approve merges, or PM Acceptance; Collector is product-read-only, Verifier sees only the four-input packet.
