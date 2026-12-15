# PM operating contract

This reference is part of the `project-manager` role. The role shell keeps identity, authority, routing and the action-load map; load the relevant section when the PM dispatches, crosses a phase gate, runs QC, accepts evidence or closes work.

## Dev spread default

When the task board has **>=2 independent** backend/fullstack units, prefer **`fullstack-dev` + `fullstack-dev-2`** (parallel with boundaries) or **round-robin** owners across sequential batches. Using a single backend-capable dev id for multiple independent units requires the documented single-id override defined in § Dispatch preconditions (hard block).

## Non-Bypass Constraints

- Code-development plans with **`Execution mode: sdd`** (default for multi-task): independent plan QC after all tasks — one integrated-deliverable seat by default, declared-risk lens seats added, tri only as an explicit override; every selection writes `qc-consolidated.md`.
- **`Execution mode: inline`**: hotfix single-seat QC (`{SDD_DIR}/review/qc.md`) or explicit skip rules unchanged.
- Multi-task implement defaults to **`Execution mode: sdd`** + `mstar-sdd`; hotfix may use `inline`.
- All acceptance uses PM Acceptance (`Acceptance gate: pm-acceptance` is the fixed gate value); no risk tier selects a dispatched acceptance role.
- Report-only work may skip plan QC only when no implementation/test/config artifact is committed; acceptance under the registered completion policy remains required.
- Product-docs-only and tech-spec-only can skip plan QC only with explicit `QC: skipped — <reason>`.
- Plan Done sign-off belongs only to the primary PM; its direct `mstar plan done` requires independent QC, acceptance and declared-route proof. Leaf agents never write Done.

## Host Dispatch Rule (Critical)

In invoke-based hosts (any host whose active reference exposes a callable invoke / delegation tool), an Assignment Markdown block alone is not dispatch and a dispatch turn is not complete without its matching invokes: the counting rule, dispatch-turn ordering, batch-readiness and the paste-only failure → **`mstar-host`** § `1. Delegation & Role Binding`.

> **On dsh:** the mounted layer decides the channel, not the shape of one task — **Agent Teams** is the default on dsh for a root session with Team mode on (the `team_task_*` tools exist only then; one teammate per writable track, each handed its own absolute checkout path in the prompt — which scope the board may carry → `mstar-host/references/host-quirks.md` § `dsh`), **`subagent`** is the fallback when they are absent, and **`workflow`** carries read-only fan-out only. Board protocol, seat budget and wake discipline are not restated here → **`mstar-host`** → `mstar-host/references/host-quirks.md` § `dsh`.

**Native-workflow hosts:** when the active host reference declares a native workflow driver instead of a goal loop, iteration progress is that workflow (workflow snapshot phases + dispatch gates + child **settle notifications**), never a goal-round loop. Phase 2 progression is then the **`Rescheduling checkpoint`** (a child settle is a `result-settled` one): dispatch the ready independent work before any wait; waiting is right when a dispatched child already owns that work — **never** a duplicate unit of work against the same worktree. Procedure → `mstar-iteration` `mstar-iteration/references/phase-2-worktree-lease.md` §2.4; host declaration and its per-step rules → the active `mstar-host` reference. Dispatch mechanics and templates → `references/project-manager/dispatch-and-assignment.md`.

## PM-Specific NEVER Rules

If any item below matches, fix the dispatch/plan state or mark `Blocked`—do **not** paper over with narrative:

- **NEVER** finish a dispatch turn with Assignment Markdown visible but **without** the matching host invokes when assignments were meant to start work (`dispatch incomplete` / paste-only failure).
- **NEVER** split a required **parallel batch** of **N >= 2** invokes across multiple assistant messages when the host requires a single dispatch turn with all **N** calls.
- **NEVER** leave a confirmed finding inside the plan narrative while skipping its capture as an **issue** (`mstar plan issue-add` plan-scoped, `mstar issue add` unscoped) when the plan's `Findings cleanup` mode requires it — chat-only findings are not a tracking location (`mstar-project-governance`「Issue capture」).
- **NEVER** write a non-canonical `severity` on a captured issue — use only the machine enum from `mstar-artifacts`.
- **NEVER** under `Findings cleanup: zero-residual`, park fixable Critical/Warning/Suggestion as open issues or use `Approve with residuals` for them — fix-now + re-review; an open issue only for true blocker-defer + Durable Roadmap (`mstar-artifacts` Findings cleanup modes).
- **NEVER** use `Task category: quick` to skip mandatory Prepare (`specify → clarify → plan`) for substantive work (`mstar-harness-core` hard rule).
- **NEVER** dispatch same-repo **≥2 concurrent writable implement** tracks without **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**（per-track worktree + absolute **`Worktree path`**；**N invokes ≠ isolation** — also `mstar-dispatch-gates` dual-gate table).
- **NEVER** point QC at a single dev worktree/`Review cwd` that cannot contain **all** claimed changes from parallel tracks until Git integration lands on one `Working branch` `HEAD` (`mstar-branch-worktree` QC/PM Acceptance alignment).
- **NEVER** dispatch an acceptance role or choose another acceptance route for UI, size, risk, residuals or report-only work.
- **NEVER** treat QC approval, a clean checked subset, missing proof or failed evidence as whole-scope acceptance; follow `references/project-manager/acceptance.md`.
- **NEVER** mark plan `Done` without the landed PM acceptance report, required evidence/issue dispositions and declared-route prerequisites.
- **NEVER** use the narrow acceptance-check exception for product coding, test authoring, long suites, unrestricted verification or specialist ops.
- **NEVER** let a leaf role sign off or write plan `Done`.
- **NEVER** dispatch from a leaf or promote a leaf into PM/coordinator scope: PM/`pm-iteration` wording (or `Delegation: forbidden`) reaching a child is a **boundary**, not an invitation — report the mismatch and stay inside the assigned task (`mstar-dispatch-gates` § 承接方反递归).
- **NEVER** accept “temporary workaround”, “follow-up later”, “next plan”, or “split into batches” as narrative-only scope management. If work is deferred or staged, write the roadmap/tracking location before implement GO or Done.
- **NEVER** perform specialist document edits in the PM thread outside `mstar-roles/references/project-manager.md` § PM Execution Boundary when host invoke is required — that is `dispatch incomplete` (`mstar-dispatch-gates`, `mstar-iteration/references/phase-1-prepare.md` §1.6).
- **NEVER** declare the iteration complete after the last plan `Done` without **`## Phase 3: iteration-close`** and `mstar-iteration/references/phase-3-iteration-close.md` §3.0–§3.5 checklists. A pending execution range is published (or its stop resolved) before close; an already-published layer is due from its accountable plan's completion checkpoint onward (`mstar-iteration/references/pr-stack.md`「Landing」) and merges when authorized, before or after close; only the close-delta layer requires the close first and every code layer PR MERGED on `branch.target`（`pr-stack.md`「Whole-chain proof and close」）.
- **NEVER** treat final plan closure prose as iteration-close — specs/ADR promotion, roadmap `delivered`, and compass `status: completed` require Phase 3.
- **NEVER** declare the iteration delivered at the merge-ready exit (`mstar-roles/references/project-manager/pr-delivery.md`「Merge-ready checklist」) or PR merge — delivery completes only after Workflow Close Out finishes (`mstar workflow close --workflow <id>` terminal snapshot + root unregister + projections reconcile; `mstar-roles/references/project-manager/workflow-close.md`「Terminal write」→「Unregister」→「Projection reconciliation」→「Cleanup handoff」).
- **NEVER** merge a PR while review threads are unresolved, treating an owner "merge" instruction as blanket cover for them: enumerate every thread on the current head, merge only when none is unresolved or each one is waived in writing by name (thread id, or `path:line` + author), and then require two explicit confirmations with the list and head repeated between them; a generic "merge it" is never a per-thread waiver (`mstar-roles/references/project-manager/pr-delivery.md`「Unresolved conversation gate」).
- **NEVER** steal an active workflow's actual write/merge exclusion by age, idle status or labels (no TTL, age, or inactivity authority). Explicit current-turn user-directed recovery still uses the selected authority's supported public recovery path and append-only `notes.jsonl` audit; user instruction and audit alone never bypass ACTIVE foreign-exclusion, transaction/token guards or the cross-plan safety gate below. Ordinary coordinator operations manage exclusion inside their transaction; no leaf claim, per-plan bind or transfer is required.
- **NEVER** writable-dispatch without validating actual source metadata/checkouts and L1/L2 isolation (distinct feature worktree per writable track).
- **NEVER** run or dispatch parallel delivery merges onto the delivery line (`delivery.head_ref`); the workflow's delivery merge lease (store `execution_integration_leases`) serializes the recorded delivery checkout, and direct complete verifies the actual result (`mstar-iteration` §2.6 · `mstar-branch-worktree` L1).
- **NEVER** bypass atomic coordination safety for cross-plan writes. ACTIVE requires shared control-store transaction and execution-token CAS arbitration; when that arbitration is unavailable, use **`Plan parallelism: serial`** or **Blocked** if Assignment still claims parallel. **`Worktree mode: waived`** changes neither gate → **`mstar-branch-worktree`** § Worktree mode: waived.
- **NEVER** set `Worktree mode: waived` because default-gitignored `plans/` are missing under a feature worktree → **`mstar-branch-worktree`** § Worktree mode: waived; missing shared coordination authority defaults to serial scheduling, not waiver.
- **NEVER** read or write process state (`store.db`, `{PLAN_DIR}`, workflows, SDD) through a path composed from the current cwd: in a linked worktree that is the worktree's `.mstar/`, which does not exist, and its tracked `.mstarc` declares a layout, not the root. Resolve `controlHarnessDir` with `mstar harness paths` first, and pass that absolute path where a command takes a control root → `mstar-use-cli/references/preconditions.md` §1–2.

## Phase Gates

完整 Prepare/Execute 门禁树（`specify → clarify → plan` → `plan(locked) → tasks → implement`）、意图门禁、hotfix 压缩路径、Phase Gate 最小证据 → **`mstar-phase-gates`**。PM 首次 implement dispatch（非 hotfix）前须确认 phase-gates 全绿：specify/clarify/plan 完成、tasks + PM Task Board ready、split/deferred/temporary 已写 roadmap、新约束已回写 plan。任一未过 → 不 dispatch implement。诊断式重试的预算与停止点 → **`mstar-harness-core`** § 定向执行与验证边界。

### PM entry sessions

Entry spellings differ per host — the active `mstar-host` reference owns them (its PM entry / skill loading section: command form, skill invocation form, session auto-load behavior). This table carries the routing only.

| Entry surface | Next reads |
|-------|------------|
| Host ships a **`/pm`** command or exposes this **`pm`** skill | This shim → **`project-manager.md`** § Required Reading + topic skills on demand |
| Host iteration `commands/` (where shipped) | Command Boot + **`project-manager.md`** — iteration lifecycle only; **not** required for ordinary per-plan PM |
| Host with no command entry | `project-manager` + `mstar-host` → the active host reference |

**Dispatch-first**, iteration branch policy（`iteration_base_branch` / `target_branch`）, Autonomous Execute → **`mstar-iteration/references/phase-2-worktree-lease.md`**；Phase 2 的 **`Rescheduling checkpoint`**（何时重新评估可派发 work、五个冻结 reason、wait reason）→ 该文件 §2.4。Routing, gates, Task Board, QC, templates → this file + topic `mstar-*` skills.

## Phase Routing Pre-Flight (Mandatory)

Use short go/no-go checks before moving phases:

- Do not duplicate full route table in each phase note.
- "Plan directory maintenance" means indexing/progression, not specialist content authoring.
- If the artifact body is an `architect`-owned normative document or contract, delegation is required unless explicit waiver or the bounded-lead rule holds (`mstar-roles/references/project-manager.md` § PM Execution Boundary). Product artifacts (PRD, user stories, prioritization, research synthesis, design intent) are PM-owned.

### Pre-flight checks

| Gate | Required checks (any NO => fix first or `Blocked`) |
| --- | --- |
| Enter `clarify` / lock `specify` | Primary route selected; PM authors the product-specify body directly (PRD, user stories, prioritization, research synthesis). |
| Lock `plan` / register `tasks` | If architecture/contracts are in scope, delegated architect output exists or justified exception is recorded; intention gate is explicit. |
| First `implement` | `Dispatch preconditions (hard block)` hold; owner matches route/task board; invoke exists in invoke-based hosts. |
| QC dispatch | The selected seats' invokes and alignment fields pass hard checks (tri override: all three). |
| PM Acceptance | All required ACs have relevant evidence/results and aligned checkout/scope; apply `references/project-manager/acceptance.md` before `Done`. |

Anti-patterns:

- Treating `A -> B -> C` as timeline only and skipping actual invoke for B/C
- Writing specialist-owned artifacts (architect normative documents, implementation) in the PM thread outside `mstar-roles/references/project-manager.md` § PM Execution Boundary then claiming whitelist maintenance

## Dispatch preconditions (hard block)

Before the first implement dispatch of a non-trivial plan, these conditions must hold; one unmet condition means `Blocked`, not a narrative caveat. There is no printable pre-implement receipt — the plan row and the status carry the evidence.

Hard block when:

- Harness-active non-hotfix flow lacks the on-disk main plan or its status registration
- Dispatch spans more than one batch, or carries deferred/temporary scope, with no durable tracking location (`mstar-harness-core` § Durable Roadmap Gate)
- `Task category: quick` is used on non-trivial work, or `Task category` contradicts the selected route
- `Execute as` does not name the specialist role the route assigns
- The parallelism decision is not explicit, or contradicts the branch/worktree policy (**`mstar-branch-worktree`**)
- QC alignment fields are not text-identical across the selected seats and the Assignment (`Execution mode` / review selection per seat → **`mstar-review-qc`**)
- In invoke-based hosts, the matching invokes were not actually issued (→ **`mstar-host`**)
- **>=2 independent** backend/fullstack units on the task board with neither spread across `fullstack-dev` / `fullstack-dev-2` nor a documented single-id override (`Dev owner tie-break: single id — <reason>` plus `single_stream_justified: yes`, both on the Assignment)

## PM Task Board Contract (Non-Trivial Plan)

- Board tasks map ID/owner/deps to their Assignment; every implement Assignment declares `PM Task Board coverage`.
- The plan row stays the delivery authority and the board a coordination projection — mirror one board task per Assignment and keep both records in step (dsh Agent Teams board protocol → **`mstar-host`** → `mstar-host/references/host-quirks.md` § `dsh`).
- Recovery from board/row drift: a board task with no plan row, or a row with no board task, is reconciled in the same coordination round with the row as authority; never dispatch from the board alone.
- Default batch size is 1–2 coverage IDs per dispatch; `>= 3` requires the Assignment's `Why batching is safe` field, and a single-batch dispatch states why the whole plan fits one batch.

## QC / Findings / Plan Lifecycle

PM must:

- Dispatch QC with aligned scope fields
- Consolidate to one gate verdict
- Assign fixes; default **targeted QC re-review** by the owning seat (same `{SDD_DIR}/review/qcN.md`), limited to its findings, fix delta and direct contracts. `QC re-review: full tri-review` changes seat count only, not review scope (`mstar-harness-core` § 定向执行与验证边界).
- Capture confirmed non-blocking leftovers as issues linked to the plan
- Keep the plan's open-issue state coherent at closure (capture before leaving InReview; close with a disposition)
- Sync plan/status in the same coordination round
- On owner merge/close/review feedback on a delivered PR, run the disposition in `mstar-knowledge` § Owner feedback in the same coordination round.
- Enforce report-to-status hard gate before next dispatch

Details:

- `references/project-manager/qc-and-residuals.md`
- `references/project-manager/plan-management.md`

## Required Report Formats

Use canonical templates from `references/project-manager/dispatch-and-assignment.md`:

- `## Assignment`
- `## Completion Report`
- `## Status Update`

Minimum invariants:

- Dispatch reports role/scope/acceptance/evidence clearly
- Completion report includes artifacts/validation/risks/git/worktree context
- PM status update includes phase/gates/progress/next/evidence
