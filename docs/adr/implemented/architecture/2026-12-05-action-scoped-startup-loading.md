# ADR: Action-scoped startup loading

Status: implemented — startup cost is reduced without changing lifecycle or runtime semantics
Date: 2026-12-05

## Problem

Morning Star entry points preloaded operational contracts before the current action needed them. A PM session read dispatch, phase, path, lifecycle, QC, host-runtime and coordinator material during startup; a direct session read the same host runtime material before its task method. The rules are necessary, but their eager placement makes entry cost scale with the whole harness instead of the active role and action.

Deleting the rules would weaken safety and recovery. Keeping every rule inline would preserve behavior at the cost of repeated context. The repository needs a load boundary that preserves each obligation while making startup predictable.

## Decision

Morning Star uses a **startup kernel plus action-scoped references**.

- The startup kernel carries entry resolution, role identity, authority, state/Done ownership, the topic index and navigation pointers.
- Operational detail moves verbatim into canonical references under the owning skill or role. The startup file keeps an exact section pointer and the action that loads it.
- PM required reading is triggered by the owning action: dispatch, phase gate, first implement, SDD, QC, acceptance, parallel checkout, iteration/host hook, CLI or version drift.
- Host runtime detail is loaded for runtime diagnosis, MCP/session identity, model handoff, Phase-2 or a host-hook anchor, not for ordinary entry.
- Leaf audit and plan/documentation contracts load only for those assignment modes.
- Mechanical path rules use `mstar path resolve` and engine resolvers as their executable carrier; detailed `.mstarc`, corpus candidate chains and the engine-absent fallback live in `mstar-conventions/references/path-resolution.md`.
- Repeated `Load order` boilerplate is collapsed to core-first plus action-specific prerequisites; the lead/direct Boot chain remains owned only by `mstar-harness-core/references/entry-contract.md`.
- Command files are thin entry shims of at most ten body lines; each command has one self-contained `references/command-entries/<command>.md` under its owning skill (or the named single-command method section). Each pointer names the owning skill and an installed-tree fallback for text-only hosts.
- Lifecycle loops, state transitions, Done ownership, merge policy and host-hook semantics are unchanged.

The old section titles remain concise navigation anchors where callers cite them; each anchor points to the canonical reference rather than duplicating the contract.

## Alternatives considered

- **Keep eager preloading.** Preserves the existing load order but leaves startup cost proportional to the entire harness. Rejected because the cost is paid before the task establishes which contracts it needs.
- **Delete or merge “redundant” prose.** Produces the smallest files but removes recovery and safety text without paired model evidence. Rejected because static correctness cannot establish behavioral efficacy.
- **Inject one host-specific mega-prompt.** Could reduce host lookup work but couples the corpus to one host and duplicates shared semantics. Rejected because Morning Star supports multiple hosts and keeps host adapters separate.
- **Load every reference through a generated bundle.** Preserves content but not the action boundary; the model still receives the bytes. Rejected because packaging is not progressive disclosure.

## Consequences

- Startup bytes fall substantially while the canonical corpus retains the same obligations.
- A task can pay an extra navigation hop before operational detail. The action-load table in `mstar-roles/references/project-manager.md` § Morning Star Skills (Required Reading) and exact file pointers make that hop explicit.
- Under-loading is possible if an entry omits a trigger. Static closure/reference checks and that action-load table are the correctness controls; paired model evaluation remains the efficacy control.
- Model efficacy is **insufficient evidence** until the evaluation harness materializes distinct arms. Passing lint establishes correctness only.
- Future startup additions must place a rule in the kernel only when every entry needs it; otherwise the rule belongs in an action-scoped reference with a named trigger.
