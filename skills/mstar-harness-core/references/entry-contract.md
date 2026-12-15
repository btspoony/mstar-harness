# Entry contract

`mstar-harness-core` owns this contract, lifecycle, authorization and Done; `mstar-roles` owns identity and presets; the named skill owns the procedure. Every skill-form or command-form entry declares these fields once in `## Entry`.

## Two work modes

| Mode | Owner |
|------|-------|
| `lead` | `project-manager`: orchestration, QC, PM Acceptance, delivery, Done |
| `direct` | one seat completes one bounded unit without an orchestrator |

Direct sub-kinds: **`direct · read-only`** writes no tracked file or state row and returns a report; **`direct · writable`** writes only inside scope, publishes ACs before editing and ends with `AC | Evidence | Result`; **`direct · verification`** runs only authorized environment checks and returns their evidence; **`direct · coordination`** relays bounded messages without writes/lifecycle rows, has one seat, no View, and returns a communication report.

Direct dispatches no second seat and never claims Done. An AC without evidence fails. Multi-plan/iteration, delivery, merge authorization or independent multi-seat review stops the unit: `pm` owns one plan/hotfix; `pm-iteration` owns iteration work.

## Entry contract fields

| Field | Meaning |
|-------|---------|
| `Mode` | `lead` \| `direct · read-only` \| `direct · writable` \| `direct · verification` \| `direct · coordination` |
| `View` | role id; `none` for coordination and for a role-less standalone direct task pack |
| `Boot` | chain below or declared standalone boot |
| `Authority` | full lifecycle / scoped writes / authorized checks / bounded communication |
| `Exit` | lifecycle completion or the direct sub-kind's artifact |
| `Escalation` | lead entry when scope exceeds this unit |

### Boot chain

Lead: entry → `mstar-harness-core` → this reference → `mstar-roles` → `mstar-roles/references/project-manager.md`. Direct uses its capability-selection protocol: explicit shell/Assignment binding wins, otherwise request shape selects the View; startup loads neither core, this reference, roles nor host. `mstar-roles` receives the resolved View and selects identity/presets, never Mode/View/Boot.

### Standalone task-pack boot

Only entries listed in **`references/entry-inventory.md` § Entry inventory** may use it, and the inventory's `Closure` column is the registry: a `pack` row owns the closure, a `tracked exception` row is a dynamic closure whose owning skill's `SKILL.md` names the asset its closure is selected from, and no other list of packs exists. Load one owning task card plus the assets its Closure selects; a command router points at the card, while a skill-form pack's skill file is the card. Closure names it as `skill=<name>`; for a command-form pack the router's declaration is authoritative, and for a skill-form pack the directory name and closure owner must match; other paths are relative to that root. Load no core, role/View or host reference. Lifecycle, authorization, role, preset or host needs stop and hand off to the lead entry; the pack never widens boot or changes Mode/View/Authority/Exit/Escalation. Grammar, budgets and the gate codes are in [the task-pack spec](../../../docs/specs/architecture/task-pack-loading.md); `lintTaskPacks`, `lintShippedSkillGraph` and `lintLoadOrder(skillTexts, registeredPacks)` enforce them.

## Naming rule

`amazing-*`: direct commands, no repository writes; `codebase-*`: direct commands, repository writes; `pm`, `pm-iteration` and `drt`: skill entries, never slash commands; `iteration-*` is retired without alias.

## Entry inventory

The discovery list → **`references/entry-inventory.md` § Entry inventory**; each entry's `## Entry` block owns its Mode and View.

## Procedure and exit evidence

Resolve Mode/View from `## Entry`, honoring explicit binding before request-shape inference, then follow the direct protocol, standalone boot or lead chain. Lead enters the core delivery loop. Direct executes one bounded unit and publishes its named artifact; verification evidence states each authorized check's exact command, range and result. Direct creates no plan/workflow row, Done, QC tri-review, PM Acceptance or PR delivery chain.

## References

| When | Open |
|------|------|
| Loading closure of a direct entry | **`references/entry-inventory.md`** · [task-pack loading spec](../../../docs/specs/architecture/task-pack-loading.md) |
| Lifecycle, state, Done or delivery | **`mstar-harness-core`** |
| Identity, presets or role reference | **`mstar-roles`** |
| Lead phase gate or dispatch/seat ownership | **`mstar-phase-gates`** · **`mstar-dispatch-gates`** |
