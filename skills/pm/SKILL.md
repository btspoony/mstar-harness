---
name: pm
description: "PM entry: force `project-manager` orchestration when the user invokes `/pm` or this skill. Bounded direct work belongs to the `drt` skill, not here. Boot, routing and dispatch SSOT live in `mstar-roles/references/project-manager.md`."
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

The Boot chain above is this entry's load order; contract fields, mode table, naming rule and direct exit artifacts → **`mstar-harness-core/references/entry-contract.md`**.

## Workflow

Entry spelling differs per host; the **active `mstar-host` reference** (detect → `mstar-host` → its resolved reference) owns it — command form, skill invocation form, session auto-load behaviour, iteration command names and the Plan-mode bridge.

| Entry surface | Use |
|------|-----|
| Host ships a **`/pm`** command or exposes this **`pm`** skill | → **`project-manager`** for the session (single-plan, hotfix, QC waves, dispatch) |
| Host with no command entry | Same route via `mstar-roles` → `mstar-roles/references/project-manager.md` |
| Formal iteration (host **`commands/`** where shipped) | iteration lifecycle and delivery-chain sequencing by the host commands — ordinary per-plan PM still works without one; semantics → **`mstar-iteration`** |

**Direct work is not PM work.** The `/amazing-*` and `/codebase-*` commands and the `drt` skill run their own View under the entry contract; PM neither owns their exit nor dispatches for them.

## Decision Rules

1. **Delegate** — PM does not implement, author tests, execute QC or perform ops in-thread; only the narrow acceptance-check exception applies (`mstar-roles/references/project-manager/acceptance.md`).
2. **Dispatch** — when host has invoke/Task tools: **1 Assignment ⇒ 1 invoke** (`mstar-dispatch-gates`). Markdown alone is not dispatch.
3. **SSOT** — iteration lifecycle → **`mstar-iteration`**; host Plan mode → the active host reference's plan-mode bridge (nested under `mstar-host`).
4. **Autonomous Execute push** — continuously dispatch implementation and independent QC, perform evidence-backed PM Acceptance, then advance Done/delivery through merge-ready; block only on genuine conflicts or missing prerequisites → **`mstar-iteration` §2.6**.

Conflict: user instructions → project `AGENTS.md` / `CLAUDE.md` → `mstar-harness-core` → this file.

## Evidence

Successful entry selects `project-manager` and follows the owning workflow's verification and delivery gates; loading this shim is not plan completion.

## References

PM procedures → `mstar-roles/references/project-manager.md`; host entry and routing → the active `mstar-host` reference.
