# Host Plan-Mode Bridge

Load **`mstar-harness-core`** first, then **`mstar-host`**, the active `references/hosts/<host>.md`, and this bridge whenever any host Plan mode is active. Before creating durable plan state, also load **`mstar-conventions`** and **`mstar-artifacts`** (plus **`mstar-phase-gates`** for non-hotfix Prepare gates). On conflict, **`mstar-harness-core`** wins.

## UX mirror and authority

Host Plan mode artifacts (session plan files and native checklists) are **session UX mirrors only**. The SSOT is `{RUNS_DIR}/<run-id>/ledger.json` for execution state plus `{PLAN_DIR}/<plan-id>-<name>.md` for the authored plan; the iteration compass remains the authored iteration artifact. Read state via `mstar run status --run <id>`, `mstar status snapshot`, or `mstar planboard show`. Mutate state only through public `mstar run` / `mstar planboard` verbs and plan-file edits.

Priority: (1) user instructions this turn > (2) project `AGENTS.md` / `CLAUDE.md` > (3) run ledger + authored plan > (4) host session plan / UI. Omit host plan URIs from Assignment `plan_path`, **Context Loaded**, or Completion Reports when `{PLAN_DIR}/<plan-id>-<name>.md` applies. Never invoke host Todo tools; keep host plan bodies and the authored plan aligned in the same coordination round. Host approval is not harness `Done`.

## Bootstrap and plan steps

Before the first formal plan, discover `{HARNESS_DIR}` / `{PLAN_DIR}` per `mstar-conventions`, then initialize directories and gitignore with `mstar harness init` and upgrade/initialize collaboration storage with `mstar store upgrade --operator <name>`. Put these bootstrap steps first in the Plan-mode plan and complete them before marking implementation `InProgress`:

| Step ID | Goal | Outcome |
|---|---|---|
| `harness-init` | Bootstrap harness root | `{HARNESS_DIR}/`, `{PLAN_DIR}/`, gitignore via `mstar harness init`; collaboration storage via `mstar store upgrade --operator <name>` |
| `mirror-plan` | Write authored SSOT plan | `{PLAN_DIR}/<plan-id>-<name>.md` with frontmatter, task checkboxes (`- [ ]`), and `Roadmap / deferred scope` when staged |
| `run-init` | Initialize file-native run | `{RUNS_DIR}/<run-id>/ledger.json` + `ledger.md` + `merge.lock` via `mstar run init --id <run-id> --plan <plan-id>` |

For standalone development use `mstar-prepare` within these steps. Keep trial and feedback in the same carrier; mirror them in the main plan when permitted. If writes or invokes are restricted, resume at the first missing decision or artifact after the host transition. Build alone confirms neither the goal nor the design.

## Build and Exit resume contract

Host **Build** / `ExitPlanMode` / `/plan` resolve switches from planning to Agent execution without replaying the `pm` entry or loading role skills automatically. Before any product-code edit on resume:

1. Reload `mstar-harness-core` → `mstar-host` → this bridge; resume as `pm` for coordination and dispatch only.
2. Read SSOT state via `mstar run status --run <id>` / `mstar status snapshot` / `mstar planboard show`, trusting them over host plan UI or chat summaries.
3. Require a valid PM Assignment (`execute_as`, `delegation`, SSOT `plan_path`, and exactly one branch form — `working_branch` or `branch_policy` → `mstar-branch-worktree` § Assignment 要求（PM）; template → `mstar-dispatch-gates/references/dispatch-and-assignment.md`) for every writable task, or return `Blocked` until repaired.

The parent Build session may maintain plans/status, route decisions, author Assignments and dispatch subagents; direct execution follows `skills/pm/SKILL.md` § `PM Execution Boundary` (bounded `facts-in-context` stay-in-lead units only when preserved controls hold, with a recorded `DelegationDecision`; narrow PM Acceptance checks → `skills/pm/references/acceptance.md`).

## Task completion gate

Host plan approval is **not** Morning Star `Done` (primary-PM authority + PM Acceptance → `skills/pm/references/acceptance.md`). Before marking an implementation task complete:

1. **Commit:** commit on the authorized frontmatter `working_branch` using configured Git identity (missing identity → `Blocked`; Git red lines → `mstar-roles/references/_shared/leaf-executor-core.md`).
2. **SSOT state:** mark `- [x]` on the matching line in `{PLAN_DIR}/<plan-id>-<name>.md` and record progress via `mstar run track --run <id>` / `mstar planboard`; never raw-write the run ledger.
3. **Evidence:** record `git log -1 --format='%h %an <%ae>'` in the Completion Report **Git** section (or plan-mode status note).

## `mstar-iteration` Phase 1 in Plan mode

Iteration Phase 1 uses a prototype-first exception to early formal dual-write (`mstar-iteration/references/phase-1-prepare.md` §1.2–§1.6):

- **Single session carrier:** keep one host plan carrier holding research, prototype links/revisions, feedback, recommended `iteration_base_branch` / `target_branch` (no silent `main`/`master`), and pending preparation steps; update it in place and consolidate duplicates when permissions permit.
- **Prototype-first checkpoint:** persist and present the plain-language visual HTML prototype under §1.2.5 and iterate until the user approves the **current revision**. Only after formal compass/plans are ready, initialize the run, acquire the coordinator seat, and run `direction-lock` before Review & Edit.
- **Independent permission & recovery gate:** design approval is not Build or implementation permission. If Plan mode restricts writes or required invokes, record pending prototype/steps in the same carrier, explain that no prototype checkpoint passed, and ask the user to trigger Build / exit / resolve for **prototype preparation only**, then reload PM context on the same carrier.
- **Selected Review & Edit order:** record `architect` and `writing-specialist` include/skip rationales, reuse prototype contributions, invoke selected roles sequentially (`writing-specialist` last), then execute PM lock and the delivery-worktree step after actual returns. PM owns product editing directly.

## Host Plan-Control Delta

| Host | Plan controls & UX | Bridge specifics |
|---|---|---|
| `cursor` | `CreatePlan` + `SwitchMode` / `Build` | One `CreatePlan` URI per Phase 1 session; verify authored plan, run status, bootstrap steps and `Roadmap / deferred scope` before `SwitchMode` → Agent |
| `kimi` | `EnterPlanMode` / `ExitPlanMode`, `/plan on` | Read-only exploration + `AskUserQuestion` for blocking gaps; `ExitPlanMode` locks plan or resumes Phase 1 prototype preparation on the same carrier |
| `zcode` | `EnterPlanMode` / `ExitPlanMode` | Draft via `ExitPlanMode`; track updates in authored plan checkboxes and run ledger, not host Todo tools |
| `omp` | `/plan`, plan-yolo / prewalk, `ask` | Native resolve approves plan (not casual `ask`); model switches do not waive gates; native task worktrees stay orthogonal to L1 worktree isolation |
| `stepcode` | `/plan` | Follow this bridge with native resolve and live clarify tools; `/goal` remains a UX projection |
| `agy`, `codex`, `qoder` | `--mode plan`, `/plan`, `EnterPlanMode` / `ExitPlanMode` | Follow this bridge with native exit/resolve and live clarify tools; no host Todo tools |
