# Plan-Mode Bridge Core (shared)

> **Load order**: Read **`mstar-harness-core`** first, then **`mstar-host`** and the host reference + this bridge. When plan management is required, also read **`mstar-conventions`** and **`mstar-artifacts`** before creating or claiming any durable plan state. Path symbols `{HARNESS_DIR}`, `{PLAN_DIR}`, `{SPECS_DIR}` are defined in `mstar-conventions`. On conflict, **`mstar-harness-core`** wins.

Each per-host bridge (`cursor-plan-mode-bridge.md`, `kimi-plan-mode-bridge.md`, `zcode-plan-mode-bridge.md`, `omp-plan-mode-bridge.md`) loads this core and adds its host-specific plan UX (plan tooling, approval gate, todo UI, command surfaces). Codex and Antigravity CLI (`agy`) Plan modes read this core directly via `references/codex.md` and `references/agy.md` (no separate per-host plan bridge; the `/goal` rule is host-agnostic in `mstar-host` SKILL.md).

## Dual-write SSOT rule

The host **Plan mode** (session plan file, todos, UI) is a **session UX mirror**. Under ACTIVE, Morning Star execution authority is `{HARNESS_DIR}/store.db`: registry/workflow/plan rows, sessions, leases and frozen inputs — one of the four authority lanes, the disposable one: it owns only the active working set, and durable results are promoted into Git or collaboration before `mstar workflow discard` removes a terminal lifecycle's rows. The main plan in `{PLAN_DIR}/<plan-id>-<name>.md` and iteration compass remain authored artifacts. Read state via `mstar status validate` / `mstar plan show`; mutate only through public workflow/plan verbs. A control root with no ACTIVE store has no execution authority: bootstrap it with `mstar harness scaffold` + `mstar store init` (or `mstar store init --discard-legacy` to retire execution-era files that still sit at the harness root), or track the work in conversation (no-plan mode) — the retired file route's `status.json` / snapshot reads and writes refuse (`execution.consumer-not-ready` / `execution.direct-write-refused`). Never treat host UI alone as handoff.

**Iteration Phase 1 exception**: until the current-design prototype checkpoint passes, the session carrier is not a formal plan to mirror/register. Use § `mstar-iteration Phase 1 in Plan mode` below instead of the early formal dual-write/bootstrap sequence. Initialization and every package write still obey actual host permissions.

### Priority (hard)

1. User explicit instructions (this turn)
2. Project `AGENTS.md` / `CLAUDE.md`
3. **store.db execution authority + authored `{PLAN_DIR}` plan**
4. Host session plan / todos / UI (session UX mirror) — the host bridge names its surfaces

**NEVER** cite only a host plan path / session todo list / chat summary in the Assignment front matter `plan_path`, **Context Loaded**, or Completion Report when `{PLAN_DIR}/<plan-id>-<name>.md` should exist.

## Before the first plan (bootstrap init)

1. **Read** (minimum): `mstar-conventions`, `mstar-artifacts` (SKILL.md); Prepare gates from `mstar-phase-gates` if not hotfix.
2. **Discover** `{HARNESS_DIR}` / `{PLAN_DIR}` per `mstar-conventions` (`.mstar/` + `.mstar/plans/`; `.agents/` holds tracked corpora only and is never a harness root).
3. **Initialize** absent directories and process-artifact gitignore per `mstar-conventions` (`mstar harness scaffold`), then create/activate the store (`mstar store init`, or `mstar store init --discard-legacy` to retire leftover execution-era files first). Full PM checklist: `mstar-roles/references/project-manager/plan-management.md`.

## Build resume contract

Host **Build** / plan approval resumes the current plan in Agent mode. Do **not** assume it replays `/pm` or re-enters a role skill automatically.

First action after Build, before product-code edits:

1. Reload the harness entry: `mstar-harness-core` → `mstar-host` host reference → this bridge.
2. If the plan is a Morning Star plan, resume as `project-manager` for coordination and dispatch only.
3. Read the authored SSOT plan and state through `mstar status validate` / `mstar plan show`; use them over host UI.
4. For each implement/code todo, require a PM Assignment whose front matter declares `execute_as`, `delegation`, the SSOT `plan_path`, and one branch form (`working_branch` or `branch_policy`). The branch declaration is required because the dispatch is writable — only a read-only `scout` / `explore` orientation may omit it — and is refused when both forms appear. Branch-form contract and its control-domain variant → **`mstar-branch-worktree`** § Assignment 要求（PM）; key set → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical).
5. If the Assignment or SSOT state is missing, report **Blocked** and repair the harness state before implementation.

Allowed in the parent Build session: plan/status maintenance, routing decisions, Assignment writing, and host task dispatch.

Not allowed in the parent Build session: product implementation, test authoring, QC execution, deployment or specialist ops. PM Acceptance permits only the named short bounded checks defined in `mstar-roles/references/project-manager/acceptance.md`; Build grants no broader execution authority.

## CreatePlan: fixed bootstrap todos (prefix)

**Emit these three todos first**, in order, **before** any implement / code todos. Do **not** mark implement todos in progress until all three are **done**.

| Todo ID (use in title) | Goal | On-disk outcome |
|------------------------|------|-----------------|
| **`harness-init`** | Bootstrap harness tree | `{HARNESS_DIR}/`, `{PLAN_DIR}/`, process-artifact gitignore via `mstar harness scaffold`, then `mstar store init` for the ACTIVE store |
| **`mirror-plan`** | SSOT main plan file | `{PLAN_DIR}/<plan-id>-<name>.md` with task checkboxes aligned to the host plan body |
| **`spec-register`** | Register plan in SSOT | ACTIVE registry/workflow/plan rows via `mstar workflow register`, prepared inputs via `mstar plan prepare`; the plan document already exists, because registration reads it |

`spec-register` is an authorized domain operation (engine producer primitives), declares the workflow's delivery kind, and blocks implementation until complete — plan-mode resumes owe the same registration obligation. Semantics → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`.

After the host plan is created, keep the host plan body and mirror file **in sync** when scope changes (update both in the same coordination round).

## Implement todo completion gate (every code todo)

**Before marking the todo done:**

1. **Commit**: `git add` + `git commit` on the authorized front matter `working_branch` for this **task id** (one commit per task unless PM explicitly allowed batched commits in Assignment).
   Each todo's commit uses the configured identity; missing/failing identity is Blocked, never fabricate or use `-c` identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).
2. **Plan checkbox**: Set `- [x]` on the matching line in `{PLAN_DIR}/<plan-id>-<name>.md`.
3. **Execution state** (PM only): use the appropriate public `mstar plan` verb for store-backed status; append notes through the authorized notes ledger operation. Keep `notes.jsonl` append-only; never patch ACTIVE status/snapshot files.
4. **Evidence**: Record real `git log -1 --format='%h %an <%ae>'` in Completion Report **Git** (or the plan-mode status note if executing as PM in Plan mode).

**NEVER**

- Mark implement todos done without a commit when tracked files changed.
- Batch all work into one closing commit unless PM documented an exception.
- Mark plan-level `Done` without primary-PM authority and completed evidence-backed PM Acceptance (`mstar-roles/references/project-manager/acceptance.md`).

Dev-role NEVER rules also apply when executing as implementer: `mstar-roles/references/fullstack-dev-shared.md` (Git NEVER).

## `mstar-iteration` Phase 1 in Plan mode (shared gate)

- **Single session-plan carrier**: keep one host plan file/URI (or the same permitted draft carrier when no host file exists). Before prototype approval, it carries research, prototype links/revision, feedback, recommended branch policy and pending todos — not formal compass/guides/plans/specs. Update it in place; a package prototype is a design artifact, not a second executable plan. If a duplicate carrier exists, consolidate into the original and remove the duplicate only when file permissions allow it.
- **Prototype first**: follow **`mstar-iteration/references/phase-1-prepare.md` §1.2 → §1.2.5 → §1.3–§1.5**. Interactive preparation persists and presents a plain-language visual HTML in the iteration package; feedback → communication → same-prototype update → re-presentation repeats until explicit approval of the **current revision**. Feedback-close and earlier-version approval do not authorize drafting. An explicit autonomous opt-in retains an appropriate HTML/Markdown/JSON prototype with rationale and autonomous disposition, without routine human sign-off. Once formal compass/plans are ready, register the running workflow, acquire this session's coordinator seat, and only then run the required `direction-lock` action before Review & Edit; it is not a pre-draft reservation.
- **Permissions are independent gates**: prototype design approval does not authorize Build / implementation. Obey the host's real Plan-mode write and invoke permissions; no shell, alternate tool, child or second plan may bypass them. Optional prototype specialist contributions occur only when invoke is allowed. Formal drafting follows the prototype checkpoint; Review & Edit and the delivery-worktree step remain deferred until the host Build / `ExitPlanMode` / resolve gate permits them.
- **Supported permission recovery**: if Plan mode only permits its session-plan file, retain the pending prototype path, design intent and next steps there; explain that no package prototype has been persisted/presented and no design gate has passed. Ask the user to use the active host's normal Build / exit / resolve control to continue **prototype preparation only**, not to approve an unseen design or start product implementation. Resume the same carrier in PM context, persist/show the prototype, finish its design checkpoint, then draft and invoke selected reviewers. If invoke is still unavailable, resume through a host entry exposing the required role tools, retaining the existing artifact paths; report the exact missing capability rather than fake returns.
- **Selected Review & Edit**: follow §1.6 — record product-manager / architect include/skip reasons and reuse prototype contributions; invoke selected roles sequentially in that order, then mandatory writing-specialist last. No fake skip receipts, omitted-role markers or unresolved blocking questions. PM lock and the delivery-worktree step follow actual returns.
- Prepare (`specify → clarify → plan`) still applies. Recommended `iteration_base_branch` / `target_branch` (+ rationale) goes into the carrier without silent `main`/`master` defaults. Formal plans reference the prototype through existing `metadata.iteration_refs`.
- Host plan approval is not Morning Star **Done**. Implementation still follows phase gates, per-task commits, QC and PM Acceptance; this Phase 1 exception to early dual-write/bootstrap does not change ordinary per-plan behavior above.

## Anti-patterns (shared)

| Anti-pattern | Fix |
|--------------|-----|
| Host plan only, no harness authority | Run bootstrap; write authored mirror plan and register through public engine producer |
| Todo done, no commit | Commit per task; paste `git log -1` evidence |
| Drift between host plan and SSOT plan | Update both in same round |
| Host plan URI as `plan_path` | Use `{PLAN_DIR}/...` path |
| Skip `spec-register` | Register workflow/plan rows through public engine producer before implement |
| Build starts coding in the parent session | Resume PM context; dispatch implement work or block on missing Assignment |
| Host plan approval treated as Done authority | Check harness plan/status/QC/PM Acceptance gates first |
| Resume starts coding from host chat summary | Reload harness context and SSOT plan/status first |
| Phase 1 Plan mode: formal drafts before prototype approval, or Review / branch before Build | Finish the current-design checkpoint first; use supported host permission-resume for restricted writes/invoke; never infer implementation permission from design approval |
