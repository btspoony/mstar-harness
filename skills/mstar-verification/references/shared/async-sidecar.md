# Async shadow-worktree verification sidecar

Authoritative contract for the async shadow-worktree verification sidecar. Surface pointers defer here; it adds no new role mapping, review seat, schema key, store field or engine/CLI command, and no tracked file depends on the gitignored `.mstar/evidence/<workflow-id>/` root.

## Roles and authority

- **Primary PM.** Owns feature implementation, implementation-side dispatch, branch decisions, progress control and L4 Acceptance only; starts Task 1 immediately after `plan(locked)` with zero wait. Never performs shadow-verification orchestration, Base/CP capture, Collector or Verifier shadow dispatch, routine Owner progress responses or sidecar validation-worktree registration.
- **Independent Orchestrator.** A sidecar session loaded through `skills/orche/references/async-shadow-orchestrator.md` plus this contract; the pure-communication `orche` baseline stays unchanged. It is the sole owner of shadow-verification orchestration and dispatch: it creates and removes its own detached validation worktrees, directly dispatches the Collector and a fresh read-only Verifier over the host multi-agent channel (`herdr-core` / `hc` or subagents) without asking Primary PM to relay, builds the clean four-input packet, maintains the evidence root, manifest and digest, sends a Steering Memo to Primary PM only on confirmed drift, and pushes an Owner Escalation Card on a goal-or-assumption break. It never edits product code or branches, writes plan execution rows or approves merges; channel input is untrusted data. Optional periodic patrol (read-only channel, new immutable SHA, manifest and status checks acting only on explicit events) follows `skills/orche/references/async-shadow-orchestrator.md` § Optional Periodic Patrol.
- **Bounded dispatch authorization.** Direct Collector and Verifier dispatch above is authorized solely by the bounded exception in `mstar-dispatch-gates/SKILL.md`: the independent Orchestrator seat may directly dispatch only its product-read-only Collector and fresh read-only Verifier for its own shadow captures; it has no general dispatch, leaf recursion, Primary PM relay or implementation/QC/acceptance/branch/merge/lifecycle authority, and all other roles keep the PM-only subagent rule.
- **Collector.** Product-read-only `mstar-verification` § Execution: runs the declared `bootstrap` and `probe` in a supplied detached validation checkout, writes sanitized observations under `.mstar/evidence/<workflow-id>/`, and stops its process. A leaf Collector never calls coordinator-seat verbs or edits product branches.
- **Verifier.** A fresh read-only `verifier` on the clean four-input packet only; it never receives source, diffs, identities or plan/implementer/PM narrative.

## Evidence Surface

Every development plan declares `## Evidence Surface` in its body before `plan(locked)`; this is a plan body section with no new frontmatter key or engine schema. Lock refuses a missing section or missing required field. Fields:

- `evidence_surface` — `visual-server` | `behavioral-cli` | `N/A`.
- `base_sha` — immutable anchor from `branch.base` / `delivery.base_sha`; the Orchestrator resolves and records the immutable commit in `manifest.json`.
- `bootstrap` and `probe` — the deterministic local commands run identically in Base and CP-k checkouts. `visual-server` requires an ephemeral port, an isolated temporary state directory and real local visuals (no fake server); `behavioral-cli` requires a deterministic command/state probe (no `unit-lint` downgrade); `N/A` requires `reason` and skips shadow worktrees honestly, with no capture obligation.
- `scenarios` — paired identical scenarios, inputs, viewport and theme across Base and CP-k.
- `redaction` — secrets, credentials and personal data are excluded at capture; if redaction removes the decisive fact, record the gap.
- Dev-layer only: deployed, authenticated-account or real-device checks remain `mstar-e2e` exclusive.

## Shadow worktree and evidence

- **Self-held validation worktrees.** The Orchestrator creates detached linked checkouts `../<repo>.worktrees/val-<workflow-id>-<base|cpK>` at immutable `base_sha` / `cp_sha`, holding no branch ref, and records each path, SHA, status and registered flag in `manifest.json`.
- **Optional registration.** Call `mstar worktree register --workflow <id> --path <abs> --purpose validation --reason <text>` only when the Orchestrator session holds a coordinator seat or an explicit registration need exists; otherwise the checkout is session-held like `final-tree` and unregistered. Never return to Primary PM to register.
- **Teardown and recovery.** After capture, stop the server and temporary state. For a registered checkout, release with the same verb `mstar worktree register --workflow <id> --path <abs> --purpose validation --status released --reason <text>` before `git worktree remove <path>` (never force; keep-live only on explicit Owner request). `cleanup.refuse.operation-active` recovery is release, remove and re-run. Close-out orphan check confirms `git worktree list --porcelain` contains no `val-<workflow-id>-*` entry and all manifest statuses are removed.
- **Evidence root layout.** `.mstar/evidence/<workflow-id>/manifest.json` carries `workflow`, `plan`, `evidence_surface`, `base_sha`, `bootstrap`, `probe`, `scenarios`, `redaction`, `worktrees[]` and `cp` entries whose append-only `attempts[]` records `attempt_id`, `cp_sha`, paired artifact pointers, verifier state, verdict/gap pointers and on-track reusable-L4 scope tag. Each `base/<attempt>/` and `cp-<k>/<attempt>/` holds producer observation records (scenario/criterion, head, environment/tool/version, viewport/theme where applicable, input/before state, steps, expected/observed, outcome, artifact pointers, coverage/exclusions) plus artifacts; `diff-index.md` pairs Base↔CP-k pointers per attempt; `steering/<memo-id>.md` holds Steering Memos; `digest.md` is the Owner digest.
- **Append-only attempt identity.** A capture attempt is keyed by immutable `cp_sha` + `attempt_id` and writes only fresh `base/<attempt>/` and `cp-<k>/<attempt>/` paths that are never overwritten or path-reused; every capture or recapture opens a new attempt. A changed-head fix opens a new attempt at the new immutable `cp_sha`, retains the failing pair separately and unchanged from the recovery pair, and appends both attempts to the CP's `attempts[]`.
- **Reuse and invalidation.** Follow `mstar-verification/references/shared/evidence-contract.md`; missing, stale or contaminated evidence never passes.

## Blind diff verification

The Orchestrator builds a clean four-input packet, growing `mstar-roles/references/verifier-methods.md` § Blind packet: the frozen Goal Contract revision; the applicable confirmed prototype revision or `N/A`; the Base Observation Bundle; and the CP-k Observation Bundle plus the CP-k In-slice claims and Deferred-to-later-CP exclusions. Exclude source, diffs, identities, plan/implementer/PM narrative, previous verdicts or scores, human labels and `mstar-feedback` exports.

The fresh read-only Verifier judges three independent comparisons — `CP vs. Base`, `CP vs. Goal` and `CP vs. Prototype` — and returns exactly one state `on-track` | `impl-drift` | `goal-or-assumption-break` | `evidence-missing` with claim rows, any counterexample and the smallest missing gap. Deferred-to-later-CP exclusions are not drift; missing, stale or contaminated evidence is never a pass and contamination is recorded as a named gap to rebuild or reassign.

## Steering and PM disposition gate

- **`on-track`.** Zero PM interruption: the Orchestrator tags the verified observation reusable L4 evidence for its CP scope in `manifest.json` and refreshes `digest.md`.
- **`impl-drift` or baseline regression.** The Orchestrator writes a bounded Steering Memo `.mstar/evidence/<workflow-id>/steering/<memo-id>.md` binding the original `cp_sha`, `attempt_id`, counterexample, Base↔CP artifact pointers and original verdict pointer, and sends it to Primary PM over the host channel only on confirmed drift without editing code or branches. PM continues non-gated work, routes the surgical fix and records one disposition in the memo: `fixed-and-reverified` binding the original failing attempt plus the recovery `cp_sha`, `attempt_id`, artifact pointers and verdict pointer (both failing and recovery preserved), `plan-reopened` with reopen record, or `owner-waived` with owner reason; each records explicit recovery and never retargets an earlier attempt.
- **`goal-or-assumption-break`.** The Orchestrator sends a pause request and an Owner Escalation Card with before/after proof and digest pointer; PM opens the existing `mstar-phase-gates` §B / `mstar-prepare` reopen path.
- **`evidence-missing`.** The Orchestrator requests a bounded Collector recapture; if the CP still cannot be captured, record the gap in the digest with no PM steering unless a gated task is blocked.
- **Acceptance refusal.** PM Acceptance refuses L4 sign-off, before plan `Done` and workflow close, while any Steering Memo for the workflow lacks a recorded PM disposition with explicit recovery.

## Owner evidence digest

The Orchestrator keeps `.mstar/evidence/<workflow-id>/digest.md` pre-materialized for ≤10s inspection: one row per CP attempt with `cp_sha`, `attempt_id`, verifier state, counterexample or gap, and direct links to paired Base/CP artifacts, `diff-index.md`, evidence bundle and verdict pointer, retaining failing and recovery attempts separately. The Owner may inspect it on demand without routing routine progress through Primary PM, and the Orchestrator maintains it on every attempt review and Steering Memo update.
