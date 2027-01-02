---
name: mstar-branch-worktree
description: "Branch authorization, control/delivery/source checkout isolation, L1/L2 writable-task isolation, review and PM Acceptance alignment, guarded worktree/branch cleanup after merge."
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load; a `direct` unit loads this skill from the selected closure and takes Mode/Authority/Evidence from `drt` § Direct protocol. Spec naming → `mstar-conventions`; L1/L2 isolation and cleanup → the sections below and references.

## Scope（摘要）

- **仅 PM 决定分支**（唯一例外见 `references/branch-authorization-and-policy.md` § 唯一分支决策者）；其他可写角色不得自行新开分支或切回 `main`。
- **Assignment 须含其一（front matter 键）**：`working_branch: <existing>` | `working_branch: create <new> from <base>` | `branch_policy: direct on <branch> — <reason>`。
- **L1:** Git-derived main/control root + separate delivery checkout + distinct run-ledger track worktree/branch (`mstar run track`). Serial delivery merges and run `merge.lock` coordination remain; no per-row execution lease.
- **L2（同 plan 内 ≥2 可写并发）**：派发 **前** 完成 **`references/parallel-writable-pre-dispatch.md`**（含 `git worktree`、绝对 **`worktree_path`**；**N 次并行 invoke ≠ 已隔离**）。单 plan 多轨时 **L1 不替代 L2**。
- **Before review / PM Acceptance:** integrate reviewed changes into one `working_branch` HEAD; optional review and activated PM Acceptance use identical `worktree_path` (review checkout path), `plan_id`, `review_range` / `diff_basis` and branch fields.

## 门禁摘要

- **Branch gate（业务仓库）**：不得在默认保护分支（`main` / `master` 或项目默认分支）直接实现功能改动；例外须写 `branch_policy: direct on <branch> — <reason>`。唯一分支决策者是 `pm`；已存在非默认开发分支时先与用户确认，缺 `<base>` 的新建分支必须停下问，不得猜测默认 base。控制域写入（`write_domain: control` + `control_write_paths`）、叠分支 `<base>`、Assignment 要求与可写角色首次写入前的 checkout/branch 校验 → **`references/branch-authorization-and-policy.md`**。
- **L1 vs L2 worktree isolation**：L1 跨 plan（主检出为控制根、delivery worktree 为 detached 串行 merge cwd、每 track 独立 feature worktree）；同 plan ≥2 并发可写轨须再做 L2（每轨独立 `worktree_path` / `working_branch`）。`write_domain: control` 不绕过宿主硬门禁；gitignored harness 只在控制根写，worktree 的 `.mstar/` 不是 SSOT。`Worktree mode: waived` 不免隔离，缺协调安全时按 `Plan parallelism: serial` 串行。命名与校验（`mstar worktree verify` 的 `--entry --run <id>` / `<plan-id> --run <id>` / `--l2` / `--delivery-check` / `--control-clean`）→ **`references/worktree-isolation-layers.md`**。
- **Worktree location & control-root SSOT**：`../<repo>.worktrees/` is the recommended default for self-created worktrees (not a restriction on host-managed linked worktrees); the primary checkout (`main`) remains the sole control-root SSOT, and non-main worktrees are deleted only after landing.
- **History rewrite 与推送安全**：已推送分支 rewrite 前先 `git fetch` 记录远端精确 OID，发布用 `--force-with-lease=<branch>:<observed-oid>`，禁止裸 `--force`；rewrite 后必须重新 fetch heads，旧 review threads / approvals / check 结果不再是当前证据，merge 前须重审。push 时序门禁 → `mstar-delivery/references/pr-delivery.md`「Push cadence」。
- **Worktree / branch cleanup（merge 后回收）**：ownership、merge-evidence 守卫与 dry-run → apply 顺序 → **`references/worktree-cleanup.md`**；本地分支另收精确 `{branch,tip,base}`+`prMerged:true` squash PR 证明（GitHub origin 有界采集；移动/不匹配/缺失拒绝）。Run Close Out → `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out；归属与 landed 证明来自 run ledger（`mstar run track|status|land|archive`）。
- **Concurrency / review / PM Acceptance alignment**：同仓并发写入与检出对齐 → **`references/worktree-concurrency-and-alignment.md`**；L1 拒绝码诊断 → **`references/l1-refusal-diagnostics.md`**。

## Workflow

PM selects branches → isolated source tasks (L1; L2 for same-plan parallel tracks) → reviewed commits converge on one `working_branch` HEAD → bounded `verifier` → Strict Review-Once → activated PM Acceptance → serial Git merge in delivery checkout (`mstar run land` proves landing) → run archive and merged cleanup. Standalone development verifies its source checkout; report-only uses declared policy without fabricated Git. Main stays on `main_worktree_branch`; `merge.lock` and `mstar run track` serialize ledger writes.

## Evidence

Reviewed changes converge on one `working_branch` HEAD with identical review/acceptance fields; pre-dispatch isolation passes `mstar worktree verify` (`--entry --run <id>` / `<plan-id> --run <id>` / `--l2 --tracks <json>` / `--control-clean`); post-merge cleanup matches `references/worktree-cleanup.md`. Assignment `worktree_path` / `working_branch` matches checkout and ledger `tracks[].worktree` / `tracks[].branch`; mismatch returns to dispatcher. On engine `fail` do not proceed (`mstar-use-cli/references/checks-and-lints.md` § Engine check callouts).

## References

- Open **`references/branch-authorization-and-policy.md`** when creating or authorizing a branch, declaring `write_domain: control`, stacking on a `<base>`, or assigning PM/writable-role branch duties.
- Open **`references/worktree-isolation-layers.md`** when distinguishing L1 vs L2, checking the three write-domain SSOT, naming/residency of control/delivery/feature worktrees, or reading `mstar worktree verify` scope.
- Open **`references/parallel-writable-pre-dispatch.md`** when dispatching multiple writable tracks in one plan or checking the pre-dispatch checklist and anti-patterns.
- Open **`references/worktree-concurrency-and-alignment.md`** when aligning writable tracks, review / PM Acceptance fields, or a single pending snapshot.
- Open **`references/l1-refusal-diagnostics.md`** when diagnosing L1 refusal codes across CLI/dsh/omp; engine vs host seam.
- Open **`references/worktree-cleanup.md`** when reclaiming worktrees/branches after merge.
- Open **`mstar-dispatch-gates`** when checking dispatch and anti-recursion red lines; **`mstar-sdd`** when dispatching an SDD implement wave; **`mstar-iteration/references/phase-2-worktree-lease.md`** when preparing or verifying the Phase 2 delivery worktree and merge lock.
