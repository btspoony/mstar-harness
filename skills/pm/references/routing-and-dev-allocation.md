# PM Routing & Dev Allocation

Extension of `skills/pm/SKILL.md` for route conflicts and developer allocation. Verification framing → `mstar-prepare`.

## Route Conflict Priority

Set one `Primary` route in Assignment; others are additional gates. Priority:

1. User explicit instruction this turn
2. Hotfix
3. High-risk production/shared-environment ops
4. Report-only investigation
5. High-ambiguity/intermittent bug
6. Bug fix
7. Refactor
8. Feature size bucket
9. User-visible UI/critical-flow unit evidence — owner-confirmed `verification_surface: visual` + `verification_cadence: final` adds its local capture task (`mstar-phase-gates/references/verification.md`); device/deployment/provider/authenticated-environment verification needs authorized independent `mstar-e2e`, never an automatic acceptance gate.

## Size Heuristics

Large: >=3 modules or independent subsystem; Medium: 1–2 modules, new API/page/major workflow; Small: limited files or micro UI/config update; Hotfix: urgent production issue needing the fastest safe path.

## Dev Allocation Rules

| Scenario | Default allocation |
| --- | --- |
| UI/components/a11y/styling | `frontend-dev` |
| API/DB/business logic | `fullstack-dev` |
| Fullstack (UI + backend) | `fullstack-dev` + `frontend-dev` |
| Parallelizable multi-module backend/fullstack | `fullstack-dev` + `fullstack-dev-2` |
| Prompt/rules/agents/skills changes | `prompt-engineer` |
| No special expertise needed | `general` |

## Dev Triangle Balance

- **Parallel (preferred):** >=2 independent parallelizable backend/fullstack units use `fullstack-dev` + `fullstack-dev-2` with disjoint boundaries and branch/worktree isolation; dependent/single-stream work stays on one id — never rotate ids for theater.
- **`frontend-dev`:** required for `visual` production work or page/component/a11y/frontend-performance dependencies (prototype trials/read-only checks are not production); UI-bearing fullstack defaults to `frontend-dev` UI + `fullstack-dev` API/domain.
- **`fullstack-dev-2`:** required for >=2 parallelizable board units, medium+ fullstack acceleration, or an overloaded track with another independent module.
- **`single-stream`:** one active write track due to dependency, owner lock, module continuity or hotfix containment.

## Parallel Execution Rules

- `frontend-dev` + `fullstack-dev` run in parallel once the interface contract is clear; `fullstack-dev` + `fullstack-dev-2` when boundaries are explicit; multi-writer concurrency needs branch + worktree isolation.
- **SDD implement** (`Execution mode: sdd`, default multi-task): task reviewer (L2) when selected plus plan QC (L3; `mstar review seats` → `mstar-review-qc` § 分派时机). **Inline/hotfix**: single-seat QC; PM Acceptance keeps the same evidence procedure → `references/acceptance.md`.

## Routing / allocation NEVER (PM)

- **NEVER** split genuinely dependent work across two dev ids to simulate balance, or collapse parallelizable independent tracks onto one id when disjoint isolation is ready.
- **NEVER** treat full-stack UI plus backend as a lone "single dev small task" without `frontend-dev` (or explicit waiver + risk note) when UI is user-visible.
- **NEVER** pick route priority from informal chat against the ladder above; this turn's explicit instruction wins, then hotfix, then the published priority.

## Quick Checklist Before Dev Dispatch

- Record `Primary` route and `Task category`; align `Dev routing` with board ownership and branch/worktree policy; `Acceptance gate: pm-acceptance` is fixed → `references/acceptance.md`.
- UI-visible changes need unit/component evidence mapped to ACs plus declared `verification_surface: visual` capture when set (`verification_cadence: final`); report unverified real-environment behavior separately; never dispatch another acceptance role or add an automatic E2E gate.
