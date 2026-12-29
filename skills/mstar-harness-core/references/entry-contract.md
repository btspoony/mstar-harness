# Entry contract

`mstar-harness-core` owns this contract, lifecycle, authorization and Done; `mstar-roles` owns identity and presets; `mstar-dispatch-gates` owns the Layer 0 permission matrix. Every skill-form or command-form entry declares these fields once in `## Entry`.

## Four work modes and the four execution identities

| Mode | Owner | Scope |
|------|-------|-------|
| `orchestration` | `orche` | Faces Owner, launches/patrols `pm`/`mgr`/`drt`, pre-handoff `prototyper` Anchor Bundle in `{NOTES_DIR}` (`orche/references/anchor-prepare.md`, zero tracked edits). No product branches, `store.db` plan rows, Done or merge execution (opt-in Owner-delegated PR Merge Sign-Off only). |
| `lead` | `pm` via `pm` / `pm-iteration` | Activated delivery lifecycle: Prepare, feature branches, SDD dispatch, evidence-backed acceptance, Strict Review-Once, PR delivery, Workflow Close Out, Done |
| `middle-lead` | `mgr` | Persistent multi-`drt` non-delivery orchestration; no product edits, development rows, Done or merge |
| `direct` | `drt` (one seat) | `drt` leaf runtime + direct single-seat unit entry, zero delegation, without an orchestrating lead (`read-only` / `writable` / `verification`) |

`orche` never edits product branches, writes `store.db` plan rows, executes merges or approves Done (opt-in Owner-delegated PR Merge Sign-Off only, per **`mstar-dispatch-gates`** § Layer 0); it launches leads, co-launched `pm` + `mgr`, or up to three read-only `drt` seats (no nesting).


## Entry contract fields

| Field | Meaning |
|-------|---------|
| `Mode` | `orchestration` \| `lead` \| `middle-lead` \| `direct · read-only` \| `direct · writable` \| `direct · verification` |
| `View` | role id; `none` for Layer 0 entries (`orche`, `mgr`, `pm`, `pm-iteration`) or role-less direct pack |
| `Boot` | chain below (Layer 0 entries) or bounded direct-pack closure |
| `Authority` | lifecycle / non-delivery orchestration / scoped writes / authorized checks / cross-session orchestration |
| `Exit` | lifecycle completion, deliverable, or sub-kind artifact |
| `Escalation` | owning lead when scope exceeds this unit |

### Boot chain

- Lead (`pm`, `pm-iteration`): entry → `mstar-harness-core` → this reference → the owning skill (`skills/pm/SKILL.md` / `skills/pm-iteration/SKILL.md`) and `skills/pm/references/*` on demand; `pm-iteration` keeps `mstar-iteration` / host refs on demand.
- Middle-lead (`mgr`): cold start loads only `skills/mgr/SKILL.md`; `mstar-dispatch-gates` + workload refs on demand (no `mstar-harness-core` cold load).
- Orchestration (`orche`): Layer 0 thin-entry closure — cold start loads only `skills/orche/SKILL.md`; on-demand `references/*`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-prepare`, and `mstar-delivery` only for PR sign-off verification (no task-pack pseudo-zero-dependency; no core/roles/host cold load; escalate lifecycle/auth/role/host needs to `pm`/`mgr`/Owner).
- Direct (`drt`): unchanged dynamic leaf closure; explicit shell/Assignment binding or request shape selects the View; startup loads neither core, this ref, roles nor host.

### Standalone task-pack boot

Registered `pack` rows (bounded direct packs; `orche`, `mgr`, `pm`, `pm-iteration` are non-pack Layer 0 entries): Registry SSOT → **`references/entry-inventory.md` § Entry inventory** (`pack` owns closure; `tracked exception` names dynamic closure in its `SKILL.md`). Load the owning task card (`skill=<name>`, dir name for skill-form packs) plus Closure assets; no core/role/host reference. Escalate lifecycle/auth/role/host needs to `pm`/`pm-iteration`/`mgr`/Owner.

## Naming rule

`amazing-*` direct read-only; `codebase-*` direct writable; `pm`, `pm-iteration`, `mgr`, `drt` Layer 0 skill entries (never slash commands); `orche` Layer 0 orchestration entry (not a standalone pack); `iteration-*` and `orche-with-wish` retired without alias; `grill-me` bundled auxiliary skill.

## Entry inventory

Discovery list → **`references/entry-inventory.md` § Entry inventory**.

## Procedure and exit evidence

- Apply Direct Contract by default: before the first product edit open `mstar-prepare` (`skill://mstar-prepare`) for a Goal Contract + Pre-impl Falsifiers + failing black-box tests; before commit/PR open `mstar-verification` (`skill://mstar-verification`) and run one bounded read-only `verifier` on the `default` model (same-model locking never skips it) → `Review-Once`; no mandatory `store.db` / `plan run` / `sdd workspace` / `pm-acceptance.md`.
- Coordination Ledger is only for `N >= 2` writers, stacked iterations or recovery (ownership/interfaces/merge order/Steering Memos/checkpoints). Only activated leads write lifecycle rows, acceptance, delivery or Done.

## References

| When | Open |
|------|------|
| Direct entry loading closure | **`references/entry-inventory.md`** · [task-pack loading spec](../../../docs/specs/architecture/task-pack-loading.md) |
| Identity × action permission matrix | **`mstar-dispatch-gates`** |
| Lifecycle, state, Done or delivery | **`mstar-harness-core`** |
| Identity, presets or role reference | **`mstar-roles`** |
| Cross-session channel contract | **`orche/references/channel.md`** |
