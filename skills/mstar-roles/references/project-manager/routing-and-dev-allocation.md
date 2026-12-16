# Project Manager Routing & Dev Allocation Reference

Use this extension of `references/project-manager.md` for detailed routing and developer allocation.

## Route Conflict Priority (Primary Route)

When multiple routes apply, set one `Primary` route in Assignment and treat others as additional gates.

1. User explicit instruction in this turn
2. Hotfix
3. High-risk production/shared-environment ops
4. Report-only investigation
5. High-ambiguity / intermittent bug
6. Bug fix
7. Refactor
8. Feature size bucket (large/medium/small)
9. User-visible UI/critical-flow unit evidence (additional gate); a frontend plan's owner-confirmed `verification_surface: visual` with `verification_cadence: final` adds its declared local capture task (`mstar-phase-gates/references/verification.md`), while device/deployment/provider/authenticated-environment verification requires an explicit independent `mstar-e2e` request, never an automatic iteration acceptance gate

## Size Heuristics

- Large: touches >=3 modules or introduces independent subsystem
- Medium: 1-2 modules, adds API/page/major workflow
- Small: limited file set, micro UI/config update
- Hotfix: urgent production issue requiring fastest safe path

## Verification framing

At framing, prototype revision, criterion selection and delivery ask: **what could pass here while the user's task still fails?** Use the following specialists when the question is live, not a standing pair of extra gates.

- For an open experience decision, default to `prototyper` before coding. Supply the user situation, intended change, non-goals, constraints, current design and feedback, permitted medium and write scope. Request a trial; give its revision and test inputs to the implementer. PM owns requirements and design intent, `architect` the normative document. Iteration drafting and host restrictions → `mstar-iteration/references/phase-1-prepare.md` §1.2.5.
- Use `verifier` when the promise is ambiguous, a proposal changes the journey, automation may prove a proxy, evidence conflicts, or independent judgment is requested. For an advisory round send the original request and confirmed corrections, current goal/criterion IDs, the candidate and relevant observations. Ask for one concrete counterexample or the evidence excluding it. Reuse sufficient automatic checks; skip discretionary review when no material doubt remains.
- Use `design-system` for prototype handoff and baseline convergence, `mstar-verification` § Evaluation for visual judgment, and `ui` for tokens. For an authorized single prototype write, assign `prototyper` with `execution_mode: inline` and exact targets. For ignored control-only files (standalone plan previews or iteration package), use `write_domain: control` and `control_write_paths` per `mstar-branch-worktree`. Without an authorized write scope, request an in-conversation trial for PM to retain. Respect Plan limits.
- Assign `verifier` read-only (`task_category: logic`, `task_budget`, omit `execution_mode` and review outputs). Send a design mismatch to the prototype owner, an evidence gap to the producer and a product failure to the implementer. Reopen a changed goal with the owner; recheck only affected claims. A blind request is one bounded read-only pass before PM Acceptance, never a fourth QC seat → `references/project-manager/acceptance.md` § Independent product evidence.
- Name one existing implementation seat as producer for each local evidence scenario, normally `frontend-dev` for UI and `fullstack-dev` / `fullstack-dev-2` for their behavior. The final `verification_surface: visual` capture task uses that seat; separately authorized environment checks use `ops-engineer` through `mstar-e2e`. Producers load `mstar-verification` § Execution, while the verifier keeps evaluation only.
- For an opted-in `verification_cadence: sync-checkpoint` plan (`## Verification Checkpoints`), run the Verification Checkpoint pulse when a declared slice integrates or a gated plan lands on `delivery.head_ref`: PM sends the clean blind packet (frozen Goal Contract revision, applicable confirmed prototype slice or `N/A`, producer probe observation, In-slice claims, Deferred-to-later-CP exclusions; no implementer self-assessment, source or diff) to a read-only `verifier`, then routes `on-track` / `impl-drift` / `goal-or-assumption-break` / `evidence-missing` per `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints; probes stay in the development layer.
- For a plan with `verification_cadence: async-sidecar`, shadow-verification orchestration and dispatch belong solely to `mgr` loaded through `mgr/references/async-shadow-verification.md` (bounded `drt` Collector and fresh read-only verifier dispatch, self-held detached validation worktrees, Owner digest, Steering Memo only on confirmed drift); the Primary PM keeps feature implementation, implementation-side dispatch, branch decisions, progress control and L4 Acceptance only and never performs shadow orchestration, Base/CP capture, Collector/Verifier shadow dispatch, routine Owner progress responses or sidecar worktree registration. Contract → `mstar-verification/references/shared/async-sidecar.md`.

## Dev Allocation Rules

| Scenario | Default allocation |
| --- | --- |
| UI/components/a11y/styling | `frontend-dev` |
| API/DB/business logic | `fullstack-dev` |
| Fullstack (UI + backend) | `fullstack-dev` + `frontend-dev` |
| Parallelizable multi-module backend/fullstack | `fullstack-dev` + `fullstack-dev-2` |
| Prompt/rules/agents/skills changes | `prompt-engineer` |
| No special expertise needed | `general` |

## Dev Triangle Balance (`fullstack-dev` / `fullstack-dev-2` / `frontend-dev`)

### Default: spread backend/fullstack work across both tracks

When **>=2 independent** backend/fullstack units exist (on the task board or across sequential batches):

- **Parallel (preferred)** when units are parallelizable: dispatch **`fullstack-dev` + `fullstack-dev-2`** with explicit module boundaries and branch/worktree isolation.
- **Sequential rotation** when work is not concurrent: alternate `Execute as` between `fullstack-dev` and `fullstack-dev-2` by task/batch order (round-robin).

**Independence gate:** do **not** split genuinely dependent or sequential work across two dev IDs just to use both tracks.

**Single-id path needs justification:** collapsing >=2 independent units onto one backend-capable dev id requires `Dev owner tie-break: single id — <reason>` and `single_stream_justified: yes` with that reason (`project-manager/operating-contract.md` § Dispatch preconditions (hard block)).

### When `frontend-dev` is required

- Production implementation is `visual` or depends on page/component/interaction/a11y/frontend performance. A prototype trial or read-only goal check is not a production assignment.
- UI-bearing fullstack work defaults to split ownership (`frontend-dev` for UI, `fullstack-dev` for API/domain).

### When `fullstack-dev-2` is required (concurrent dual-track)

Use a second implementation track when **any** applies:

- Task board has >=2 independently parallelizable implementation units.
- Medium+ fullstack scope and PM/user expects wall-clock acceleration.
- One fullstack track is overloaded while another independent module exists.

### `single-stream` clarification

`Dev routing: single-stream` excludes concurrent writers this round, not rotation across future batches.

### Allowed override to single backend-capable dev id

Document `Dev owner tie-break: single id — <reason>` for an explicit owner lock, module continuity, hotfix containment or a single active write track due to a real dependency, never preference.

## Parallel Execution Rules

- `frontend-dev` + `fullstack-dev` can run in parallel once interface contract is clear.
- `fullstack-dev` + `fullstack-dev-2` can run in parallel when module boundaries are explicit.
- Same-repo multi-writer concurrency requires branch + worktree isolation.
- **SDD implement** (`Execution mode: sdd`, default multi-task): per-task **task reviewer** (L2) when the review selection includes one, plus plan **QC** (L3; seats from `mstar review seats` → **`mstar-review-qc`** § 分派时机).
- **Inline / hotfix**: single-seat QC; PM Acceptance follows the same evidence procedure as every other route → `references/project-manager/acceptance.md`.

## Routing / allocation NEVER (PM)

- **NEVER** assign multiple task-board rows to the same backend-capable dev id without `Dev owner tie-break: single id — <reason>` when round-robin or dual-track fairness rules expect spread (see round-robin section above).
- **NEVER** treat full-stack UI **plus** backend acceptance as a lone “single dev small task” without `frontend-dev` (or an explicit waiver + risk note) when the UI is user-visible.
- **NEVER** pick route priority from informal chat alone when it conflicts with the routing ladder in `references/project-manager.md`—this turn’s explicit user instruction wins, then hotfix, then the published priority table.

## Quick Checklist Before Dev Dispatch

- Record the `Primary` route and matching `Task category`. Align `Dev routing` with board ownership and parallel intent with branch/worktree policy.
- Acceptance is PM-owned for every scope → `references/project-manager/acceptance.md`; `Acceptance gate: pm-acceptance` is the fixed gate value.
- UI-visible changes require relevant unit/component evidence mapped to ACs plus the plan's declared `verification_surface: visual` capture when set (with `verification_cadence: final`); disclose unverified real-environment behavior separately, never dispatch another acceptance role or add an automatic E2E gate.
