# Architecture: standalone task-pack loading

## Scope

This page describes the current standalone direct-entry task-pack contract and its registered `/amazing-wish` instance: router and task-card ownership, closure declaration, optional-reference triggers, excluded startup loads, and handoff behavior. It covers one shipped pack, not a repository-wide migration or a token-efficacy result.

## Current state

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

The compact machine-readable `Closure:` line is the sole authoritative loading instruction in the router and task card. It names:

- the owning skill target as `skill=<name>`, resolvable by installed hosts without a source-layout assumption;
- the unconditional task card;
- explicitly excluded startup dependencies;
- each optional reference and the exact scenario tokens that open it.

No separate Boot chain or prose load instruction may bypass this declaration. Closure checks traverse reached optional leaves and reject outgoing loads outside the declared contract.

### Registered `/amazing-wish` pack

`commands/amazing-wish.md` is the router. It declares `direct · read-only`, View `product-manager`, and Exit `report`; its target is `skill=mstar-wish`.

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
| Closure graph and scenario checks | `scripts/skill-eval/wish-contract.test.ts`, `scripts/skill-eval/closure.test.ts` |
| Standalone load-order registration and checks | `packages/engine/src/domains/lint/roles.ts`, `packages/engine/test/roles.test.ts` |
| Authoritative entry/loading contract | `skills/mstar-harness-core/references/entry-contract.md`, `skills/mstar-harness-core/SKILL.md`, `skills/mstar-roles/SKILL.md` |

## Change obligations

- A changed router, task-card, reference, trigger, byte target, or unconditional file set updates this page and the shipped closure declarations in the same change. A skill Markdown line-ceiling change also updates the budget manifest; passing that manifest does not prove the byte or aggregate targets.
- A new standalone pack requires explicit registration in the entry inventory and load-order lint together with its spec and tests; copying `/amazing-wish` markup is not registration.
- A changed excluded dependency or handoff order updates the router, task card, command-entry reference, and this page in the same change.
- A changed optional-reference trigger updates the closure grammar and scenario coverage in the same change.
- A token-efficacy claim must cite same-configuration runtime evidence; updating static byte counts alone does not satisfy that obligation.
