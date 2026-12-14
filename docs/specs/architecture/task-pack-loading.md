# Architecture: standalone task-pack loading

## Scope

This page describes the current standalone direct-entry task-pack contract and its registered `/amazing-wish` instance: router and task-card ownership, closure declaration, optional-reference triggers, excluded startup loads, and handoff behavior. It covers one shipped pack, not a repository-wide migration or a token-efficacy result.

## Current state

### Registry

`skills/mstar-harness-core/references/entry-inventory.md` § Entry inventory is the one registry. Its `Closure` column holds `lead` (lifecycle entry, no pack), `pack` (a bounded direct task pack that declares its own `Closure:` line), `tracked exception` (a dynamic closure whose declared source is `mstar-roles/references/capability-declarations.json`) or, transiently until Tasks 2–3 migrate them, `drt`. A command-form pack declares its closure in `commands/<name>.md`; a skill-form pack declares it in `skills/<name>/SKILL.md`. No other file lists packs: `lintLoadOrder(skillTexts, registeredPacks)` receives the skill names derived from the registry, and `registeredPackSkills(skillsRoot)` is the only reader.

### Pack structure

A task pack separates the model-visible entry from the procedure and variant detail:

| Part | Responsibility | Bound |
| --- | --- | --- |
| Entry router | Trigger, Mode/View/Exit, authority, escalation, and one closure instruction. | At most 1,024 bytes. |
| Task card | Identity lock, method, decision rules, required report shape, and constraints needed before an action. | At most 3,072 bytes. |
| Optional reference | Detail opened only by a declared closure trigger. | At most 4,096 bytes each. |

The pack's design targets are a normal closure of at most four files and 12,288 bytes, and an unconditional closure of only the router and task card, at most two files and 4,096 bytes. These are authoring and review targets, not aggregate guarantees produced by the mechanical budget gate.

### Mechanical size guard

`scripts/skill-budgets.manifest.json` is a mechanical **per-file line ceiling** for shipped skill Markdown. Guard 9 counts lines; it does not measure UTF-8 bytes, the command router, the number of files in a closure, or aggregate pack size. The task card and optional references have manifest entries; `commands/amazing-wish.md` does not. Consequently, the byte targets and four-file aggregate above require explicit review and closure evidence rather than being inferred from a green line-budget check.

### Closure contract

The compact machine-readable `Closure:` line is the sole authoritative loading instruction in the router and task card. It is one backticked line of semicolon-separated `key=value` segments, parsed by `parseClosure` in `packages/engine/src/domains/lint/task-packs.ts`:

| Segment | Rule |
| --- | --- |
| `skill=<name>` | Exactly one, first; the owning skill directory, which must own the pack. |
| `unconditional=<path>` | Exactly one: the task card, relative to the skill root. A skill-form pack uses `SKILL.md`. |
| `excluded=<n>+<n>` | Exactly `mstar-harness-core+mstar-roles+mstar-host`, in that order. |
| `memory=relevant-only` | Optional, once; host-owned orchestrator memory read on demand — not a repo file and not counted. Allowed only for a `direct · coordination` pack. |
| `<relpath>=<token>[+<token>]` | Triggered reference; tokens `[a-z0-9-]+`; one token opens exactly one reference in a pack. |
| anything else | `taskpack.closure.malformed`. |

No separate Boot chain or prose load instruction may bypass this declaration. Closure checks traverse reached optional leaves and reject outgoing loads outside the declared contract, and every declared path stays inside `skill=`.

### Budgets and gate codes

Budgets are UTF-8 bytes (`Buffer.byteLength`), exported as `CLOSURE_LIMITS`: router ≤ 1,024; task card ≤ 3,072; each reference ≤ 4,096; unconditional closure (router + card) ≤ 2 files and ≤ 4,096 bytes; every scenario closure (router + card + the references one trigger token opens) ≤ 4 files and ≤ 12,288 bytes. `lintTaskPacks` is pure over texts (`inventory`, `commands`, `skills`, `files`) and reports:

- `taskpack.inventory.missing|stale|duplicate|malformed` — a Closure-bearing file without a `pack` row, a `pack` row without its declaration, two rows or two closure lines (including a card copy that differs from its router), an unknown `Closure` value;
- `taskpack.closure.malformed|excluded-set|memory-mode|cross-skill` — the grammar, the fixed excluded set, memory outside `direct · coordination`, a path resolving outside `skill=`;
- `taskpack.card.constraint` — the card carries its Mode's critical tokens before its procedure (`direct · read-only`: `read-only`; `direct · writable`: `dry-run` and `before the first edit`; `direct · verification`: `authorized`; `direct · coordination`: `Communication only`) and an escalation naming `pm` or `/iteration-start`;
- `taskpack.budget.router|card|reference|files|bytes` — the ceilings above;
- `taskpack.exception.source` — a `tracked exception` row whose skill does not name `capability-declarations.json` as its dynamic closure source.

### Shipped graph edge rule

`lintShippedSkillGraph` nodes are skill directories and command routers; edges are unconditional loads only:

- a skill's Load Order / First action section (`extractLoadOrderSection`): each `Read \`<skill>\` first` mention is one edge;
- a command router's `Boot:` chain, or a Closure-bearing router's `skill=` owner.

Also-Read tables, `→` pointers, "Optional by action" lists, `excluded=` segments and escalation/handoff prose are on-demand or handoff text and create no edge, so the shipped corpus's on-demand cross-references stay legal. A cycle is reported as `graph.cycle` with its path.

### Registered packs

`/amazing-wish` and `orche` are registered `pack` rows; `drt` is the tracked exception. Tasks 2–3 migrate the remaining direct command rows. `/amazing-wish` is a command-form pack whose card is `skills/mstar-wish/SKILL.md`; `orche` is a skill-form pack whose own `SKILL.md` is the card, with its communication report in `references/report.md` behind the `report` token.

#### `/amazing-wish`

`commands/amazing-wish.md` is the router. It declares `direct · read-only`, View `none`, and Exit `report`; its target is `skill=mstar-wish`.

`skills/mstar-wish/SKILL.md` is the unconditional task card. It carries compact identity and no-second-seat metadata, the eight-step wish method, the delusional/ambitious/conservative comparison, the falsification package, the read-only stop, and the required report sections.

The pack declares two optional references:

| Reference | Trigger tokens |
| --- | --- |
| `skills/mstar-wish/references/command-entries/amazing-wish.md` | `empty`, `constrained`, `past-read-only` |
| `skills/mstar-wish/references/wish-prompt.md` | `user-requested-reusable-prompt`, `cross-product-comparison` |

`past-read-only` opens the command-entry reference before stopping and handing off. `cross-product-comparison` means comparing two products on one shape; comparing one product's approaches remains ordinary report work. Optional leaves do not route to sibling optional references.

### Standalone startup boundary

The registered pack excludes `mstar-harness-core`, `mstar-roles`, and `mstar-host` from its unconditional startup. Lifecycle, authorization, role, or host needs are an escalation: the session stops and hands off to the `pm` skill or `/iteration-start` rather than loading those dependencies inside the pack.

This exception is limited to the registered owning skill and matching closure target. The load-order lint requires the explicit standalone marker, matching `skill=mstar-wish` target, excluded core, and stop-and-handoff declaration. Another skill copying the marker or closure shape is refused. A pack that names an excluded dependency outside its `excluded=` list contradicts the handoff and is refused.

### Evidence boundary

The shipped pack's static file and byte measurements establish closure size only. They do not prove model routing, model-visible bytes, token savings, or installed-host behavior. Token efficacy requires the separate same-configuration measurement contract in [skill evaluation measurement](../tooling/skill-eval-measurement.md).

The task-pack direction and its rejected alternatives are recorded in [the zero-ceremony ADR](../../adr/proposed/architecture/2026-12-06-zero-ceremony-intent-kernel.md). That decision remains proposed because the broader kernel migration and token gate are not complete.

## Invariants

- The router and task card are the only unconditional files.
- `Closure:` is the sole loading instruction; no Boot chain or prose bypass exists.
- Every optional reference opens only on its declared trigger tokens.
- Critical read-only, evidence, permission, and destructive-effect constraints stay in the task card before the action they govern.
- Installed hosts resolve the task card by skill name, not a repository-relative source path.
- The standalone exception is registered and lint-enforced; copying its shape does not grant the exception.
- Excluded lifecycle, role, and host dependencies are not loaded inside the pack; escalation stops and hands off.
- Static closure measurements are never represented as token proof.

## Where it lives

| Concern | Location |
| --- | --- |
| `/amazing-wish` router | `commands/amazing-wish.md` |
| Task card and method | `skills/mstar-wish/SKILL.md` |
| Argument/read-only/escalation detail | `skills/mstar-wish/references/command-entries/amazing-wish.md` |
| Reusable prompt detail | `skills/mstar-wish/references/wish-prompt.md` |
| Per-skill line budgets | `scripts/skill-budgets.manifest.json` |
| Registry, grammar, budgets, graph gates | `packages/engine/src/domains/lint/task-packs.ts` |
| Closure graph and scenario checks | `scripts/skill-eval/wish-contract.test.ts`, `scripts/skill-eval/closure.test.ts` |
| Shipped registry/budget/graph evidence | `scripts/skill-eval/direct-packs.test.ts`, `packages/engine/test/task-packs.test.ts` |
| Standalone load-order registration and checks | `packages/engine/src/domains/lint/roles.ts`, `packages/engine/test/roles.test.ts` |
| Authoritative entry/loading contract | `skills/mstar-harness-core/references/entry-contract.md`, `skills/mstar-harness-core/SKILL.md`, `skills/mstar-roles/SKILL.md` |

## Change obligations

- A changed router, task-card, reference, trigger, byte target, or unconditional file set updates this page and the shipped closure declarations in the same change. A skill Markdown line-ceiling change also updates the budget manifest; passing that manifest does not prove the byte or aggregate targets.
- A new standalone pack requires explicit registration in the entry inventory and load-order lint together with its spec and tests; copying `/amazing-wish` markup is not registration.
- `orche`'s card moves detail to `references/report.md`, so Evidence, review and workflow obligations live in exactly one shipped page; a new page needs a `References` row and its Closure token.
- A changed excluded dependency or handoff order updates the router, task card, command-entry reference, and this page in the same change.
- A changed optional-reference trigger updates the closure grammar and scenario coverage in the same change.
- A token-efficacy claim must cite same-configuration runtime evidence; updating static byte counts alone does not satisfy that obligation.
