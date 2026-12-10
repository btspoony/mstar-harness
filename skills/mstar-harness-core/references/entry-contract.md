# Entry contract

Every Morning Star entry — skill-form (`pm`, `drt`, `orche`) or command-form (`/iteration-*`, `/amazing-*`, `/codebase-*`) — declares the same contract. `mstar-harness-core` is its single authority: this reference holds the contract itself, core's `## Entry contract` section points here, lifecycle and Done ownership stay in core, role selection stays with `mstar-roles`, and each procedure with the owning method skill the entry names.

## Load order

Follow the Boot chain below, or the standalone task-pack boot when the entry is registered as one; resolve Mode, View, Authority and Exit before any work starts. When `mstar-harness-core` is loaded it is read first and stays the conflict authority.

## Two work modes

| Mode | Owner | Entries |
|------|-------|---------|
| `lead` | `project-manager` owns orchestration: state machine, QC, PM Acceptance, delivery chain, Done | `pm` skill, `/iteration-start`, `/iteration-drive`, `/iteration-loop` |
| `direct` | no orchestrator — one seat completes one bounded unit and ends | `drt` and `orche` skills and the direct commands in the inventory below |

Direct sub-kinds and their authority: **`direct · read-only`** writes no tracked file and no store/state row, so the report is the deliverable; **`direct · writable`** writes tracked files only inside the declared scope, publishing the AC list before the first edit and an `AC | Evidence | Result` table at the end; **`direct · verification`** runs only explicitly authorized environment checks and delivers their evidence report; **`direct · coordination`** relays bounded messages between agent sessions only — no tracked write, no lifecycle or store row, one seat with no View — and delivers its communication report.

A direct entry dispatches no second role seat: when the request needs multi-plan or iteration work, the delivery chain, merge authorization, or independent multi-seat review, the session stops and names the lead entry to use instead.

## Entry contract fields

| Field | Meaning |
|-------|---------|
| `Mode` | `lead` \| `direct · read-only` \| `direct · writable` \| `direct · verification` \| `direct · coordination` |
| `View` | The session perspective (role id); `none` for `direct · coordination`, whose one seat routes no role |
| `Boot` | The canonical ordered chain below, or the declared standalone task-pack boot for a registered standalone entry; every other field is read in that order |
| `Authority` | What the unit may do: full lifecycle (lead) / tracked writes inside scope / authorized environment checks only / bounded communication without tracked writes or lifecycle rows |
| `Exit` | Lifecycle completion for `lead`; a report, an AC evidence report, a verification report or a communication report for `direct` |
| `Escalation` | The lead entry named instead when the request exceeds this entry |

Every entry declares these fields once — skill-form `## Entry` block or command-form `## Entry` block — and does not restate this mode table, the naming rule, or the exit template.

### Boot chain

`Boot` is the canonical chain — lead: entry → `mstar-harness-core` → this reference → `mstar-roles` → PM reference (`mstar-roles/references/project-manager.md`). A direct entry instead follows its own capability-selection protocol: an explicit shell or Assignment binding wins; otherwise the request shape selects the View. Direct startup never loads `mstar-harness-core`, this reference, `mstar-roles` or the host reference. A registered standalone task pack uses only its declared bounded boot. `mstar-roles` is only the lead role-selection step: it receives the already-resolved View and owns role identity plus preset selection, never Mode/View/Boot.

### Standalone task-pack boot

A registered standalone direct entry — `/amazing-wish` is the first — declares its own bounded boot instead: one owning task card plus the assets its Closure line selects, and nothing else for a normal unit. A command-form router points at that card; a skill-form pack's skill file is the card and loads once, so a pack declares no second entry asset. The Closure line names that skill as `skill=<name>` and every other Closure path is relative to that skill root, so the entry resolves its card without a repository layout.

`orche`, the only registered coordination pack, selects one further asset through that same Closure: the single host communication page its card's host signal selects, so it gets a channel before it can address anyone. That page is the pack's own asset under its skill root, not the `mstar-host` reference, and it carries no lifecycle, role, preset or project context into the unit. Beyond its card and the assets its Closure selects, a pack never preloads `mstar-harness-core`, this reference, `mstar-roles`, the View reference or the host reference; a unit that needs lifecycle, authorization, role, preset or host semantics is an escalation — it stops and hands off to the lead entry, and the pack never widens its own boot. Only entries marked standalone in § Entry inventory may declare it, and it never changes Mode, View, Authority or Exit: the task card carries the View identity as metadata, and the entry keeps its exit artifact, escalation and authority. `mstar-harness-core` stays the conflict authority whenever it is loaded.

## Naming rule

`amazing-*` is a direct entry without repository writes (read-only or verification); `codebase-*` is a direct entry with repository writes; `iteration-*` is the lead iteration lifecycle; `pm` is the lead skill entry and `drt` is the routed direct skill entry — a skill, never a slash command.

## Entry inventory

| Entry | Mode | View |
|-------|------|------|
| `pm` skill | `lead` | `project-manager` |
| `/iteration-start`, `/iteration-drive`, `/iteration-loop` | `lead` | `project-manager` |
| `drt` skill | `direct`, routed by explicit binding or request shape | the explicitly bound View, otherwise the View its routing table selects |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` |
| `/amazing-wish` (standalone task pack) | `direct · read-only` | `product-manager` |
| `orche` skill (standalone task pack) | `direct · coordination` | `none` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` |

## Procedure

1. Resolve Mode and View from the entry's own `## Entry` block. An explicit shell or Assignment binding wins; only an unbound routed direct entry infers its View from request shape. A direct entry follows its capability-selection protocol, a standalone task pack follows its declared bounded boot, and a lead entry loads the canonical chain in order.
2. `lead` → hand over to the core delivery loop; nothing further here applies.
3. `direct · writable` → publish the AC list (observable, checkable items) before the first edit, work inside the declared scope, then publish the `AC | Evidence | Result` table.
4. `direct · read-only` and `direct · verification` → do the bounded unit and publish the report.
5. `direct · coordination` → relay the bounded communication through the active host channel and publish the communication report; no tracked write, lifecycle row or second role seat is permitted.

A direct entry exits with that artifact and nothing else: no plan file, no workflow or plan row, no Done, no QC tri-review, no PM Acceptance, no PR delivery chain. Work outside the declared scope stops there and names the lead entry instead — `pm` for a single plan or hotfix under PM ownership, `/iteration-start` for multi-plan or iteration work.

## Exit evidence

The deliverable is the artifact the Mode names: the read-only report; the `AC | Evidence | Result` table where every row maps an AC to a check the session actually ran; or the verification evidence report stating the exact command, range and result of each authorized check. A direct unit never claims Done, and an AC row without its evidence is a failed row.

## References

| When | Open |
|------|------|
| Lifecycle, state machine, Done ownership or the delivery chain is at issue | **`mstar-harness-core`** |
| Role identity, preset selection or a per-role reference file is needed | **`mstar-roles`** |
| A `lead` entry is at a phase gate, or dispatch/seat ownership is in question | **`mstar-phase-gates`** · **`mstar-dispatch-gates`** |
