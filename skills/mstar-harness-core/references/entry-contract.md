# Entry contract

Every Morning Star entry — skill-form (`pm`, `drt`) or command-form (`/iteration-*`, `/amazing-*`, `/codebase-*`) — declares the same contract. `mstar-harness-core` is its single authority: this reference holds the contract itself, core's `## Entry contract` section points here, lifecycle and Done ownership stay in core, role selection stays with `mstar-roles`, and each procedure with the owning method skill the entry names.

## Load order

Follow the lead Boot chain below, the direct protocol for a direct entry, or the standalone task-pack boot when the entry is registered as one; resolve Mode, View, Authority and Exit before any work starts. When `mstar-harness-core` is loaded it is read first and stays the conflict authority.

## Two work modes

| Mode | Owner | Entries |
|------|-------|---------|
| `lead` | `project-manager` owns orchestration: state machine, QC, PM Acceptance, delivery chain, Done | `pm` skill, `/iteration-start`, `/iteration-drive`, `/iteration-loop` |
| `direct` | no orchestrator — one View completes one bounded unit and ends | `drt` skill and the direct commands in the inventory below |

Direct sub-kinds and their authority: **`direct · read-only`** writes no tracked file and no store/state row, so the report is the deliverable; **`direct · writable`** writes tracked files only inside the declared scope, publishing the AC list before the first edit and an `AC | Evidence | Result` table at the end; **`direct · verification`** runs only explicitly authorized environment checks and delivers their evidence report. A fourth sub-kind, **`direct · coordination`** (relay bounded messages between agent sessions only), is proposed for the `orche` pack in `docs/adr/proposed/architecture/2026-12-09-orche-communication-entry.md`; it is not shipped, so no entry declares it.

A direct entry dispatches no second role seat: when the request needs multi-plan or iteration work, the delivery chain, merge authorization, or independent multi-seat review, the session stops and names the lead entry to use instead.

## Entry contract fields

| Field | Meaning |
|-------|---------|
| `Mode` | `lead` \| `direct · read-only` \| `direct · writable` \| `direct · verification` (`direct · coordination` is reserved for the proposed `orche` pack) |
| `View` | The session perspective (role id); `none` only for the proposed `direct · coordination` sub-kind, which routes no role |
| `Boot` | The canonical ordered chain below, or the declared standalone task-pack boot for a registered standalone entry; every other field is read in that order |
| `Authority` | What the unit may do: full lifecycle (lead) / tracked writes inside scope / authorized environment checks only |
| `Exit` | Lifecycle completion for `lead`; a report, an AC evidence report, or a verification report for `direct` |
| `Escalation` | The lead entry named instead when the request exceeds this entry |

Every entry declares these fields once — skill-form `## Entry` block or command-form `## Entry` block — and does not restate this mode table, the naming rule, or the exit template.

### Boot chain

`Boot` is the canonical chain — lead: entry → `mstar-harness-core` → this reference → `mstar-roles` → PM reference (`mstar-roles/references/project-manager.md`); direct: entry → role binding (an explicit binding wins, otherwise request inference) → capability selection and validation → one bounded unit. A direct startup never loads this reference, `mstar-harness-core`, `mstar-roles` or the host reference; its compact Mode/Authority/Exit boundary and role identity come from the entry and the selected closure. `mstar-roles` is only the role-selection step for a lead entry: it receives the already-resolved View and owns role identity plus preset selection, never Mode/View/Boot.

### Standalone task-pack boot

A registered standalone direct entry — `/amazing-wish` is the first — declares its own bounded boot instead: the entry file → the owning method skill's task card, and nothing else for a normal unit. The Closure line names that skill as `skill=<name>` and every other Closure path is relative to that skill root, so the entry resolves its card without a repository layout.

`orche` (`/orche`) is a **proposed** coordination pack, not shipped or registered: its decision record is `docs/adr/proposed/architecture/2026-12-09-orche-communication-entry.md`, and no `skills/orche` root or `commands/orche.md` exists. Once accepted, it would add one startup asset beyond that pair: the single host communication page its card's host signal selects, so it gets a channel before it can address anyone. That page is the pack's own asset under its skill root, not the `mstar-host` reference, and it carries no lifecycle, role, preset or project context into the unit. It never preloads `mstar-harness-core`, this reference, `mstar-roles`, the View reference or the host reference; a unit that needs lifecycle, authorization, role, preset or host semantics is an escalation — it stops and hands off to the lead entry, and the pack never widens its own boot. Only entries marked standalone in § Entry inventory may declare it, and it never changes Mode, View, Authority or Exit: the task card carries the View identity as metadata, and the entry keeps its exit artifact, escalation and authority. `mstar-harness-core` stays the conflict authority whenever it is loaded.

## Naming rule

`amazing-*` is a direct entry without repository writes (read-only or verification); `codebase-*` is a direct entry with repository writes; `iteration-*` is the lead iteration lifecycle; `pm` is the lead skill entry and `drt` is the direct skill entry — a skill, never a slash command.

## Entry inventory

| Entry | Mode | View |
|-------|------|------|
| `pm` skill | `lead` | `project-manager` |
| `/iteration-start`, `/iteration-drive`, `/iteration-loop` | `lead` | `project-manager` |
| `drt` skill | `direct`, explicit role binding or request inference | the resolved role |
| `/amazing-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-test-audit` | `direct · read-only` | `code-reviewer` |
| `/amazing-pr-review` | `direct · read-only` | `code-reviewer` |
| `/amazing-wish` (standalone task pack) | `direct · read-only` | `product-manager` |
| `/amazing-e2e-check` | `direct · verification` | `ops-engineer` |
| `/codebase-comment-cleanup` | `direct · writable` | `fullstack-dev` |
| `/codebase-arch-governance` | `direct · writable` | `fullstack-dev` |
| `/codebase-skills-improve` | `direct · writable` | `prompt-engineer` |

## Procedure

1. Resolve Mode and View from the entry's own `## Entry` block. A direct entry follows the direct protocol (role binding, capability selection and validation, one bounded unit); a lead entry follows the canonical chain; a registered standalone task pack follows its bounded chain.
2. `lead` → hand over to the core delivery loop; nothing further here applies.
3. `direct · writable` → publish the AC list (observable, checkable items) before the first edit, work inside the declared scope, then publish the `AC | Evidence | Result` table.
4. `direct · read-only` and `direct · verification` → do the bounded unit and publish the report.

A direct entry exits with that artifact and nothing else: no plan file, no workflow or plan row, no Done, no QC tri-review, no PM Acceptance, no PR delivery chain. Work outside the declared scope stops there and names the lead entry instead — `pm` for a single plan or hotfix under PM ownership, `/iteration-start` for multi-plan or iteration work.

## Exit evidence

The deliverable is the artifact the Mode names: the read-only report; the `AC | Evidence | Result` table where every row maps an AC to a check the session actually ran; or the verification evidence report stating the exact command, range and result of each authorized check. A direct unit never claims Done, and an AC row without its evidence is a failed row.

## References

| When | Open |
|------|------|
| Lifecycle, state machine, Done ownership or the delivery chain is at issue | **`mstar-harness-core`** |
| Role identity, preset selection or a per-role reference file is needed | **`mstar-roles`** |
| A `lead` entry is at a phase gate, or dispatch/seat ownership is in question | **`mstar-phase-gates`** · **`mstar-dispatch-gates`** |
