# Entry contract

`mstar-harness-core` owns this contract, lifecycle, authorization and Done; `mstar-roles` owns identity and presets; `mstar-dispatch-gates` owns the four-identity permission matrix; the named skill owns the procedure. Every skill-form or command-form entry declares these fields once in `## Entry`.

## Four work modes and the four execution identities

| Mode | Owner | Scope |
|------|-------|-------|
| `orchestration` | `orche` | Top-level cross-session orchestration: faces the Owner, launches/patrols `pm` / `mgr` / `drt` sessions (including parallel `pm` tracks in isolated sibling worktrees and co-launched `mgr` sidecars per `orche/references/dispatch.md`), aggregates progress/evidence, steers on confirmed drift and relays bounded messages; no product branches, `store.db` plan rows, Done, merge execution or PM Acceptance (PR Merge Sign-Off is opt-in Owner-delegated only per `mstar-dispatch-gates`) |
| `lead` | `project-manager` via `pm` / `pm-iteration` | Delivery lifecycle only: Prepare, Goal Contract, feature branches, SDD implementation dispatch, QC, PM Acceptance, PR delivery, Workflow Close Out, Done |
| `middle-lead` | `mgr` | Persistent multi-`drt` non-delivery orchestration: async shadow verification, multi-seat codebase/PR audits, multi-scenario E2E, cross-repo research; no product feature-branch edits, development execution rows, Done or merge |
| `direct` | one seat | One bounded unit without an orchestrator: read-only, writable or verification |

`orche` is the top-level cross-session identity (`orchestration`): it faces the Owner, launches middle-layer leads (`pm` / `mgr`) or standalone `drt` over the channel, patrols read-only, aggregates progress/evidence, steers on confirmed drift and relays bounded messages; it never edits product branches, writes `store.db` plan rows, executes merges or approves Done, and may issue PR Merge Sign-Off only under recorded opt-in Owner delegation (`orche/references/wish-handoff.md`). Identity × action permissions → **`mstar-dispatch-gates`** § Layer 0.

Direct sub-kinds: **`direct · read-only`** writes no tracked file or state row and returns a report; **`direct · writable`** writes only inside scope, publishes ACs before editing and ends with `AC | Evidence | Result`; **`direct · verification`** runs only authorized environment checks and returns their evidence.

An orchestration entry (`orchestration`) owns cross-session launches over the channel only as its Layer 0 matrix row permits — a lead, co-launched `pm` + `mgr` sidecar, or a lightweight read-only fan-out of at most three `drt` seats — and never performs product work, merge execution, or nested orchestration; opt-in Owner-delegated PR Merge Sign-Off is governed by **`mstar-dispatch-gates`** § Layer 0.

A direct leaf entry (`read-only` / `writable` / `verification`) executes one bounded unit in its session and dispatches no second seat. No direct or orchestration entry claims Done. An AC without evidence fails. Delivery lifecycle, merge authorization, Done or independent multi-seat delivery review stops a leaf unit: `pm` owns one plan/hotfix; `pm-iteration` owns iteration work; persistent non-delivery orchestration belongs to `mgr`.

## Entry contract fields

| Field | Meaning |
|-------|---------|
| `Mode` | `orchestration` \| `lead` \| `middle-lead` \| `direct · read-only` \| `direct · writable` \| `direct · verification` |
| `View` | role id; `none` for `mgr`, orchestration and a role-less standalone direct task pack |
| `Boot` | chain below or declared standalone boot |
| `Authority` | full delivery lifecycle / bounded non-delivery orchestration / scoped writes / authorized checks / top-level cross-session orchestration |
| `Exit` | lifecycle completion, non-delivery deliverable, or the direct sub-kind's artifact |
| `Escalation` | owning lead when scope exceeds this unit |

### Boot chain

- Lead (`pm`, `pm-iteration`): entry → `mstar-harness-core` → this reference → `mstar-roles` → `mstar-roles/references/project-manager.md`.
- Middle-lead (`mgr`): entry → `mstar-harness-core` → this reference → `mstar-dispatch-gates` → its workload reference; cross-session mechanics → `orche/references/channel.md`.
- Direct: capability selection — explicit shell/Assignment binding wins, otherwise request shape selects the View; startup loads neither core, this reference, roles nor host. `mstar-roles` receives the resolved View and selects identity/presets, never Mode/View/Boot.
- Orchestration (`orche`): standalone task pack closure only; it never loads core, roles or host in-pack. A request needing lifecycle, authorization, role or host semantics stops and hands off to the owning lead.

### Standalone task-pack boot

Only entries listed in **`references/entry-inventory.md` § Entry inventory** may use it, and the inventory's `Closure` column is the registry: a `pack` row owns the closure, a `tracked exception` row is a dynamic closure whose owning skill's `SKILL.md` names the asset its closure is selected from, and no other list of packs exists. Load one owning task card plus the assets its Closure selects; a command router points at the card, while a skill-form pack's skill file is the card. Closure names it as `skill=<name>`; for a command-form pack the router's declaration is authoritative, and for a skill-form pack the directory name and closure owner must match; other paths are relative to that root. Load no core, role/View or host reference. Lifecycle, authorization, role or host needs are an escalation: stop and hand off to `pm`, `pm-iteration`, `mgr` or the Owner.

## Naming rule

`amazing-*`: direct commands, no repository writes; `codebase-*`: direct commands, repository writes; `pm`, `pm-iteration`, `mgr` and `drt`: skill entries, never slash commands; `orche`: skill-form standalone orchestration pack; `iteration-*` and `orche-with-wish` are retired without alias (`orche` owns the `wish`/`handoff` workflow); `grill-me` is a bundled auxiliary skill, not an entry.

## Entry inventory

The discovery list → **`references/entry-inventory.md` § Entry inventory**; each entry's `## Entry` block owns its Mode and View.

## Procedure and exit evidence

Resolve Mode/View from `## Entry`, honoring explicit binding before request-shape inference, then follow the direct protocol, standalone boot, middle-lead workflow, orchestration protocol or lead chain. Lead enters the core delivery loop. Middle-lead dispatches bounded `drt` seats and publishes its consolidated deliverable/digest. Orchestration launches/patrols/aggregates sessions over the channel and returns an orchestration report. Direct executes one bounded unit and publishes its named artifact; verification evidence states each authorized check's exact command, range and result. Orchestration, direct and middle-lead create no development plan/workflow row, Done, QC dual-review, PM Acceptance or PR delivery chain.

## References

| When | Open |
|------|------|
| Loading closure of a direct entry | **`references/entry-inventory.md`** · [task-pack loading spec](../../../docs/specs/architecture/task-pack-loading.md) |
| Identity × action permission matrix | **`mstar-dispatch-gates`** |
| Lifecycle, state, Done or delivery | **`mstar-harness-core`** |
| Identity, presets or role reference | **`mstar-roles`** |
| Cross-session channel contract | **`orche/references/channel.md`** |
