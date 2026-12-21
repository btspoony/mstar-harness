# Host Plan-Mode Bridge

Load **`mstar-harness-core`** first, then **`mstar-host`**, the active section of `references/host-quirks.md`, and this bridge whenever any host Plan mode is active. Before creating or registering any durable plan state, also load **`mstar-conventions`** and **`mstar-artifacts`** (plus **`mstar-phase-gates`** for non-hotfix Prepare gates). On conflict, **`mstar-harness-core`** wins.

## Dual-write SSOT and priority

Host Plan mode artifacts (session plan files and native checklists) are **session UX mirrors only**. Under ACTIVE execution authority, `{HARNESS_DIR}/store.db` owns registry, workflow, plan, session, and lease rows, while `{PLAN_DIR}/<plan-id>-<name>.md` and the iteration compass remain the authored SSOT artifacts. Read state via `mstar status validate` and `mstar plan status`, and mutate state only through public `mstar` verbs (execution-era file status writes refuse with `execution.consumer-not-ready` / `execution.direct-write-refused`; lifecycle authority → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`).

Priority order: (1) user explicit instructions this turn > (2) project `AGENTS.md` / `CLAUDE.md` > (3) `store.db` + `{PLAN_DIR}/<plan-id>-<name>.md` > (4) host session plan / UI. Omit host plan URIs from Assignment `plan_path`, **Context Loaded**, or Completion Reports whenever `{PLAN_DIR}/<plan-id>-<name>.md` applies; track execution progress in Morning Star's own `store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md` without invoking host Todo tools, and keep host plan bodies and `{PLAN_DIR}` mirror plans aligned in the same coordination round.

## Bootstrap init and plan steps

Before the first formal plan: discover `{HARNESS_DIR}` / `{PLAN_DIR}` per `mstar-conventions`, initialize directories and gitignore via `mstar harness init`, and activate the store via `mstar store init` (a checkout holding execution-era files first follows the published prior release line bridge in `docs/migration-6.0.md`).

Include these three bootstrap steps first in the Plan-mode plan (such as `CreatePlan` or the session plan outline), in order, and complete all three on disk/store before marking any implementation task `InProgress`:

| Step ID | Goal | On-disk / store outcome |
|---|---|---|
| `harness-init` | Bootstrap harness root | `{HARNESS_DIR}/`, `{PLAN_DIR}/`, gitignore via `mstar harness init`, plus ACTIVE `mstar store init` |
| `mirror-plan` | Write SSOT main plan | `{PLAN_DIR}/<plan-id>-<name>.md` with frontmatter, task checkboxes (`- [ ]`), and `Roadmap / deferred scope` when staged |
| `spec-register` | Register in ACTIVE store | Workflow/plan rows via `mstar plan run` and prepared inputs via `mstar plan prepare` (after mirror plan exists) |

For standalone development use `mstar-prepare` within these steps. Keep the trial and feedback in the same carrier; mirror them in the main plan when permitted. If writes or invokes are restricted, resume at the first missing decision or artifact after the host transition. Build alone confirms neither the goal nor the design. The iteration-only package and formal editing chain do not apply.

## Build and Exit resume contract

Host **Build** / `ExitPlanMode` / `/plan` resolve switches from planning to Agent execution without replaying `/pm` or loading role skills automatically. Before any product-code edit on resume:

1. Reload `mstar-harness-core` → `mstar-host` → this bridge, and resume as `project-manager` for coordination and dispatch only.
2. Read SSOT state via `mstar status validate` and `mstar plan status`, trusting them over host plan UI or chat summaries.
3. Require a valid PM Assignment (`execute_as`, `delegation`, SSOT `plan_path`, and exactly one branch form — `working_branch` or `branch_policy` → `mstar-branch-worktree` § Assignment 要求（PM）; template → `mstar-roles/references/project-manager/dispatch-and-assignment.md`) for every writable task, or return `Blocked` until repaired.

The parent Build session may maintain plans/status, route decisions, author Assignments, and dispatch subagents; direct execution follows `mstar-roles/references/project-manager.md` § `PM Execution Boundary` (bounded `facts-in-context` stay-in-lead units are allowed only when preserved controls hold, with a recorded `DelegationDecision`; narrow PM Acceptance checks → `mstar-roles/references/project-manager/acceptance.md`).

## Implement task completion gate

Host plan approval is **not** Morning Star `Done` (primary-PM authority + PM Acceptance → `mstar-roles/references/project-manager/acceptance.md`). Before marking any implementation task complete in `{PLAN_DIR}` or `store.db`:

1. **Commit:** `git add` + `git commit` on the authorized front matter `working_branch` for that task id using configured git identity (missing identity is `Blocked`; Git red lines → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes) and `mstar-roles/references/fullstack-dev-shared.md`).
2. **SSOT checkbox & store:** mark `- [x]` on the matching line in `{PLAN_DIR}/<plan-id>-<name>.md` and update state via the public `mstar plan` verb (`notes.jsonl` stays append-only).
3. **Evidence:** record `git log -1 --format='%h %an <%ae>'` in Completion Report **Git** (or the plan-mode status note).

## `mstar-iteration` Phase 1 in Plan mode

Iteration Phase 1 uses a prototype-first exception to early formal dual-write (`mstar-iteration/references/phase-1-prepare.md` §1.2–§1.6):

- **Single session carrier:** create and keep one host plan carrier holding research, prototype links/revisions, feedback, recommended `iteration_base_branch` / `target_branch` (no silent `main`/`master`), and pending preparation steps; update it in place and consolidate any duplicate if permissions permit.
- **Prototype-first checkpoint:** persist and present the plain-language visual HTML prototype under §1.2.5 and iterate on the same prototype until the user explicitly approves the **current revision** (feedback-close or prior-version approval does not authorize drafting; explicit autonomous mode retains an appropriate prototype with rationale). Only after formal compass/plans are ready, register the running workflow, acquire the coordinator seat, and run the `direction-lock` anchor before Review & Edit.
- **Independent permission & recovery gate:** design approval is not Build or implementation permission; obey real Plan-mode write/invoke limits without bypassing via shell or child sessions. If Plan mode restricts package writes or required role invokes, record the pending prototype/steps in the same carrier, explain that no prototype checkpoint has passed, ask the user to trigger the host's Build / exit / resolve control to continue **prototype preparation only**, then reload PM context on the same carrier.
- **Selected Review & Edit order:** record `architect` and `writing-specialist` include/skip rationales, reuse prototype contributions, invoke selected roles sequentially (`writing-specialist` last when selected), then execute PM lock and the delivery-worktree step after actual returns. PM owns product editing directly.

## Host Plan-Control Delta

| Host | Plan controls & UX | Bridge specifics |
|---|---|---|
| `cursor` | `CreatePlan` + `SwitchMode` / `Build` (`rules/mstar-cursor-plan-mode.mdc`) | Single `CreatePlan` URI per Phase 1 session; verify mirror plan, `mstar status validate` / `mstar plan status`, bootstrap prefix steps, and `Roadmap / deferred scope` before `SwitchMode` → Agent |
| `kimi` | `EnterPlanMode` / `ExitPlanMode`, `/plan on` | Read-only exploration + `AskUserQuestion` for blocking gaps only; `ExitPlanMode` locks plan or resumes Phase 1 prototype preparation on the same carrier |
| `zcode` | `EnterPlanMode` / `ExitPlanMode` | Draft plan surfaced via `ExitPlanMode`; track execution updates in `{PLAN_DIR}` checkboxes and `store.db` rows rather than host Todo tools |
| `omp` | `/plan`, plan-yolo / prewalk, `ask` | Native resolve approves plan (not casual `ask`); plan-yolo model switches do not waive gates; native task worktrees stay orthogonal to L1 `Worktree path` / leases |
| `stepcode` | `/plan` | Follow this shared bridge directly with the native resolve control and live clarify tools; `/goal` remains a UX projection, not harness authority |
| `agy`, `codex`, `qoder` | `--mode plan` (`agy`), `/plan` (`codex`), `EnterPlanMode` / `ExitPlanMode` (`qoder`) | Follow this shared bridge directly with the host's native exit/resolve control and live clarify tools (no host Todo tools) |
