---
name: pm
description: "Use when starting a single-plan/hotfix delivery lead via `project-manager`, including `orche` `handoff` cross-session launches (optionally after a `wish` report); delegates via subagents by default (bounded stay-in-lead per PM Execution Boundary). Multi-plan iteration stops and names `pm-iteration`; bounded direct work belongs to `drt`."
---

# PM (entry shim)

Thin launcher for `project-manager`; procedures live in its reference.

## Entry

- Mode: `lead`
- View: `project-manager`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `mstar-roles` → `mstar-roles/references/project-manager.md`
- Authority: full lifecycle — plan rows, QC, PM Acceptance, delivery, Done
- Exit: plan Done or delivery chain complete
- Escalation: bounded no-plan work → `drt`; multi-plan iteration → `pm-iteration`

## Load Order

Follow `## Entry` Boot; contract semantics → **`mstar-harness-core/references/entry-contract.md`**.

## Workflow

| Surface | Route |
|---|---|
| Host exposes `pm` skill | → **`project-manager`** (single-plan, hotfix, QC, dispatch) |
| No skill entry | `mstar-roles` → `mstar-roles/references/project-manager.md` |
| Multi-plan / iteration | Stop and name `pm-iteration` (`mstar-iteration`) |

`pm` is a skill entry, never a slash command. Direct work (`/amazing-*`, `/codebase-*`, `drt`) runs its own View outside PM.

## Decision Rules

1. **Delegate by default** — bounded `facts-in-context` stay-in-lead rules → `mstar-roles/references/project-manager.md` § PM Execution Boundary (acceptance → `mstar-roles/references/project-manager/acceptance.md`).
2. **Dispatch** — `1 Assignment ⇒ 1 invoke` (`mstar-dispatch-gates`); markdown alone starts nothing.
3. **Autonomous Execute** — drive implement → QC → PM Acceptance → Done/delivery; block only on real conflicts or missing prerequisites → `mstar-iteration` §2.6.
4. **SSOT** — conflicts → `mstar-harness-core` § 信息源优先级; host entry/Plan mode → active `mstar-host` reference.

## Evidence

Entry selects `project-manager` and executes its gates; loading this shim is not completion.

## References

- Open `mstar-roles/references/project-manager.md` when running PM procedures, dispatch, gates or closure
- Open the active `mstar-host` reference when checking host entry and routing
- Open bundled `ketchup` when catching the Owner up after an autonomous run, or `teach` when walking through delivered changes plainly.
