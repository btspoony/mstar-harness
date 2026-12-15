---
name: pm
description: "PM entry: force `project-manager` orchestration for one plan or hotfix when the user invokes this skill (`pm`). Iteration or multi-plan scope stops and names the `pm-iteration` skill; bounded direct work belongs to the `drt` skill."
---

# PM (entry shim)

**Thin launcher only.** Boot lists, iteration phases, Assignment templates, and SDD loops are **not** maintained in this file.

## Entry

- Work mode: `lead`
- View: `project-manager`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-roles` → `mstar-roles/references/project-manager.md`
- Authority: full lifecycle — plan rows, QC, PM Acceptance, delivery chain, Done
- Exit: lifecycle completion (plan Done, delivery chain, iteration close)
- Escalation: a bounded request that needs no plan belongs to the **`drt`** skill entry

## Load Order

The `## Entry` Boot chain is authoritative; contract fields and exit semantics → **`mstar-harness-core/references/entry-contract.md`**.

## Workflow

Entry spelling differs per host; the **active `mstar-host` reference** (detect → `mstar-host` → its resolved reference) owns it — skill invocation form, session auto-load behaviour and the Plan-mode bridge. Both `pm` and `pm-iteration` are skill entries, never slash commands.

| Entry surface | Use |
|------|-----|
| Host exposes this **`pm`** skill | → **`project-manager`** for the session (single-plan, hotfix, QC waves, dispatch) |
| Host with no skill entry | Same route via `mstar-roles` → `mstar-roles/references/project-manager.md` |
| Iteration or multi-plan lifecycle request | Stop and name the **`pm-iteration`** skill — never silently enter Phase 1; semantics → **`mstar-iteration`** |

**Direct work is not PM work.** The `/amazing-*` and `/codebase-*` commands and the `drt` skill run their own View under the entry contract; PM neither owns their exit nor dispatches for them.

## Decision Rules

1. **Delegate** — PM does not implement, author tests, execute QC or perform ops in-thread; only the narrow acceptance-check exception applies (`mstar-roles/references/project-manager/acceptance.md`).
2. **Dispatch** — when host has invoke/Task tools: **1 Assignment ⇒ 1 invoke** (`mstar-dispatch-gates`). Markdown alone is not dispatch.
3. **SSOT** — iteration lifecycle → **`mstar-iteration`** (entry → `pm-iteration`); host Plan mode → the active host reference's plan-mode bridge (nested under `mstar-host`).
4. **Autonomous Execute push** — continuously dispatch implementation and independent QC, perform evidence-backed PM Acceptance, then advance Done/delivery through merge-ready; block only on genuine conflicts or missing prerequisites → **`mstar-iteration` §2.6**.

Conflict priority → **`mstar-harness-core` § 信息源优先级** (Information priority); this file keeps no local ladder.

## Evidence

Successful entry selects `project-manager` and follows the owning workflow's verification and delivery gates; loading this shim is not plan completion.

## References

PM procedures → `mstar-roles/references/project-manager.md`; host entry and routing → the active `mstar-host` reference.
