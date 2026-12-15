---
name: pm-iteration
description: "Iteration entry: start, resume or drive a multi-plan iteration lifecycle (direction lock, autonomous execution with stacked layer PRs, iteration-close, whole-chain proof, Workflow Close Out). Use only for iteration or multi-plan lifecycle intent; single-plan and hotfix work stays in the `pm` skill."
---

# PM Iteration (entry)

## Entry

- Mode: `lead`
- View: `project-manager`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-roles` → `mstar-roles/references/project-manager.md` → `mstar-iteration` → `mstar-host` → active host reference (Plan-mode bridge when active) → `mstar-iteration/references/command-shared-invariants.md`
- Authority: full iteration lifecycle — direction lock, plan rows, QC, PM Acceptance, delivery chain, Done, Workflow Close Out
- Exit: iteration closed and Workflow Close Out complete, or a Phase 1 stop recorded after lock (resumable through this entry)
- Escalation: single plan or hotfix without iteration scope → `pm`; bounded direct work → `drt`

## Workflow

Mode resolution is ordered; details → `references/entry-modes.md`. Read the ACTIVE authority state first (public workflow/status read).

1. **Resume/drive** — an active locked iteration exists and the user did not ask to start a new one: drive it to completion (old drive semantics; never invent scope).
2. **Autonomous Phase 1** — otherwise, only on an explicit user autonomous/unattended opt-in or explicit scale `S`/`M`/`L`/`XL` (default `M`, no `grill-me`): run the autonomous Phase 1 path from `mstar-iteration/references/autonomous-direction-lock.md`.
3. **Interactive Phase 1** — otherwise run `mstar-iteration/references/phase-1-prepare.md` §1.1–§1.6 (research, 2–4 candidates, bundled `grill-me`, `pr_merge_policy` confirmation, retained prototype disposition, Review & Edit chain, PM lock, delivery worktree + preflight). After the Phase 1 lock, ask whether to continue into execute or stop at Phase 1; a stop records the delivery worktree and resumes later through this entry.

`direction` is free text. Autonomous mode is never inferred. No nonempty-flag rejection: this entry takes intent, not command flags.

## Load order

The `## Entry` Boot chain is authoritative; contract fields and exit semantics → `mstar-harness-core/references/entry-contract.md`. Lifecycle phase semantics stay with `mstar-iteration`; this entry owns routing and preflight only. Shared invariants, preflight and progress milestones → `mstar-iteration/references/command-shared-invariants.md`.

## Decision Rules

1. **Delegate** — PM does not implement, author tests, execute QC or perform ops in-thread; only the narrow acceptance-check exception applies (`mstar-roles/references/project-manager/acceptance.md`).
2. **Dispatch** — when host has invoke/Task tools: **1 Assignment ⇒ 1 invoke** (`mstar-dispatch-gates`). Markdown alone is not dispatch.
3. **Never silently start** — an iteration-scoped request reaching `pm` stops there and names this skill; this entry is never entered from `pm`.
4. **Autonomous Execute push** — continuously dispatch implementation and independent QC, perform evidence-backed PM Acceptance, then advance Done/delivery through merge-ready; block only on genuine conflicts or missing prerequisites → `mstar-iteration` §2.6.

Conflict priority → **`mstar-harness-core` § 信息源优先级** (Information priority); this file keeps no local ladder.

## Report

Iteration id, mode (resume / autonomous Phase 1 / interactive Phase 1), direction, branch policy, recorded `pr_merge_policy`, plan list, role selection (include/skip reasons with actual returns), Phase 1 lock evidence or resume/delivery evidence, layer PRs, whole-chain proof and Workflow Close Out evidence as applicable.

## References

Mode details → `skills/pm-iteration/references/entry-modes.md`; lifecycle routes → `mstar-iteration`; host entry and routing → the active `mstar-host` reference.
