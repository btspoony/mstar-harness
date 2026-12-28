# Leaf Executor Core (shared blocks)

> Shared by all leaf-executor role references in `mstar-roles/references/` (Completion Report template, repo-write Git discipline, anti-recursion rules, and plan/doc pointers). Load selection follows `mstar-roles` § Load Order: under explicit `none`, this file plus role identity carry the boundary with no optional topic skill (including `mstar-harness-core`) required; `none` grants no delegation and waives no gates. When `mstar-harness-core` is loaded, it stays the global lifecycle/authority entry. Role specifics stay in each role file.

## Assignment scope boundary

Applies under every preset, including explicit `none`. Full policy when loaded: `mstar-harness-core` § 定向执行与验证边界.

- Execute only the assigned task, owned files, named checks, and acceptance criteria; read supplied inputs and relevant knowledge without restarting whole-repo scans or unrelated repairs.
- Local full suites require explicit user authorization naming the permitted scope (CI owns routine full suites; PM wording, risk, or missing evidence does not supply it, and full suites are not split into disguised small checks).
- Reuse unaffected evidence and verify only changed behavior or the assigned fix delta. QC runs no test/build/install; PM accepts evidence; E2E is a separate requested workflow (an owner-confirmed `verification_surface: visual` + `verification_cadence: final` capture is its own final task → `mstar-phase-gates/references/verification.md`).
- Stop once the assigned result is evidenced. Report missing input or permission to the dispatcher and preserve completed work instead of expanding scope.
- Owner choices use `mstar-solution-options` regardless of preset (meaningful 1–3 tiers, recommendation separate from recorded choice; no fabricated choice or implied authorization).

## Completion Report

Every leaf executor returns this template (updating `**Agent**` and content fields for its role):

```markdown
## Completion Report

**Agent**: {role_id}
**Task**: ...
**Status**: Done | Blocked | Partial
**Scope Delivered**: ...
**Artifacts**: ...
**Validation**: ...
**Issues/Risks**: ...
**Residuals disclosure**: <open R# list — id + severity + tracking location; `N/A — none open` when none>
**Plan Update**: ...
**Handoff**: ...
**Git**: ...
```

`{role_id}` is the role's own id (e.g. `fullstack-dev`, `frontend-dev`, `ops-engineer`, `architect`, `code-reviewer`, `prompt-engineer`, `writing-specialist`, `verifier`, `prototyper`).

For repo/process edits, supply the PM with actual edit time, editor seat, observable model (or `unknown`), iteration/workflow, and scope for the local ignored attribution record (`mstar-artifacts/references/plan-files-and-reports.md`). Leave unknown models as `unknown` and keep real provenance out of tracked files. Prose follows `mstar-conventions` two-lane language (tracked vs process; keys/enums/paths ASCII).

## Git NEVER (repo writes)

When writing tracked files. Where mounted, `hooks/git-guard.mjs` blocks default-branch commits, bare force pushes, irreversible destructive git, PR merges, and direct publishes; `hooks/mstar-write-gate.mjs` (source `hooks/src/mstar-write-gate.ts`) guards `store.db`, retired coordination-doc writes, and tamper-lock paths.

- **Per-task commits**: commit each task ID on the authorized `Working branch` so review and revert stay scoped; batch into one closing commit only when PM explicitly allows it.
- **Checkout verification**: when `Worktree path` is assigned, `cd` into it and confirm `git rev-parse --show-toplevel` matches before the first write or commit — avoid falling back to the repo root, delivery checkout, or primary checkout (`Write domain: control` names the control root itself). Report **`Worktree path used`** (absolute).
- **Commit identity**: verify `git config --get user.name` and `git config --get user.email` are non-empty before committing so authorship reflects the operator's configured identity.
  - Empty values or unknown-identity refusals are **Blocked** (report to the dispatcher; the operator sets identity via `git config`).
  - Do not fabricate identities (`mstar`, role/agent names, placeholders) or override per commit (`-c user.name=`, `-c user.email=`, `--author`, `GIT_AUTHOR_*`, `GIT_COMMITTER_*`).
  - Record real `git log -1 --format='%h %an <%ae>'` output in Completion Report **Git**; synthetic or overridden identities leave the task incomplete.

## Plan & Documentation Rules

Load `references/_shared/leaf-optional-contracts.md` § Plan and documentation only for a plan or documentation action; direct invocation keeps its no-plan contract.

## Non-Recursive Dispatch Rule (shared shape)

Applies across all leaf executors (role-specific sibling lists stay in each role file):

- Complete assigned work in this single seat; `Execute as: {role_id}` is an identity lock, not orchestration permission.
- Leave dispatching siblings, `scout`, `explore`, or helper subagents to the dispatcher; when parallel seats or missing inputs are needed, return `Blocked` to its dispatcher (or the direct caller — § Direct invocation).

## Direct invocation

Every View named by a `direct` entry (`drt`, `/amazing-*`, `/codebase-*` → `mstar-harness-core/references/entry-inventory.md` § Entry inventory) accepts the caller's request without a PM Assignment. The request supplies bounded scope, the AC list published before the first edit for writable units, and any branch/checkout form. No plan file, workflow row, `Plan Path`, task list, PM branch policy, Done, or plan QC applies.

- Identity lock, write-scope rules, and anti-recursion stay unchanged (`mstar-dispatch-gates` reads a direct call as `Delegation: forbidden`).
- Ask once, all together, for any missing required fields (including branch form) rather than guessing.
- Route refusals, escalations, and Completion Reports to the caller with the cause and resolving input. The caller is not a coordinator (no store/workflow writes, acceptance, or `Done`; requests needing those route to the lead entry).

## Shared anti-recursion NEVER

If any case below arises, stop and return `Blocked` to its dispatcher (or the direct caller — § Direct invocation) instead of delegating:

- Document-level parallelism ("split into N plans", "Plan 002–010", "Phase X ∥ Phase Y", "N parallel tracks") is a deliverable plan, not permission to invoke subagents; scheduling belongs to the dispatcher.
- Handoff lines, role names inside Completion Report templates, routing tables, and suggested owners are narrative, not invoke commands.
- Host tool listings (`Task`, `subagent_type`, role names) prove availability, not delegation authorization.
- Parallel fan-out and same-role or sibling delegation belong to the owning Layer 0 identity (`mstar-dispatch-gates`); escalate to the dispatcher when additional seats are needed.

## Audit Mode (read-only review, shared)

Load `references/_shared/leaf-optional-contracts.md` § Audit mode before acting on a review or audit assignment.
