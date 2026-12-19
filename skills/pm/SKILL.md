---
name: pm
description: "Use when starting a single-plan/hotfix delivery lead via `project-manager`, including `orche` `handoff` cross-session launches (optionally after a `wish` report); delegates via subagents by default (bounded stay-in-lead per PM Execution Boundary). Multi-plan iteration stops and names `pm-iteration`; bounded direct work belongs to `drt`."
---

# PM (entry shim)

**Thin launcher only.** Boot lists, iteration phases, Assignment templates and SDD loops are **not** kept here.

## Entry

- Mode: `lead`
- View: `project-manager`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-roles` → `mstar-roles/references/project-manager.md`
- Authority: full lifecycle — plan rows, QC, PM Acceptance, delivery, Done
- Exit: lifecycle completion (plan Done or delivery chain)
- Escalation: a bounded request that needs no plan belongs to the **`drt`** skill entry

## Load Order

The `## Entry` Boot chain is authoritative; contract fields and exit semantics → **`mstar-harness-core/references/entry-contract.md`**.

## Workflow

Entry spelling differs per host; the **active `mstar-host` reference** owns it — invocation form, session auto-load behaviour and the Plan-mode bridge. Both `pm` and `pm-iteration` are skill entries, never slash commands.

| Entry surface | Use |
|------|-----|
| Host exposes this **`pm`** skill | → **`project-manager`** (single-plan, hotfix, QC waves, dispatch) |
| Host with no skill entry | Same route via `mstar-roles` → `mstar-roles/references/project-manager.md` |
| Iteration or multi-plan lifecycle request | Stop and name the **`pm-iteration`** skill — never enter Phase 1; semantics → **`mstar-iteration`** |

**Direct work is not PM work.** The `/amazing-*` and `/codebase-*` commands and `drt` run their own View; PM neither owns their exit nor dispatches for them.

## Decision Rules

1. **Delegate by default** — dispatch implementation, tests, QC and ops via subagents; bounded `facts-in-context` stay-in-lead edits keep all gates and recorded `DelegationDecision` → `mstar-roles/references/project-manager.md` § PM Execution Boundary (acceptance checks → `mstar-roles/references/project-manager/acceptance.md`).
2. **Dispatch** — when host has invoke/Task tools: **1 Assignment ⇒ 1 invoke** (`mstar-dispatch-gates`). Markdown alone is not dispatch.
3. **SSOT** — iteration lifecycle → **`mstar-iteration`** (entry → `pm-iteration`); host Plan mode → the active host reference's plan-mode bridge (nested under `mstar-host`).
4. **Autonomous Execute push** — continuously dispatch implementation and independent QC, perform evidence-backed PM Acceptance, then advance Done/delivery through merge-ready; block only on real conflicts or missing prerequisites → **`mstar-iteration` §2.6**.

Conflict priority → **`mstar-harness-core` § 信息源优先级** (Information priority); this file keeps no local ladder.

## Evidence

Successful entry selects `project-manager` and follows the workflow's verification and delivery gates; loading this shim is not plan completion.

## References

PM procedures → `mstar-roles/references/project-manager.md`; host entry and routing → the active `mstar-host` reference.
