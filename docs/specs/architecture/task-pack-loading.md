# Architecture: standalone task-pack loading

## Scope

This page describes the current standalone direct-entry task-pack contract and its registered packs: router and task-card ownership, closure declaration, optional-reference triggers, excluded startup loads, and handoff behavior. It does not claim a token-efficacy result. Layer 0 entries (`orche`, `mgr`, `pm`, `pm-iteration`) are non-pack thin entries and are not task packs.

## Current state

### Registry

`skills/mstar-harness-core/references/entry-inventory.md` § Entry inventory is the one registry. Its `Closure` column holds `lead` (non-pack Layer 0 thin entry: `orche`, `mgr`, `pm`, `pm-iteration`), `pack` (a bounded direct task pack that declares its own `Closure:` line) or `tracked exception` (a dynamic closure whose owning skill's `SKILL.md` names `mstar-roles/references/capability-declarations.json` as its source; the row carries no source). Every direct row is therefore a bounded pack or a tracked exception; a direct row carrying any other value is `taskpack.inventory.untracked`, which is why the retired `drt` value no longer registers an entry. A command-form pack declares its closure in `commands/<name>.md`; a skill-form pack declares it in `skills/<name>/SKILL.md`. No other file lists packs: `lintLoadOrder(skillTexts, registeredPacks)` receives the skill names derived from the registry, and `registeredPackSkills(skillsRoot)` is the only reader.

### Pack structure

A task pack separates the model-visible entry from the procedure and variant detail:

| Part | Responsibility | Bound |
| --- | --- | --- |
| Entry router | Trigger, Mode/View/Exit, authority, escalation, and one closure instruction. | At most 1,024 bytes. |
| Task card | Identity lock, method, decision rules, required report shape, and constraints needed before an action. | At most 3,072 bytes. |
| Optional reference | Detail opened only by a declared closure trigger. | At most 4,096 bytes each. |

The task-pack gates mechanically enforce a normal closure of at most four files and 12,288 bytes, and an unconditional closure of only the router and task card, at most two files and 4,096 bytes. `lintTaskPacks` enforces the per-router, per-card, per-reference, unconditional and per-trigger scenario bounds in UTF-8 bytes and file counts; `lintShippedTaskPacks` runs it over a skills root and also runs the shipped graph gate, so a green production `roles.validate`/roles seam/drift-lint run covers these aggregates.

### Mechanical size guard

`scripts/skill-budgets.manifest.json` is a mechanical **per-file size ceiling** for shipped skill Markdown, enforced by Guard 9 (`scripts/skill-budgets.ts`): each entry bounds `maxLines` (line count), `maxChars` (Unicode code points via `[...text].length`), and line length — defaulting to `DEFAULT_MAX_LINE_CHARS = 600` Unicode code points per line when `maxLineChars` is omitted, with optional legacy `maxLineChars` overrides above `600` that ratchet downward and are protected by Guard 14 (`scripts/drift-lint.ts`). Guard 14 derives bootstrap state directly from `git show <base>:scripts/skill-budgets.ts` (whether the base already defines `DEFAULT_MAX_LINE_CHARS`), so removing legacy overrides never re-opens the one-time bootstrap path. Guard 9 still does not measure UTF-8 bytes, command routers, closure file counts or aggregate pack size. Those byte and aggregate bounds are enforced by the task-pack gates — `lintTaskPacks` for one corpus input and `lintShippedTaskPacks` for a shipped skills root — not by the skill-budget guard. The task card and optional references have manifest entries; `commands/amazing-wish.md` does not.

### Closure contract

The compact machine-readable `Closure:` line is the sole authoritative loading instruction in the router and task card. It is one backticked line of semicolon-separated `key=value` segments, parsed by `parseClosure` in `packages/engine/src/domains/lint/task-packs.ts`:

| Segment | Rule |
| --- | --- |
| `skill=<name>` | Exactly one, first; the owning skill directory. For a command-form pack the router's `skill=<name>` declaration is authoritative (the command name need not match the skill directory); for a skill-form pack the directory name and closure owner must match. |
| `unconditional=<path>` | Exactly one: the task card, relative to the skill root. A skill-form pack uses `SKILL.md`. |
| `excluded=<n>+<n>` | Exactly `mstar-harness-core+mstar-roles+mstar-host`, in that order. |
| `memory=relevant-only` | Legacy parser rule (no shipped `orchestration` pack remains; pending engine removal): optional, once; allowed only for an `orchestration` pack. |
| `<relpath>=<token>[+<token>]` | Triggered reference; tokens `[a-z0-9-]+`; one token opens exactly one reference in a pack. |
| anything else | `taskpack.closure.malformed`. |

No separate Boot chain or prose load instruction may bypass this declaration. The engine gates enforce closure grammar, budgets, card constraints, path containment inside `skill=`, and unconditional skill/router graph edges. Generic outgoing-load rejection inside reached optional leaves is specific to the `/amazing-wish` contract checks in `scripts/skill-eval/wish-contract.ts`; the other packs retain per-pack closure evidence in `scripts/skill-eval/direct-packs.test.ts` rather than a generic engine leaf traversal.

### Budgets and gate codes

Budgets are UTF-8 bytes (`Buffer.byteLength`), exported as `CLOSURE_LIMITS`: router ≤ 1,024; task card ≤ 3,072; each reference ≤ 4,096; unconditional closure (router + card) ≤ 2 files and ≤ 4,096 bytes; every scenario closure (router + card + the references one trigger token opens) ≤ 4 files and ≤ 12,288 bytes. `lintTaskPacks` is pure over texts (`inventory`, `commands`, `skills`, `files`) and reports:

- `taskpack.inventory.missing|stale|duplicate|malformed|untracked` — a Closure-bearing file without a `pack` row, a `pack` row without its declaration, two rows or two closure lines (including a card copy that differs from its router), a `Closure` value outside the registry vocabulary, a direct row that is neither `pack` nor `tracked exception`;
- `taskpack.closure.malformed|excluded-set|memory-mode|cross-skill` — the grammar, the fixed excluded set, `memory=` outside `orchestration` (legacy parser rule; no shipped `orchestration` pack remains), a path resolving outside `skill=`;
- `taskpack.card.constraint` — the card carries its Mode's critical tokens before its procedure (`direct · read-only`: `read-only`; `direct · writable`: `dry-run` and `before the first edit`; `direct · verification`: `authorized`; legacy parser mode `orchestration`: `Cross-session orchestration only`, pending engine removal) and an escalation naming `pm` or `pm-iteration`;
- `taskpack.budget.router|card|reference|files|bytes` — the ceilings above; a scenario overrun reports `taskpack.budget.files` when the file ceiling is exceeded and `taskpack.budget.bytes` for a byte-only overrun, so when both trip the file code wins deterministically;
- `taskpack.exception.source` — a `tracked exception` row whose owning skill's `SKILL.md` does not name `capability-declarations.json` as its dynamic closure source.

### Shipped graph edge rule

`lintShippedSkillGraph` nodes are skill directories and command routers; edges are unconditional loads only:

- a skill's Load Order / First action section (`extractLoadOrderSection`): each `Read \`<skill>\` first` mention is one edge;
- a command router's `Boot:` chain, or a Closure-bearing router's `skill=` owner.

Also-Read tables, `→` pointers, "Optional by action" lists, `excluded=` segments and escalation/handoff prose are on-demand or handoff text and create no edge, so the shipped corpus's on-demand cross-references stay legal. A cycle is reported as `graph.cycle` with its path.

### Registered packs

The registered `pack` rows are `/amazing-wish`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/amazing-audit`, `/amazing-test-audit`, `/amazing-pr-review`, `/amazing-e2e-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, and `/codebase-skills-improve`. `/amazing-wish` is a command-form pack whose card is `skills/mstar-wish/SKILL.md`. `dsh` and `omp` are supported hosts without an `orche` carrier: they reach cross-session work only through external terminal/runtime carriers. `orche-with-wish` is retired with no alias.

`orche` is a Layer 0 thin entry (`orchestration`, View `none`, `Closure: lead` in the inventory), not a registered pack. It declares no `Closure:` line: cold start loads only `skills/orche/SKILL.md`, and its `Load Order` opens `references/{channel,carriers,report,wish-handoff,dispatch,anchor-prepare}.md`, `mstar-dispatch-gates`, `mstar-collaboration`, `mstar-prepare`, and `mstar-delivery` (PR sign-off verification only) on demand. Those references still own the cross-session channel contract (`references/channel.md`, host tokens `host-herdr-core` / `host-herdr` / `host-rex` / `host-orca` / `host-tern` / `host-tmux`), carrier detail, communication report, wish/handoff workflow, dispatch guidance, and Anchor Bundle contract.

`drt` is the one `tracked exception`: its closure is selected at run time from `mstar-roles/references/capability-declarations.json`, so it ships no `Closure:` line and no bounded file set. Its owning `skills/drt/SKILL.md` names that source, checked by `taskpack.exception.source`; the dynamic selection itself is validated by the role-capability asset checks. `orche`, `mgr`, `pm` and `pm-iteration` are non-pack Layer 0 thin entries (`Closure: lead` in the inventory); `orche` and `mgr` never cold-load `mstar-harness-core`. `grill-me`, `bro`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, and `why` are bundled auxiliary skills with no Mode/View/Closure, not runtime entries (see `mstar-harness-core/references/entry-inventory.md`).

The migrated direct commands share one command-form shape: the owning skill (`mstar-man`, `mstar-blast-radius`, `mstar-perf`, `mstar-audit`, `mstar-e2e`, `mstar-coding-behavior`, `mstar-skill-authoring`), `unconditional=references/command-entries/<name>.md`, the fixed excluded set, and one triggered reference per detail page (none for `/amazing-impact-check`). The card is the self-contained direct entry; lead `SKILL.md` bodies and method references stay out of the unconditional closure.

| Pack | Unconditional card | Triggered reference page |
| --- | --- | --- |
| `/amazing-help` | `skills/mstar-man/references/command-entries/amazing-help.md` | `references/troubleshooting.md` (`troubleshoot`) |
| `/amazing-impact-check` | `skills/mstar-blast-radius/references/command-entries/amazing-impact-check.md` | — |
| `/amazing-perf-check` | `skills/mstar-perf/references/command-entries/amazing-perf-check.md` | `references/benchmark-checklist.md` (`vet`), `references/direct/perf-forensics.md` (`forensics`) |
| `/amazing-audit` | `skills/mstar-audit/references/command-entries/amazing-audit.md` | `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/model-fit-audit.md` (`target-model`) |
| `/amazing-test-audit` | `skills/mstar-audit/references/command-entries/amazing-test-audit.md` | `references/direct/codebase-audit.md` (`scope`), `references/direct/finding-format.md` (`report`), `references/direct/test-audit.md` (`method`) |
| `/amazing-pr-review` | `skills/mstar-audit/references/command-entries/amazing-pr-review.md` | `references/direct/finding-format.md` (`report`), `references/direct/pr-review.md` (`method`) |
| `/amazing-e2e-check` | `skills/mstar-e2e/references/command-entries/amazing-e2e-check.md` | `references/direct/verification.md` (`method`), `references/report-template.md` (`report`) |
| `/codebase-comment-cleanup` | `skills/mstar-coding-behavior/references/command-entries/codebase-comment-cleanup.md` | `references/direct/comment-cleanup.md` (`classify`) |
| `/codebase-arch-governance` | `skills/mstar-coding-behavior/references/command-entries/codebase-arch-governance.md` | `references/direct/architecture-governance.md` (`batch`) |
| `/codebase-skills-improve` | `skills/mstar-skill-authoring/references/command-entries/codebase-skills-improve.md` | `references/direct/agent-text-ablation.md` (`method`) |

The scenario rows pin which token opens which page; a token never opens a page from another pack. `/amazing-pr-review`'s card keeps the never-posts-a-GitHub-Review boundary and stops `default`/`deep` requests at the lead route; `/amazing-e2e-check`'s card keeps explicit-scenario authorization before any run. The three writable cards keep `dry-run` as a no-write exit, publish the AC list before the first edit, and forbid issue capture, lifecycle rows, plan files and merges inside the pack — a capture need stops that item and hands off to the lead.

#### `/amazing-wish`

`commands/amazing-wish.md` is the router. It declares `direct · read-only`, View `none`, and Exit `report`; its target is `skill=mstar-wish`.

`skills/mstar-wish/SKILL.md` is the unconditional task card. It carries compact identity and no-second-seat metadata, the eight-step wish method, the delusional/ambitious/conservative comparison, the falsification package, the read-only stop, the next-step handoff route (`orche` `handoff` versus direct `pm`/`pm-iteration`), and the required report sections.

The pack declares two optional references:

| Reference | Trigger tokens |
| --- | --- |
| `skills/mstar-wish/references/command-entries/amazing-wish.md` | `empty`, `constrained`, `past-read-only` |
| `skills/mstar-wish/references/wish-prompt.md` | `user-requested-reusable-prompt`, `cross-product-comparison` |

`past-read-only` opens the command-entry reference before stopping and handing off (`orche` `handoff` for cross-session handoff; `pm` or `pm-iteration` for same-session implementation). `cross-product-comparison` means comparing two products on one shape; comparing one product's approaches remains ordinary report work. Optional leaves do not route to sibling optional references.

### Standalone startup boundary

Each registered pack excludes `mstar-harness-core`, `mstar-roles`, and `mstar-host` from its unconditional startup. Lifecycle, authorization, role, or host needs are an escalation: the session stops and hands off to the `pm` or `pm-iteration` skill rather than loading those dependencies inside the pack.

This exception is limited to the registered owning skill and matching closure target. The load-order lint requires the explicit standalone marker, matching `skill=` owner target, excluded core, and stop-and-handoff declaration. Another skill copying the marker or closure shape is refused. A pack that names an excluded dependency outside its `excluded=` list contradicts the handoff and is refused.

These rules apply only to registered `pack` rows. Layer 0 thin entries (`orche`, `mgr`, `pm`, `pm-iteration`) are not packs, declare no standalone closure, and register no `pack` row; `orche` and `mgr` cold-start without `mstar-harness-core` and use on-demand pointers that create no unconditional load edge.

### Evidence boundary

The shipped pack's static file and byte measurements establish closure size only. They do not prove model routing, model-visible bytes, token savings, or installed-host behavior. Token efficacy requires the separate same-configuration measurement contract in [skill evaluation measurement](../tooling/skill-eval-measurement.md).

The task-pack direction and its rejected alternatives are recorded in [the zero-ceremony ADR](../../adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md). That decision is implemented; this spec describes the delivered task-pack loading contract.

## Invariants

- For a direct pack, the router and task card are the only unconditional files.
- For a direct pack, `Closure:` is the sole loading instruction; no Boot chain or prose bypass exists. Layer 0 thin entries (`orche`, `mgr`, `pm`, `pm-iteration`, `drt`) use their `Entry` / `Load Order` or dynamic closure instead.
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
| Migrated direct routers | `commands/amazing-help.md`, `commands/amazing-impact-check.md`, `commands/amazing-perf-check.md`, `commands/amazing-audit.md`, `commands/amazing-test-audit.md`, `commands/amazing-pr-review.md`, `commands/amazing-e2e-check.md`, `commands/codebase-comment-cleanup.md`, `commands/codebase-arch-governance.md`, `commands/codebase-skills-improve.md` |
| Migrated direct cards | `skills/mstar-man/references/command-entries/`, `skills/mstar-blast-radius/references/command-entries/`, `skills/mstar-perf/references/command-entries/`, `skills/mstar-audit/references/command-entries/`, `skills/mstar-e2e/references/command-entries/`, `skills/mstar-coding-behavior/references/command-entries/`, `skills/mstar-skill-authoring/references/command-entries/` |
| Migrated direct detail | `skills/mstar-man/references/troubleshooting.md`, `skills/mstar-perf/references/benchmark-checklist.md`, `skills/mstar-perf/references/direct/`, `skills/mstar-audit/references/direct/`, `skills/mstar-e2e/references/direct/`, `skills/mstar-coding-behavior/references/direct/`, `skills/mstar-skill-authoring/references/direct/` |
| Tracked exception | `skills/drt/SKILL.md`, registered in the entry inventory |
| Task card and method | `skills/mstar-wish/SKILL.md` |
| Argument/read-only/escalation detail | `skills/mstar-wish/references/command-entries/amazing-wish.md` |
| Reusable prompt detail | `skills/mstar-wish/references/wish-prompt.md` |
| Per-skill line, char, and line-length budgets | `scripts/skill-budgets.ts`, `scripts/skill-budgets.manifest.json` |
| Registry, grammar, budgets, graph gates | `packages/engine/src/domains/lint/task-packs.ts` |
| Closure graph and scenario checks | `scripts/skill-eval/wish-contract.test.ts`, `scripts/skill-eval/closure.test.ts` |
| Shipped registry/budget/graph evidence | `scripts/skill-eval/direct-packs.test.ts`, `packages/engine/test/task-packs.test.ts` |
| Layer 0 thin entries | `skills/orche/SKILL.md`, `skills/mgr/SKILL.md`, `skills/pm/SKILL.md`, `skills/pm-iteration/SKILL.md`, `skills/drt/SKILL.md` |
| Standalone load-order registration and checks | `packages/engine/src/domains/lint/roles.ts`, `packages/engine/test/roles.test.ts` |
| Authoritative entry/loading contract | `skills/mstar-harness-core/references/entry-contract.md`, `skills/mstar-harness-core/SKILL.md`, `skills/mstar-roles/SKILL.md` |

## Change obligations

- A changed router, task-card, reference, trigger, byte target, or unconditional file set updates this page and the shipped closure declarations in the same change. A skill Markdown line-ceiling change also updates the budget manifest; passing that manifest does not prove the byte or aggregate targets.
- A new standalone pack requires explicit registration in the entry inventory and load-order lint together with its spec and tests; copying `/amazing-wish` markup is not registration.
- `orche` is a Layer 0 thin entry: it routes `references/*` on demand through its `Load Order` and `References` table; a new page needs a `References` row and an on-demand pointer, not a Closure token.
- A changed excluded dependency or handoff order updates the router, task card, command-entry reference, and this page in the same change.
- A changed optional-reference trigger updates the closure grammar and scenario coverage in the same change.
- A token-efficacy claim must cite same-configuration runtime evidence; updating static byte counts alone does not satisfy that obligation.
