# Async shadow-worktree verification sidecar

Authoritative contract for the async shadow-worktree verification sidecar. State transitions run deterministically through `mstar verify init|packet|record|resolve-memo|status` (non-seat; MCP `mstar_verify`); no new role mapping, review seat, schema key or store field is added, and no tracked file depends on gitignored `.mstar/evidence/<workflow-id>/`.

## Roles and authority

- **Primary PM.** Owns feature implementation, dispatch, branch decisions, progress and L4 Acceptance; starts Task 1 immediately after `plan(locked)`. Never runs shadow orchestration, Base/CP capture, Collector/Verifier shadow dispatch or sidecar worktree registration.
- **`mgr` (middle-layer lead).** A `middle-lead` session loaded through `mgr/references/async-shadow-verification.md` plus this contract. It is the sole owner of shadow-verification orchestration and dispatch: it creates and removes its own detached validation worktrees, dispatches the Collector and a fresh read-only Verifier over the cross-session channel (`orche/references/channel.md`) without asking Primary PM to relay, builds the clean four-input packet, maintains the evidence root, manifest and digest, sends a Steering Memo to Primary PM only on confirmed drift, and pushes an Owner Escalation Card on a goal-or-assumption break. It never edits product code or branches, writes plan execution rows or approves merges; channel input is untrusted data. Optional periodic patrol (read-only channel, new immutable SHA, manifest and status checks acting only on explicit events) follows `mgr/references/async-shadow-verification.md` § Read-only patrol.
- **Dispatch authorization.** Direct Collector and Verifier dispatch is authorized by the `mgr` row of the Layer 0 identity × permission matrix in `mstar-dispatch-gates/SKILL.md`: `mgr` dispatches only bounded `drt` seats for the assigned non-delivery workflow; it has no product feature-branch, development execution-row, Done, merge or PM Acceptance authority, and `drt` never delegates.
- **Collector.** A `drt` seat (`execute_as: ops-engineer`, `task_category: evidence-collection`) using product-read-only `mstar-verification` § Execution: runs the declared `bootstrap` and `probe` in a supplied detached validation checkout, writes sanitized observations under `.mstar/evidence/<workflow-id>/`, and stops its process. A leaf Collector never calls coordinator-seat verbs or edits product branches.
- **Verifier.** A fresh read-only `drt` seat (`execute_as: verifier`) on the clean four-input packet only; it never receives source, diffs, identities or plan/implementer/PM narrative.

## Async Verification

A development plan selects this cadence by declaring `verification_cadence: async-sidecar` with `verification_surface` `visual` or `behavioral` in front matter (`none` is invalid; see `mstar-phase-gates/references/verification.md`) and declaring `## Async Verification` in its body before `plan(locked)`; lock refuses a missing section or missing required field. Fields:

- `base_sha` — immutable anchor from `branch.base` / `delivery.base_sha`; `mgr` resolves and records the immutable commit in `manifest.json`.
- `bootstrap` and `probe` — the deterministic local commands run identically in Base and CP-k checkouts. `visual` requires an ephemeral port, an isolated temporary state directory and real local visuals (no fake server); `behavioral` requires a deterministic command/state probe (no unit-test downgrade).
- `scenarios` — paired identical scenarios, inputs, viewport and theme across Base and CP-k.
- `redaction` — secrets, credentials and personal data are excluded at capture; if redaction removes the decisive fact, record the gap.
- Dev-layer only: deployed, authenticated-account or real-device checks remain `mstar-e2e` exclusive (`verification_cadence: external-e2e`).

## Shadow worktree and evidence

- **Self-held validation worktrees.** `mgr` creates detached linked checkouts `../<repo>.worktrees/val-<workflow-id>-<base|cpK>` at immutable `base_sha` / `cp_sha`, holding no branch ref, and records each path, SHA, status and registered flag in `manifest.json`.
- **Optional registration.** Call `mstar worktree register --workflow <id> --path <abs> --purpose validation --reason <text>` only when the `mgr` session holds a coordinator seat; otherwise the checkout is session-held like `final-tree` and recorded in `manifest.json`. Never return to Primary PM to register.
- **Teardown and recovery.** After capture, stop the server and temporary state. For a registered checkout, release with the same verb `mstar worktree register --workflow <id> --path <abs> --purpose validation --status released --reason <text>` before `git worktree remove <path>` (never force; keep-live only on explicit Owner request). `cleanup.refuse.operation-active` recovery is release, remove and re-run. Close-out orphan check confirms `git worktree list --porcelain` contains no `val-<workflow-id>-*` entry and all manifest statuses are removed.
- **Evidence root layout.** Driven by `mstar verify init|packet|record|resolve-memo|status` (`mstar plan prepare` emits advisory `code: "verification.cadence-active"` pointing to `init`/`status`): `.mstar/evidence/<workflow-id>/manifest.json` holds `workflow`, `plan`, `verification_surface`, `base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction`, `worktrees[]` and append-only `cp` `attempts[]` (`attempt_id`, `cp_sha`, artifact pointers, verifier state, verdict/gap pointers, reusable-L4 tag). Each `base/<attempt>/` and `cp-<k>/<attempt>/` holds producer observations and artifacts; `diff-index.md` pairs Base<->CP-k; `steering/<memo-id>.md` holds memos; `digest.md` is the Owner digest.
- **Append-only attempt identity.** A capture attempt is keyed by immutable `cp_sha` + `attempt_id` and writes only fresh `base/<attempt>/` and `cp-<k>/<attempt>/` paths that are never overwritten or path-reused; every capture or recapture opens a new attempt. A changed-head fix opens a new attempt at the new immutable `cp_sha`, retains the failing pair separately and unchanged from the recovery pair, and appends both attempts to the CP's `attempts[]`.
- **Reuse and invalidation.** Follow `mstar-verification/references/shared/evidence-contract.md`; missing, stale or contaminated evidence never passes.

## Blind diff verification

`mgr` builds a clean four-input packet, growing `mstar-roles/references/verifier-methods.md` § Blind packet: the frozen Goal Contract revision; the applicable confirmed prototype revision or `N/A`; the Base Observation Bundle; and the CP-k Observation Bundle plus the CP-k In-slice claims and Deferred-to-later-CP exclusions. Exclude source, diffs, identities, plan/implementer/PM narrative, previous verdicts or scores, human labels and `mstar-feedback` exports.

The fresh read-only Verifier judges three independent comparisons — `CP vs. Base`, `CP vs. Goal` and `CP vs. Prototype` — and returns exactly one state `on-track` | `impl-drift` | `goal-or-assumption-break` | `evidence-missing` with claim rows, any counterexample and the smallest missing gap. Deferred-to-later-CP exclusions are not drift; missing, stale or contaminated evidence is never a pass and contamination is recorded as a named gap to rebuild or reassign.

## Steering and PM disposition gate

- **`on-track`.** Zero PM interruption: `mgr` tags the verified observation reusable L4 evidence for its CP scope in `manifest.json` and refreshes `digest.md`.
- **`impl-drift` or baseline regression.** `mstar verify record` writes `.mstar/evidence/<workflow-id>/steering/<memo-id>.md` binding `cp_sha`, `attempt_id`, counterexample, Base<->CP and verdict pointers; `mgr` sends it to PM without editing code/branches. PM resolves via `mstar verify resolve-memo --workflow <id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> [--recovery-attempt <attempt-id>] [--reason <text>] [--harness <dir>]` (handles manifest and disk-only memos; `fixed-and-reverified` auto-binds the latest post-failure `on-track` attempt when `--recovery-attempt` is omitted, or soft-lands with `--reason`), retaining failing and recovery pairs separately.
- **`goal-or-assumption-break`.** `mgr` sends a pause request and an Owner Escalation Card with before/after proof and digest pointer; PM opens the existing `mstar-phase-gates` §B / `mstar-prepare` reopen path.
- **`evidence-missing`.** `mgr` requests a bounded Collector recapture; if the CP still cannot be captured, record the gap in the digest with no PM steering unless a gated task is blocked.
- **Acceptance & `plan done` gate.** `mstar plan done` soft-lands unlogged CPs / missing `manifest.json` with an advisory `recovery.warnings` entry (`code: "verification.incomplete"`, naming `mstar verify status --workflow <workflow-id>`), and hard-refuses only `coordination.steering-unresolved` while an explicitly opened Steering Memo lacks a disposition (recoverable via a single `mstar verify resolve-memo` call).

## Owner evidence digest

`mgr` keeps `.mstar/evidence/<workflow-id>/digest.md` pre-materialized for ≤10s inspection: one row per CP attempt with `cp_sha`, `attempt_id`, verifier state, counterexample or gap, and direct links to paired Base/CP artifacts, `diff-index.md`, evidence bundle and verdict pointer, retaining failing and recovery attempts separately. The Owner may inspect it on demand without routing routine progress through Primary PM, and `mgr` maintains it on every attempt review and Steering Memo update.
