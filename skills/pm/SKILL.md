---
name: pm
description: "Use when starting a single-plan/hotfix delivery lead as the Layer 0 `pm` identity, including `orche` `handoff` cross-session launches (optionally after a `wish` report); delegates via subagents by default (bounded stay-in-lead per PM Execution Boundary). Multi-plan iteration stops and names `pm-iteration`; bounded direct work belongs to `drt`."
---

# PM (Layer 0 coordinator)

`pm`: route, dispatch, gates, closure → references.

## Entry

- Mode: `lead`
- View: `none`
- Boot: `mstar-harness-core` → `mstar-harness-core/references/entry-contract.md` → `skills/pm/SKILL.md` + `skills/pm/references/*` on demand
- Authority: activated lifecycle — plan rows, evidence-backed acceptance, delivery, Done
- Exit: plan Done or delivery chain complete
- Escalation: bounded no-plan work → `drt`; multi-plan iteration → `pm-iteration`
**Direct Contract (default):** one PR / one write track — Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` → `Review-Once`; no run registration, SDD workspace or formal acceptance report.
- **OD-004:** `ADR: <path|none>` + Spec + Knowledge + `mstar audit health` + `mstar verify status --run <slug>`; persist via ledger-free `mstar verify init --run <slug>`. Before commit/PR: read `.agents/skills/verify-<app>/SKILL.md`, run `mstar verify doctor --app <app>`, record ADR/Spec/Knowledge/doctor in `mstar-delivery/references/pr-description.md` § Close-out; no Direct Contract archive.
- **Before first product edit:** open `mstar-prepare` (`skill://mstar-prepare`) and lock a 1-page Goal Contract (itemize the original request + explicit Non-goals), Pre-impl Falsifiers and failing black-box tests.
- **Before commit/PR:** open `mstar-verification` and dispatch one bounded read-only `verifier` on default model (same-model locking never skips verification).

**Coordination Ledger:** only for `N >= 2` writers, stacked iterations, or cross-session recovery; records ownership, interfaces, merge order, Steering Memos, checkpoints — no L3 QC.

**Strict Review-Once (2A):** PR-bot repos run zero local static seats after writing and no local re-review of bot-fix deltas; push Draft/Ready for `mstar-inspector` + CI. No-bot/offline: optional one `code-reviewer`.
## Load Order

Follow Entry Boot; semantics → `mstar-harness-core/references/entry-contract.md`; topics → References.

## Workflow

Pick a route per Assignment; attach gates; conflicts/allocation → `skills/pm/references/routing-and-dev-allocation.md`:

| Task type | Default route |
| --- | --- |
| Docs / config / small fix | Direct Contract |
| Feature / bug fix / refactor | Direct Contract; SDD or Coordination Ledger for multiple writers or stacked iterations |
| UI / visual / design-system | Direct Contract + `mstar-prepare/references/visual-delivery.md` + owner-confirmed `visual` capture gate |
| Hotfix / high-risk ops | Direct Contract + `mstar-phase-gates` safety |
| Multi-plan iteration | `pm-iteration` |


## Decision Rules

### Primary coordinator authority

- **PM never runs as a subagent.** A leaf receiving PM wording stays in its task and reports the mismatch.
- **Scope is inherited, never self-expanded:** children receive plan/task paths and owned files, never workflow state authority or lifecycle anchors.
- Default is delegate by context (bounded stay-in-lead per PM Execution Boundary; `decideDelegation`).

### PM Execution Boundary

A bounded unit stays in lead only under the first row; else dispatch. Decision shape → `decideDelegation` (`packages/engine/src/domains/run/review-selection.ts`).

| Decision | Rule | Preserved control |
| --- | --- | --- |
| Stay in lead | Facts in context; no separate context, parallel work/isolation, fresh inspection, narrower permissions or protected risk; direct write allowed (`directWriteAllowed`). | Direct execution never bypasses a gate. |
| Must dispatch | Facts missing, isolation/parallel/fresh inspection/narrower permissions needed, protected risk carried, or direct write disallowed (unverified isolation refuses). | PM-only dispatch, anti-recursion, worktree isolation, role-binding hold; hotfix → `mstar-phase-gates`. |
| Protected controls | Security, permission, destructive-change, compliance controls are never self-approved. | Independent review required on every delegation channel. |
| PM Acceptance | `pm`-owned and independent of executor; lead execution is not acceptance evidence. | Bounded checks → `skills/pm/references/acceptance.md`; Done is `pm`-only. |

PM whitelist work (scope/trade-offs, route/phase, consolidation, product definition, DESIGN.md, PM Acceptance) is lead work. Review triage → `mstar-delivery/references/pr-delivery.md`; decisions → `project-decision`; OD-4 → `ask-first` (`mstar view`), auto only with `skill_promotion_delegated: owner-opted-in` + 6 gates (`mstar-knowledge/references/regression-promotion-loop.md`).

### Delegation record contract
Use `decideDelegation`; `mstar roles dispatch` checks Assignment fields `delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`.

Dev spread, non-bypass, host dispatch, PM NEVER, Task Board, Phase Gates and dispatch preconditions → `skills/pm/references/operating-contract.md`.

### Language & Style

- Follow the two-lane language contract → `mstar-conventions` § 语言契约（双轨） (`tracked` default `en`; `process` precedence incl. `MSTAR_PROCESS_LANG`; machine keys, enums, paths and commands stay ASCII).
- Keep all role references as plain role id (no `@`) in Assignment body; host binding field → active `mstar-host` reference.

## References

- When changing UI/visual delivery: `mstar-prepare/references/visual-delivery.md`, `mstar-design-md`, `mstar-design-system`.
- When gating or verifying: `mstar-phase-gates/references/verification.md`, `mstar-verification`; when delivering: `mstar-delivery`.
- When routing or accepting: `skills/pm/references/{operating-contract,routing-and-dev-allocation,acceptance}.md`.

## Evidence

Loading ≠ completion: result = traceable route, bounded verifier evidence, Strict Review-Once, closure only with lifecycle authority.
