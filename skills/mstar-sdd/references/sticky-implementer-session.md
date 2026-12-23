# Sticky implementer session (SDD token optimization)

Reuse the **same implementer subagent** across multiple tasks in one plan when tasks are tightly coupled, same front matter `execute_as` role, and same `working_branch`. **a selected L2 task reviewer stays fresh** — do not sticky reviewers.

SSOT for mode selection and host session resume → this file; run-origin/elapsed/remaining capability, `mstar sdd resume` unsupported conditions and `capped`/`timed_out` recovery → **`mstar-harness-core/references/run-outcome.md`**. Per-task artifacts → **`file-handoffs.md`**.

Parallel ready tasks use fresh sessions and task-specific paths inside one canonical per-plan SDD root; never resume the same session concurrently or share its ledger between tracks.

## When to use

| Session mode (`implementer-session.json`) | Use |
|---------------------------|-----|
| **`fresh`** (default) | Independent tasks, module boundaries, different dev tracks, or first task on a plan |
| **`sticky`** | One sequential dependency chain on one owner track; same `fullstack-dev` (or same role id), sequential tasks on one branch, strong file/context continuity (e.g. T3+T4 daemon stderr + DB reset) |

**Prefer `sticky`** only within a sequential dependency chain with strong context continuity; independent ready tasks remain fresh and concurrent.

## Assignment fields (implement dispatch)

Front matter is the only field contract (full key set → `mstar-dispatch-gates/references/dispatch-and-assignment.md` § Assignment Template (Canonical)); the covered task id is body narrative, not a key:
```markdown
---
execute_as: fullstack-dev
task_category: logic
execution_mode: sdd
working_branch: <branch>
task_budget: one implementer round (effort: S)
---
```

- **Task 1** (or after reset): dispatch fresh; for sticky, write `implementer-session.json` (`session_mode: "sticky"`, `host_agent_id`).
- **Task 2+** sticky: keep state in `implementer-session.json`; resume via § Host mapping or continuation prompt.

## Session ledger: `implementer-session.json`

PM writes/updates at `{SDD_DIR}/implementer-session.json` when starting or continuing sticky mode:

```json
{
  "plan_id": "<plan-id>",
  "execute_as": "fullstack-dev",
  "session_mode": "sticky",
  "host": "cursor",
  "host_agent_id": "<agent-id from first Task return — required for resume>",
  "working_branch": "feature/...",
  "started_task": 1,
  "last_task": 1,
  "started_at": "2026-07-07T00:00:00Z"
}
```

`host` names the host the ledger belongs to, and `host_agent_id` is the same field on every host: what a resume addresses. On **dsh** that is the subagent path name `list_agents` shows (`lead` for the root, `reviewer/checker` for a child): `send_message({ agent, message })` addresses that name, or a session id — no resume token exists, so the name is the handle.

After each completed task, PM updates `last_task` to N when using the ledger. **Do not** resume if `host_agent_id` is missing — fall back to `fresh` for that task.

## Per-task loop (sticky implementer)

Same direct execution as default SDD for evidence and selected review; only implementer dispatch differs:

1. Record `BASE_SHA` when a diff package/review is used; dispatch directly from the plan task slice (a `mstar sdd task-brief` file is optional).
2. **Implementer dispatch**
   - **First task** (`fresh` or sticky start): normal Task/subagent invoke → save `host_agent_id` to ledger
   - **Next tasks** (`sticky`): host **resume** with same `host_agent_id` + continuation prompt (`implementer-prompt.md` § Continuation)
3. On `DONE` → inspect the task diff/evidence; a packaged diff (`mstar sdd review-package`) and **selected** task review are optional/selected helpers (reviewer fresh; never resume reviewer).
4. Update ledger `last_task`; append `progress.md` only if using a ledger. Next task.

**Still required per task:** commit on the assigned branch; a selected task review adds `task-N-review.md`. `task-N-report.md`, diff package and `progress.md` row are optional evidence aids.
Each task's commit uses the already-configured identity; missing/failing identity is Blocked, never fabricate or use per-commit identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

## When to reset to `fresh`

Start a **new** implementer session when: `BLOCKED` / `NEEDS_CONTEXT` is unresolved in one continuation turn; `execute_as` or `working_branch` changes; context clearly degrades; or switching dev track mid-plan.

- Host does not support resume (OpenCode without resume → use **micro-batch** or `fresh`)

Delete/archive `implementer-session.json` when resetting.

## Micro-batch fallback (no host resume)

When resume is unavailable, PM may dispatch **one** implementer for **2–3** tightly coupled tasks:

- Prompt lists `task-N-brief.md` … `task-M-brief.md` and matching report paths only
- Implementer completes tasks **in order** in one session
- PM still runs **per-task** `review-package` + the selected task review after each task (or after batch if PM documents per-task SHAs in Assignment)

Max **3** tasks per micro-batch without user override. See `skills/pm/references/operating-contract.md` § PM Task Board Contract.

## Host mapping

| Host | Sticky implementer |
|------|-------------------|
| **Cursor** | `Task` with `resume: <host_agent_id>` — **`mstar-host/references/hosts/cursor.md`** |
| **OpenCode** | Resume only if task tool supports it; else micro-batch or `fresh` per task |
| **Codex** | Thread resume only when callable multi-agent tool documents agent id; else micro-batch or `fresh` |
| **dsh** | Agent Teams mode (default): resume the durable teammate by name via `send_message({ agent, message })` using its `list_agents` path (`reviewer/checker`; root `lead`); direct-`subagent` mode uses the recorded child's name. Never spawn a second child for the same work — **`mstar-host/references/hosts/dsh.md`** |

## PM NEVER (sticky)

- Resume task **reviewer** sessions — reviewers stay fresh per task
- Parallel sticky implementers on the same branch
- Resume without updating `implementer-session.json` (and `progress.md` when used)
- Skip a selected task review because implementer "remembers" prior tasks
- Paste full plan into continuation prompt — only new brief path + report path
