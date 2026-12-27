# PM Routing & Dev Allocation

Extends `skills/pm/SKILL.md` for route conflicts and developer allocation; verification framing → `mstar-prepare`.

## Route Conflict Priority

Set one `Primary` route in Assignment; others are additional gates. Priority:

1. User explicit instruction this turn
2. Hotfix
3. High-risk production/shared-environment ops
4. Report-only investigation
5. High-ambiguity/intermittent bug
6. Bounded single-issue/single-module low-risk fix (one issue, one module, no RCA) → `mstar-core`; else Bug fix
7. Bug fix
8. Refactor
9. Feature size bucket
10. UI/critical-flow unit evidence — owner-confirmed `verification_surface: visual` + `verification_cadence: final` adds its local capture task (`mstar-phase-gates/references/verification.md`); device/deployment/provider/authenticated checks need authorized independent `mstar-e2e`, never automatic gate.

## Size Heuristics

Large: >=3 modules or independent subsystem; Medium: 1–2 modules, new API/page/major workflow; Small: limited files or micro UI/config update; Hotfix: urgent prod issue, fastest safe path.

## Verification Tier

- **`mstar-core` default:** bounded single-issue / single-module low-risk fix → Goal Contract + locked failing contract test + fast read-only independent `verifier` → PM Acceptance.
- **Expanded:** multi-task, cross-domain, high-risk and security-sensitive plans retain full QC via `mstar review seats` (one `qc-specialist` seat default; seat-2 risk lenses only for declared risk/`--dual`; PR-bot 0 seats); protected risk overrides this default.

## Dev Allocation Rules

UI/a11y/styling → `frontend-dev`; API/DB/business or default → `fullstack-dev`; UI+backend → `fullstack-dev` + `frontend-dev`; parallel backend/fullstack → `fullstack-dev` + `fullstack-dev-2`; prompt/rules/agents/skills → `prompt-engineer`.

## Dev Triangle Balance

- **Parallel:** >=2 parallelizable backend/fullstack units use `fullstack-dev` + `fullstack-dev-2` (disjoint boundaries, branch/worktree isolation); dependent work stays on one id.
- **`frontend-dev`:** `visual` production or page/component/a11y/frontend-performance dependencies (trials are not production); UI-bearing fullstack splits `frontend-dev` UI + `fullstack-dev` API/domain.
- **`fullstack-dev-2`:** >=2 parallelizable board units, medium+ fullstack acceleration, or an overloaded track with another independent module.
- **`single-stream`:** one active write track from dependency, owner lock, module continuity or hotfix containment.

## Parallel Execution Rules

- Tracks run in parallel once interfaces/boundaries are clear; multi-writer work needs branch + worktree isolation.
- **SDD implement** (`Execution mode: sdd`, default multi-task): selected L2 task reviewer + L3 plan QC (`mstar review seats` → `mstar-review-qc` § 分派时机). **Inline/hotfix**: single-seat QC; acceptance → `references/acceptance.md`.

## Routing / allocation NEVER (PM)

- **NEVER** split dependent work across two dev ids for balance, or collapse parallelizable independent tracks onto one id when disjoint isolation is ready.
- **NEVER** treat full-stack UI+backend as a lone "single dev small task" without `frontend-dev` (or explicit waiver + risk note) when UI is user-visible.
- **NEVER** pick route priority from informal chat against the ladder; this turn's explicit instruction wins, then the published priority.

## Quick Checklist Before Dev Dispatch

- Record `Primary` route + `Task category`; align `Dev routing` with board ownership and branch/worktree policy; acceptance → `references/acceptance.md`.
- UI changes need unit/component evidence mapped to ACs plus declared `visual` + `final` capture; report unverified real-environment behavior separately; no extra roles or automatic E2E gates.
