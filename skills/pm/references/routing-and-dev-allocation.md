# PM Routing & Dev Allocation

Route conflicts and dev allocation → `skills/pm/SKILL.md`.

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
9. UI/critical-flow unit evidence — owner-confirmed `verification_surface: visual` + `verification_cadence: final` adds its local capture task (`mstar-phase-gates/references/verification.md`); device/deployment/provider/authenticated checks need authorized independent `mstar-e2e`, never an automatic acceptance gate.

## Size Heuristics

Large: >=3 modules or independent subsystem; Medium: 1–2 modules, new API/page/major workflow; Small: limited files or micro UI/config update; Hotfix: urgent production issue, fastest safe path.
+
+## Verification Tier
+
++- **`mstar-core` default:** bounded single-issue / single-module low-risk fix → Goal Contract + locked failing contract test + fast read-only independent `verifier` → PM Acceptance; no mandatory blocking dual-seat QC.
+- **Expanded:** multi-task, cross-domain, high-risk and security-sensitive plans retain full dual-seat QC; protected risk overrides the lightweight default.

## Dev Allocation Rules

UI/a11y/styling → `frontend-dev`; API/DB/business or no special expertise → `fullstack-dev`; UI+backend → `fullstack-dev` + `frontend-dev`; parallel backend/fullstack → `fullstack-dev` + `fullstack-dev-2`; prompt/rules/agents/skills → `prompt-engineer`.

## Dev Triangle Balance

- **Parallel (preferred):** >=2 parallelizable backend/fullstack units use `fullstack-dev` + `fullstack-dev-2` with disjoint boundaries and branch/worktree isolation; dependent/single-stream work stays on one id — never rotate for theater.
- **`frontend-dev`:** required for `visual` production work or page/component/a11y/frontend-performance dependencies (prototype/read-only trials are not production); UI-bearing fullstack defaults to `frontend-dev` UI + `fullstack-dev` API/domain.
- **`fullstack-dev-2`:** required for >=2 parallelizable board units, medium+ fullstack acceleration, or an overloaded track with another independent module.
- **`single-stream`:** one active write track from dependency, owner lock, module continuity or hotfix containment.

## Parallel Execution Rules

- Tracks run in parallel once interfaces/boundaries are clear; multi-writer work needs branch + worktree isolation.
- **SDD implement** (`Execution mode: sdd`, default multi-task): task reviewer (L2) when selected plus plan QC (L3; `mstar review seats` → `mstar-review-qc` § 分派时机). **Inline/hotfix**: single-seat QC; PM Acceptance uses the same procedure → `references/acceptance.md`.

## Routing / allocation NEVER (PM)

- **NEVER** split dependent work across two dev ids to simulate balance, or collapse parallelizable independent tracks onto one id when disjoint isolation is ready.
- **NEVER** treat full-stack UI+backend as a lone "single dev small task" without `frontend-dev` (or explicit waiver + risk note) when UI is user-visible.
- **NEVER** pick route priority from informal chat against the ladder above; this turn's explicit instruction wins, then hotfix, then the published priority.

## Quick Checklist Before Dev Dispatch

- Record `Primary` route + `Task category`; align `Dev routing` with board ownership and branch/worktree policy; acceptance gate → `references/acceptance.md`.
- UI changes need unit/component evidence mapped to ACs plus declared `visual` + `final` capture; report unverified real-environment behavior separately; no extra acceptance roles or automatic E2E gates.
