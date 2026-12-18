# SDD red flags and CLI

## Red flags (NEVER)

- Parallel implementers sharing a worktree, ownership, or session
- Paste plan, diffs, or task history into dispatch prompts
- Dispatch reviewer without diff file
- `HEAD~1` as review BASE
- Pre-judge reviewer ("do not flag", "at most Minor")
- Skip a selected task review or accept missing verdict
- Accept the L2 verdict from the message alone, or write L2 output to the implementer's `task-N-report.md` (the report is `{SDD_DIR}/task-N-review.md`)
- Mark a task complete or release dependents while a selected L2 review's scope is uncovered
- Re-dispatch tasks listed complete in ledger
- PM thread implements outside the bounded-lead rule (`mstar-roles/references/project-manager.md` § PM Execution Boundary)
- Sticky **resume** for task reviewers
- Resume implementer without `host_agent_id` in `implementer-session.json`

## CLI

The SDD helpers are engine-backed commands under **`mstar sdd`**（引擎 CLI；原 bash 脚本已移除，行为语义不变）。Run the `mstar` binary from any checkout; `MSTAR_CONTROL_ROOT` / `SDD_DIR` remain honored, while `MSTAR_HARNESS_DIR` is retired (the value is read and ignored, no `unset` required).

| Command | Usage |
|--------|-------|
| `mstar sdd workspace` | `PLAN_ID [CONTROL_ROOT]` → creates `{SDD_DIR}` under the verified main-worktree control harness (`MSTAR_CONTROL_ROOT` or 2nd arg when supplied); fail closed on Git main-worktree discovery failure or a supplied Git control root that is not main. `status.json` / snapshot existence is only a discovery probe, with directory / `.mstar` fallback; explicit non-Git standalone roots remain supported |
| `mstar sdd task-brief` | `PLAN_FILE TASK_N [OUTFILE]` |
| `mstar sdd review-package` | `BASE HEAD [OUTFILE]` |
| `mstar sdd check-context` | Action-seam gate against resolved SDD context; arguments and refusal recovery → command `--help` |

Developer check evidence: the task report's command plus its observed result; a retained log is optional. Route and citation rule → **`references/file-handoffs.md`** § Optional retained output. `mstar sdd exec` stays PM-only.
