# SDD red flags and CLI

## Red flags (NEVER)

- Parallel implementers sharing a worktree, ownership, or session
- Paste plan, diffs, or task history into dispatch prompts
- Dispatch reviewer without diff file; use `HEAD~1` as review BASE
- Pre-judge reviewer ("do not flag", "at most Minor")
- Skip a selected task review, accept a missing verdict, or accept the L2 verdict from the message alone / write L2 output to the implementer's `task-N-report.md`
- Mark a task complete or release dependents while a selected L2 review's scope is uncovered
- Re-dispatch tasks listed complete in the ledger
- PM thread implements outside the bounded-lead rule (`mstar-roles/references/project-manager.md` § PM Execution Boundary)
- Sticky **resume** for task reviewers; resume implementer without `host_agent_id` in `implementer-session.json`

## CLI

`mstar sdd` helpers are optional engine-backed commands（原 bash 脚本已移除；`MSTAR_CONTROL_ROOT` / `SDD_DIR` honored，`MSTAR_HARNESS_DIR` retired and ignored）。

| Command | Usage |
|--------|-------|
| `mstar sdd workspace` | `PLAN_ID [CONTROL_ROOT]` → creates `{SDD_DIR}` under the verified main-worktree control harness; fail closed on Git discovery failure or non-main supplied root; `.mstar` fallback; explicit non-Git standalone roots supported |
| `mstar sdd task-brief` | `PLAN_FILE TASK_N [OUTFILE]` → optional materialized brief |
| `mstar sdd review-package` | `BASE HEAD [OUTFILE]` → optional packaged diff |
| `mstar sdd check-context` | Action-seam gate against resolved SDD context; arguments/recovery → command `--help` |

Evidence: the task report's command plus its observed result; a retained log is optional. Route and citation rule → **`references/file-handoffs.md`** § Optional retained output. `mstar sdd exec` stays PM-only.
