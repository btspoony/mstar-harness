# Wish and handoff stages
`orche` owns both; never plans/implements; `wish` writes nothing; `handoff` creates Lead Design only.

## Entry
Semantic feature/goal -> `wish` (no keyword). Coordination/patrol/launch/handoff -> skip `wish`. Authority -> `orche/SKILL.md`.

## `wish`
1. Goal + constraints (bundled `reframe`/`sharpen` when goal is unnamed); ask once if empty.
2. `mstar-wish`: no invented baseline (`unknown`+measure). Report: Evidence, Constraints, Problem-existence, 3 Approaches (Delusional lead), Metric/Falsifier, Track Split, **Verification Topology** (`surface x cadence x mgr`, or single-session `sync-checkpoint` fallback, `references/dispatch.md`), Open Decisions; omit Wish Prompt.
3. Read-only. Stop for Owner (no same-turn `handoff`); next optional anchor/prototype (`references/anchor-prepare.md`), `handoff`, or `pm`/`pm-iteration`.

## `handoff`
### `dry-run`
Stop after Discover+ACs; report design/lead/topology/anchor/questions/cwd/carrier/first message; write/launch/send nothing.
### Discover
Ask once if unclear: **Lead** (never guess); **Notes** `{NOTES_DIR}` `YYYY-MM-DD/`; **Anchor** `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN` (or `none`, `references/anchor-prepare.md`); **Design** (create-only) N=1 `<slug>-lead-design.md`, N>=2 `<slug>/00-overview.md`+`track-<id>-<slug>.md`; **Cwd/channel** root + carrier (`references/channel.md`; none -> `sync-checkpoint`).
### Save artifacts
Wish facts+source pre-launch; ACs pre-edit; no DB row/gate.
- **N=1** `<slug>-lead-design.md`: track, worktree/branch, owned/forbidden paths, Anchor pointers, validation, **Verification Topology** (surface/cadence, CPs, `mgr`/fallback), approach, constraints, metric/falsifier, ACs.
- **N>=2** `00-overview.md`: goal, rulings, constraints, Anchor pointers, metric/falsifier, Track Matrix, merge order, **Verification Topology**, ACs; `track-<id>-<slug>.md`: scope, paths, CPs, verification.
### Launch (two-stage handshake)
1. `references/channel.md`: read carrier skill/`--help`. **Stage 1:** launch `pm` (+parallel `pm`s); `async-sidecar` co-launches `mgr` (`awaiting-lock`) or holds for Stage 2. **Stage 2 (`plan(locked)`):** `pm` sends `workflow_id`, `plan_id`, `plan_path`, `base_sha`, `branch`; `orche` activates `mgr` with anchors + `pm` addr. Fallback: `sync-checkpoint` on `pm` + fresh `verifier`.
2. Confirm address; no duplicate; inspect before retry. Report paths, addresses, worktrees, topology, states, `AC | Evidence | Result`.
### PR Merge Supervision & Sign-Off (opt-in)
- Default denies PR merge sign-off. At startup ask Owner whether to delegate **PR Merge Supervision & Sign-Off** (silence = denied). Record `pr_merge_signoff_delegated: owner-opted-in` in Lead Design + report.
- Only when delegated: sign off **exact PR + current head SHA** (push invalidates) after CI, bot bar, and `mstar pr merge-gate` (0 unresolved threads or human-Owner named waivers) pass; `orche` never waives threads or bot bars. No code, `store.db` row, `Done`, or `git merge`/`gh pr merge`.
### Launch Prompt Template
Line 1 ONLY host trigger (no quotes/backticks); Boot line 2; `pm`+`mgr` -> 2 messages.
<host-resolved pm skill trigger>
complete pm Boot chain before planning/editing. Delegate impl/test/QC by default. On plan(locked), send workflow_id, plan_id, plan_path, base_sha, branch to <orche-id>.
<host-resolved mgr skill trigger>
complete mgr Boot chain before planning/editing. Mode: awaiting-lock | active. Anchors: workflow_id/plan_id/plan_path/base_sha/branch (or pending), pm <addr>. Run mstar verify init|packet|record|status (never hand-author JSON/packets/memos); no product/branch/plan-row edits.
Pointers: track <id>, worktree <abs>, branch <branch>; <abs design>; anchor_dir <abs>, goal_contract_path <abs>@<rN>, prototype_path <abs>@<pN> (or none); 1 Assignment=>1 invoke.
Guardrails: worktree-only; never touch primary checkout; no self-merge without recorded auth naming PR+head SHA + green gates; report via <channel> send <orche-id>; order: <merge-order>.
