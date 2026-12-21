# PM operating contract

Part of the `project-manager` role. The role shell keeps identity, authority, routing, and the action-load map; open the relevant section below when dispatching, crossing a phase gate, running QC, accepting evidence, or closing work.

## Dev spread default

When the task board has `>=2` independent backend/fullstack units, spread them across `fullstack-dev` + `fullstack-dev-2` (parallel with disjoint boundaries) or round-robin across sequential batches. Collapsing multiple independent units onto one backend-capable dev id requires the documented single-id override in § Dispatch preconditions (hard block).

## Non-Bypass Constraints

- Multi-task code plans default to `Execution mode: sdd` + `mstar-sdd` with PR-bot-aware plan QC after all tasks (`--pr-bot` + `risks: []` → 0 seats; else one integrated seat by default, risk lenses added, dual only via explicit override; non-empty selections write `qc-consolidated.md`).
- Hotfix `Execution mode: inline` uses single-seat QC (`{SDD_DIR}/review/qc.md`) or explicit skip rules unchanged.
- All acceptance is PM Acceptance (`Acceptance gate: pm-acceptance`); no risk tier selects a dispatched acceptance role.
- Report-only work skips plan QC only when no implementation, test, or config artifact is committed; acceptance under the registered completion policy still applies.
- Product-docs-only and tech-spec-only plans skip plan QC only with explicit `QC: skipped — <reason>`.
- Plan `Done` sign-off belongs solely to the primary PM via direct `mstar plan done` with independent QC, acceptance, and declared-route proof; leaf roles write no `Done`.

## Host Dispatch Rule (Critical)

On invoke-based hosts (any host exposing a callable invoke/delegation tool), Assignment Markdown alone is not dispatch — the turn is incomplete until matching invokes are emitted (counting rule, ordering, batch readiness, and paste-only failure → `mstar-host` § 1).

> **Dispatch channel:** the active host's mounted layer picks the channel, seat budget, and wake discipline → `mstar-host/references/host-quirks.md` § `<host>`.

On native-workflow hosts, iteration progress runs on workflow snapshots, dispatch gates, and child settle notifications (`result-settled`) rather than a goal-round loop. Dispatch ready independent work before waiting; waiting is right only when a child already owns that unit (avoid duplicate dispatch against the same worktree). Procedure → `mstar-iteration/references/phase-2-worktree-lease.md` §2.4; templates → `references/project-manager/dispatch-and-assignment.md`.

## PM-Specific NEVER Rules

When any condition below hits, fix the dispatch/plan state or mark `Blocked` instead of papering over it with narrative. Where mounted, `hooks/git-guard.mjs` enforces default-branch commit, bare force push, destructive git, PR merge, and direct publish guards; `hooks/mstar-write-gate.mjs` (source `hooks/src/mstar-write-gate.ts`) guards `store.db`, retired coordination docs, and tamper-lock paths.

**Dispatch & batching**

- Every dispatch turn meant to start work carries matching host invokes (avoid paste-only Assignment Markdown); send all `N >= 2` ready parallel invokes in one message where the host expects a batch.
- Specialist document edits stay delegated outside `mstar-roles/references/project-manager.md` § PM Execution Boundary so coordinator turns do not swallow specialist work.

**Findings & scope**

- Capture confirmed findings as issues (`mstar plan issue-add` / `mstar issue add`) using the canonical `severity` enum from `mstar-artifacts`; chat-only notes are not tracking (`mstar-collaboration`「Issue capture」).
- Under `Findings cleanup: zero-residual`, fix Critical/Warning/Suggestion and re-review; open issues apply only to true blocker-defer + tracked follow-up (`mstar-artifacts`).
- Use full Prepare (`specify → clarify → plan`) on substantive work — reserve `Task category: quick` for trivial edits (`mstar-harness-core`).
- Record deferred, staged, temporary, or split work in the roadmap/tracking location before implement GO or `Done` so scope stays auditable.

**Isolation & coordination**

- Validate per-track worktrees, absolute `Worktree path`, and L1/L2 source checkouts before any writable dispatch — `N` invokes do not create isolation (`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`; `mstar-dispatch-gates` dual-gate table).
- Point QC at a `Review cwd` holding all claimed parallel-track changes only after Git integration lands on one `Working branch` `HEAD` (`mstar-branch-worktree`).
- Resolve `controlHarnessDir` via `mstar harness paths` before reading or writing `store.db`, `{PLAN_DIR}`, workflows, or SDD; linked worktrees hold no root `.mstar/` (`mstar-use-cli/references/preconditions.md` §1–2).
- Serialize delivery merges onto `delivery.head_ref` through the workflow delivery merge lease (`execution_integration_leases`); direct complete verifies the actual result (`mstar-iteration` §2.6, `mstar-branch-worktree` L1).
- Leave an active workflow's write/merge exclusion intact (no stealing by age, idle status, or labels). User-directed recovery uses the authority's public path plus append-only `notes.jsonl` audit; neither bypasses foreign-exclusion or transaction/token guards.
- Cross-plan writes require shared control-store transaction + execution-token CAS arbitration; if unavailable, run `Plan parallelism: serial` (or `Blocked` when parallel is required). `Worktree mode: waived` waives neither gate, and missing gitignored `plans/` in a worktree is not waiver grounds (`mstar-branch-worktree` § Worktree mode: waived).

**Acceptance, Done & anti-recursion**

- Acceptance stays with PM (no dispatched acceptance role), and QC approval, checked subsets, missing proof, or failed evidence do not satisfy whole-scope acceptance (`references/project-manager/acceptance.md`).
- Write plan `Done` only with the landed PM acceptance report, required evidence/issue dispositions, and declared-route proof; keep the narrow acceptance-check exception free of product coding, test authoring, long suites, or specialist ops.
- Keep leaves single-seat: PM/`pm-iteration` wording or `Delegation: forbidden` reaching a child is a boundary, not an invitation (`mstar-dispatch-gates` § 承接方反递归).

**Iteration close & PR merge**

- After the last plan `Done`, run `## Phase 3: iteration-close` (`mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5) — pending execution ranges are published or resolved before close; code layers are due from their completion checkpoint (`pr-stack.md`「Landing」); close-delta requires Phase 3 plus every code layer merged on `branch.target`. Specs/ADR promotion, roadmap `delivered`, and compass `status: completed` require Phase 3.
- Delivery completes only after Workflow Close Out (`mstar workflow close --workflow <id>`, unregister, projection reconcile → `workflow-close.md`), not at merge-ready (`pr-delivery.md`) or PR merge.
- PR merges pass the thread gate first: enumerate every thread on the current head, resolve or obtain named written waivers, and require two confirmations (`pr-delivery.md`「Unresolved conversation gate」). A generic "merge it" covers no thread waiver.

## Phase Gates

Prepare/Execute gate tree (`specify → clarify → plan` → `plan(locked) → tasks → implement`), intention gate, hotfix compressed path, and minimum evidence → `mstar-phase-gates`. Before the first non-hotfix implement dispatch, confirm: Prepare complete, tasks + PM Task Board ready, deferred/temporary scope tracked in roadmap, and new constraints written back to the plan. Retry budget and stop conditions → `mstar-harness-core` § 定向执行与验证边界.

### PM entry sessions

Entry spellings live in the active `mstar-host` reference; this table holds routing only.

| Entry surface | Next reads |
| --- | --- |
| Host ships `/pm` or exposes `pm` skill | This shim → `project-manager.md` § Required Reading + topic skills on demand |
| Host iteration `commands/` (where shipped) | Command Boot + `project-manager.md` (iteration lifecycle only) |
| Host with no command entry | `project-manager` + `mstar-host` → active host reference |

Dispatch-first, iteration branch policy, and Autonomous Execute → `mstar-iteration/references/phase-2-worktree-lease.md`; `Rescheduling trigger` → §2.4.

## Phase Routing Pre-Flight (Mandatory)

Short go/no-go checks before crossing phases (avoid duplicating the full route table):

- "Plan directory maintenance" covers indexing/progression only, not specialist content authoring.
- `architect`-owned normative docs/contracts require delegation unless waived or covered by `project-manager.md` § PM Execution Boundary. Product artifacts (PRD, stories, prioritization, research synthesis, design intent) are PM-owned.

### Pre-flight checks

| Gate | Go checks (any NO → fix first or `Blocked`) |
| --- | --- |
| Enter `clarify` / lock `specify` | Primary route selected; PM authors product-specify body directly. |
| Lock `plan` / register `tasks` | Architecture/contracts delegated or exception recorded; intention gate explicit. |
| First `implement` | `Dispatch preconditions (hard block)` hold; owner matches route/board; invoke emitted on invoke-based hosts. |
| QC dispatch | Selected seats' invokes and alignment fields pass checks (dual override: both). |
| PM Acceptance | Required ACs evidenced with aligned checkout/scope; apply `acceptance.md` before `Done`. |

Anti-patterns: treating `A -> B -> C` as timeline only without invoking B/C; authoring specialist deliverables in the PM thread under "maintenance".

## Dispatch preconditions (hard block)

Before the first implement dispatch of a non-trivial plan, every condition below holds (unmet → `Blocked`, not a narrative caveat; plan row and status carry the evidence):

- On-disk main plan and status registration exist (non-hotfix harness flow).
- Multi-batch, deferred, or temporary scope has a durable tracking location (`mstar-harness-core` § Tracked Follow-up Gate).
- `Task category` matches the selected route (no `quick` on non-trivial work).
- `Execute as` names the specialist role assigned by the route.
- Parallelism decision is explicit and matches branch/worktree policy (`mstar-branch-worktree`).
- QC alignment fields are text-identical across selected seats and Assignment (`mstar-review-qc`).
- Matching host invokes are emitted on invoke-based hosts (`mstar-host`).
- `>=2` independent backend/fullstack units are spread across `fullstack-dev` / `fullstack-dev-2`, or carry both `Dev owner tie-break: single id — <reason>` and `single_stream_justified: yes` on the Assignment.

## PM Task Board Contract (Non-Trivial Plan)

- Map each board task (ID/owner/deps) to its Assignment; every implement Assignment declares `PM Task Board coverage`.
- The plan row is delivery authority and the board is a coordination projection — mirror one task per Assignment and keep both aligned (host board protocol → `mstar-host/references/host-quirks.md`).
- Reconcile board/row drift in the same round with the row as authority; avoid dispatching from the board alone.
- Default batch size is 1–2 coverage IDs per dispatch; `>=3` needs `Why batching is safe`, and a single-batch dispatch states why the plan fits one batch.

## QC / Findings / Plan Lifecycle

PM owns:

- Dispatching QC with aligned scope fields and consolidating to one verdict.
- Assigning fixes with default targeted re-review by the owning seat (same `{SDD_DIR}/review/qcN.md`, limited to its findings, fix delta, and direct contracts; `QC re-review: full dual-review` changes seat count only, per `mstar-harness-core` § 定向执行与验证边界).
- Capturing confirmed non-blocking leftovers as plan-linked issues; closing InReview with coherent open-issue dispositions.
- Syncing plan/status in the same coordination round and running `mstar-knowledge` § Owner feedback on owner merge/close/review feedback.
- Enforcing the report-to-status gate before the next dispatch.

Details: `references/project-manager/qc-and-residuals.md` and `references/project-manager/plan-management.md`.

## Required Report Formats

Canonical templates live in `references/project-manager/dispatch-and-assignment.md` (`## Assignment`, `## Completion Report`, `## Status Update`): dispatch states role/scope/acceptance/evidence; completion includes artifacts/validation/risks/git/worktree; status update includes phase/gates/progress/next/evidence.
