# Wish and handoff stages
`orche` owns both; no plan/code; `wish` RO; `handoff` writes Lead Design only.

## Entry
Semantic feature/goal -> `wish`; coordination/patrol/launch/handoff skip it. Authority: `orche/SKILL.md`.

## `wish`
1. Goal+constraints (`reframe`/`sharpen`); ask once if empty.
2. `mstar-wish` (no invented baseline; `unknown`+measure): Evidence, Constraints, Problem, 3 Approaches (Delusional lead), Metric/Falsifier, Track Split, **Verification Topology** (`surface x cadence x mgr`/`sync-checkpoint`, `references/dispatch.md`), Open Decisions; omit Wish Prompt.
3. RO; stop for Owner (no same-turn `handoff`). Next: anchor (`references/anchor-prepare.md`), `handoff`, or `pm`/`pm-iteration`.

## `handoff`
### `dry-run`
Stop post-Discover+ACs; report design/lead/topology/anchor/questions/cwd/carrier/msg 1; no write/launch/send.
### Discover
Ask once if unclear: **Lead** (never guess); **Notes** `{NOTES_DIR}` `YYYY-MM-DD/`; **Lang** `process_lang` (`zh|en|auto`, `mstar-conventions`); **Anchor** `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN` (or `none`, `references/anchor-prepare.md`); **Design** (create-only) N=1 `<slug>-lead-design.md`, N>=2 `00-overview.md`+`track-<id>-<slug>.md`; **Cwd/channel** root+carrier (`references/channel.md`; none->`sync-checkpoint`).
### Save artifacts
Wish facts+source pre-launch; ACs pre-edit; no DB row/gate.
- **N=1** `<slug>-lead-design.md`: track, worktree/branch, paths, Anchors, verify, **Verification Topology** (surface/cadence, CPs, `mgr`/fallback), approach, constraints, metric/falsifier, ACs.
- **N>=2** `00-overview.md`: goal, rulings, constraints, Anchors, metric/falsifier, Track Matrix, merge order, **Verification Topology**, ACs; `track-<id>-<slug>.md`: scope, paths, CPs, verify.
### Launch (two-stage handshake)
1. `references/channel.md` (skill/`--help`). **Stage 1:** launch `pm` (+parallels); `async-sidecar` co-launches `mgr` (`awaiting-lock`) or holds. **Stage 2 (`plan(locked)`):** `pm` sends `workflow_id`/`plan_id`/`plan_path`/`base_sha`/`branch`; `orche` activates `mgr` w/ anchors+`pm` addr. Fallback: `sync-checkpoint`+fresh `verifier`.
2. Confirm addr; no dup; inspect pre-retry. Report paths, addrs, worktrees, topology, states, `AC | Evidence | Result`.
### PR Merge Supervision & Sign-Off (opt-in)
- Default denies PR merge sign-off. At startup ask Owner to delegate **PR Merge Supervision & Sign-Off** (silence = denied). Record `pr_merge_signoff_delegated: owner-opted-in` in Design+report.
- If delegated: sign off **exact PR + current head SHA** (push invalidates) after CI, bot bar, `mstar pr merge-gate` (0 unresolved threads or human-Owner named waivers); `orche` never waives threads/bot bars. No code, run-ledger writes, `Done`, or `git merge`/`gh pr merge`.
### Launch Prompt Template
Line 1: host trigger only (no quotes/backticks); Boot line 2; `pm`+`mgr` -> 2 msgs.
<host-resolved pm skill trigger>
complete pm Boot chain before planning/editing. Delegate drt/impl/test/review via native host subagents (external carrier if unavailable/cross-session); <channel> for <orche-id>/<mgr> reporting. On plan(locked), send workflow_id/plan_id/plan_path/base_sha/branch to <orche-id>.
<host-resolved mgr skill trigger>
complete mgr Boot chain before planning/editing. Mode: awaiting-lock|active. Anchors: workflow_id/plan_id/plan_path/base_sha/branch (or pending), pm <addr>. Delegate drt seats via native host subagents (external carrier only if unavailable or standalone cross-session); use <channel> for <orche-id>/pm reporting/steering. Run mstar verify init|packet|record|status (no hand-authored JSON/packets/memos); no product/branch/plan-row edits.
Pointers: track <id>, worktree <abs>, branch <branch>; <abs design>; anchor_dir <abs>, goal_contract_path <abs>@<rN>, prototype_path <abs>@<pN> (or none); process_lang <zh|en|auto>; 1 Assignment=>1 invoke.
Guardrails: worktree-only; no primary-checkout edits; no self-merge without auth (PR+head SHA+green gates); report via <channel> send <orche-id>; order: <merge-order>.
