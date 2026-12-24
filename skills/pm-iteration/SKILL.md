---
name: pm-iteration
description: "Iteration entry: start, resume or drive a multi-plan iteration lifecycle through layer PRs, iteration-close and Workflow Close Out. Not for single-plan or hotfix work (`pm`)."
---

# PM Iteration (entry)

## Entry

- Mode: `lead`
- View: `none`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `skills/pm-iteration/SKILL.md` + `skills/pm-iteration/references/*` on demand (`mstar-iteration` and active host refs on demand)
- Authority: full iteration lifecycle — direction lock, plan rows, QC, PM Acceptance, delivery chain, Done, Workflow Close Out
- Exit: iteration closed and Workflow Close Out complete, or resumable Phase 1 stop after lock
- Escalation: single plan/hotfix → `pm`; bounded direct work → `drt`

## Workflow

Read ACTIVE workflow state first, then resolve in order (details → `references/entry-modes.md`):

1. **Resume/drive** — active locked iteration exists and user did not request a new one: drive it to completion.
2. **Autonomous Phase 1** — explicit autonomous opt-in or scale `S`/`M`/`L`/`XL` (default `M`): follow `mstar-iteration/references/autonomous-direction-lock.md`.
3. **Interactive Phase 1** — otherwise follow `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6; after lock, ask whether to continue or stop.

`direction` is free text; autonomous mode is never inferred.

## Load Order

Follow `## Entry` Boot; contract semantics → `mstar-harness-core/references/entry-contract.md`. Load topic skills on demand from References below (`mstar-iteration`, `mstar-iteration/references/command-shared-invariants.md`); never copy the global Boot chain.

## Decision Rules

1. **Delegate by default** — stay-in-lead rules → `skills/pm/SKILL.md` § PM Execution Boundary (acceptance → `skills/pm/references/acceptance.md`).
2. **Dispatch** — `1 Assignment ⇒ 1 invoke` (`mstar-dispatch-gates`).
3. **Never silently start** — iteration requests reaching `pm` stop and name this skill.
4. **Autonomous Execute** — drive execute through merge-ready; block only on real conflicts or missing prerequisites → `mstar-iteration` §2.6.
5. **Conflicts** — `mstar-harness-core` § 信息源优先级.

## Report
Iteration id, mode, direction, branch policy, `pr_merge_policy`, plan list, role selection, Phase 1 lock/resume/delivery evidence, layer PRs, whole-chain proof, and Workflow Close Out evidence.

## Evidence
Entry selects the `pm` identity via the iteration entry and executes its gates; loading this skill is not completion. Correct result = traceable Phase 1 lock, plan rows, independent QC, PM Acceptance, whole-chain proof, and Workflow Close Out. On conflict, `mstar-harness-core` wins.

## References

- Open `references/entry-modes.md` when resolving resume, autonomous or interactive Phase 1 modes
- Open `mstar-iteration` when running lifecycle routes
- Open the active `mstar-host/references/hosts/<host>.md` when checking host entry, or `mstar-host/references/plan-mode-bridge.md` in Plan mode
- When shared PM authority, plan lifecycle or PR delivery is needed: `skills/pm/SKILL.md`, `skills/pm/references/*`, `mstar-artifacts/references/plan-management.md`, `mstar-delivery`
