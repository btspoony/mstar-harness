---
name: mstar-branch-worktree
description: Branch authorization, control/delivery/source checkout isolation, L1/L2 writable-task isolation, QC and PM Acceptance checkout alignment, guarded worktree/branch cleanup after merge.
---

## Load order（必读顺序）

Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load; a `direct` unit loads this skill from the selected closure and takes Mode/Authority/Evidence from `drt` § Direct protocol. Spec naming → `mstar-conventions`; L1/L2 isolation and cleanup → the sections below.

## Scope（摘要）

- **仅 PM 决定分支**（唯一例外见 § 唯一分支决策者）；其他可写角色不得自行新开分支或切回 `main`。
- **Assignment 须含其一（front matter 键）**：`working_branch: <existing>` | `working_branch: create <new> from <base>` | `branch_policy: direct on <branch> — <reason>`。
- **L1:** Git-derived main/control root + separate recorded delivery checkout + distinct row metadata.worktree_path/source branch. Atomic coordination and serial delivery merges remain; no per-row execution lease.
- **L2（同 plan 内 ≥2 可写并发）**：派发 **前** 完成 **`references/parallel-writable-pre-dispatch.md`**（含 `git worktree`、绝对 **`worktree_path`**；**N 次并行 invoke ≠ 已隔离**）。单 plan 多轨时 **L1 不替代 L2**。
- **Before QC / PM Acceptance:** integrate reviewed changes into one `working_branch` HEAD; QC and acceptance use text-identical `review_cwd`, `plan_id`, `review_range` / `diff_basis` and branch fields.

## Git 功能分支、同仓并发与 Worktree 对齐

## Git 功能分支门禁（业务仓库）

适用于 cwd 为 **Git 托管的业务/应用仓库** 且本轮会产生**仓库内可合并 diff** 的任务（代码、业务向测试与 fixture、影响构建或运行时的配置等）。**不**用于约束 `~/.config/opencode/` 全局配置目录（该目录对 agent 只读；落盘仅由用户执行）。

### 默认规则

- 不得在**默认保护分支**（常见名：`main`、`master`；以项目约定为准）上直接实现功能改动，除非 Assignment 含显式例外。
- 例外须在 Assignment front matter 中写明一行：**`branch_policy: direct on <branch> — <reason>`**（典型：团队约定的热修直接打默认分支）。

### 控制域写入（`write_domain: control`）

仅当 Assignment **只写控制根的 gitignored 过程目标**（plans、assignments、sdd、iterations、workflows、notes、reviews、`store.db`）时声明 **`write_domain: control`**（取值 `control` | `work`；缺省 = `work`），并用 **`control_write_paths: [<path>, …]`** 列出实际要写的目标（绝对路径，或相对 `worktree_path` 解析；结尾的 `/` **显式声明目录**，适用 Git 目录规则如 `!.mstar/notes/`；不带 `/` 的条目**同时**按文件与目录两条规则核验，**两种形状都必须被忽略**——任一形状会被提交即拒绝（`dispatch.control-write.target-committable`）。例：`.mstar/**` 下 `.mstar/plans/run.md` 两种形状都被忽略因而通过；`.mstar/**` + `!.mstar/notes/` + `!.mstar/notes/**` 下 `.mstar/notes` 的文件路径被忽略、目录内容却仍会提交，因此被拒）。这类单子可写 **`worktree_path`** = 控制根、**`working_branch`** = 控制检出**当前检出**的分支（默认 `main` 的仓库即 `main`；`main` 只是示例，不是字面指令），**豁免**默认保护分支门禁；三种分支写法仍全部有效（`working_branch: <existing>` | `create <new> from <base>` | `branch_policy: direct on <branch> — <reason>`），声明值须与控制检出实际检出的分支一致。

引擎核验（`mstar dispatch validate`；同一个控制域写入 validator 也被宿主 dispatch 门禁复用）：`worktree_path`（按 Assignment 所在目录解析后 realpath）等于控制根、声明的分支（三种写法任一，含 `branch_policy: direct on <branch> — <reason>`）等于控制根当前检出分支，且**逐个探测声明的目标**——结尾带 `/` 的目标只按目录核验，其余目标须在文件**与**目录两种形状下都被 Git 忽略（任一形状会被提交即拒），全部目标还须位于控制根内。核验的是真实声明目标而非整个 harness：仓库只忽略 `.mstar/plans/` 时，声明 `plans/` 下的目标即通过；声明被跟踪的目标（如 `.agents/specs/…`）被拒。拒绝码：`dispatch.control-write.control-root-unresolved`（从本仓库的检出运行）、`dispatch.control-write.worktree-not-control`、`dispatch.control-write.branch-mismatch`、`dispatch.control-write.target-committable`（该目标会被提交 ⇒ 改用工作分支/PR）、`dispatch.control-write.target-outside-control`、`dispatch.control-write.target-unverifiable`。字段层另有 `assignment.field.write-domain-unknown`、`assignment.field.control-write-missing-worktree`、`assignment.field.control-write-missing-branch`、`assignment.field.control-write-paths-missing`（`control` 域必须写 `worktree_path`、`working_branch` 与 `control_write_paths`）。同一个控制域写入 validator 也在共享宿主 dispatch 门禁（`composeDispatchGate`，OpenCode v2 / dsh / omp 的 hard enforcement）内运行：控制域文本只在控制根可解析且 worktree、分支、逐目标全部通过时放行——宿主无法靠声明该字段绕过硬门禁；控制根不可核验（无控制根、git 探测失败）一律保持拒绝并附修复路径，绝不静默放行。

### `<base>` 与叠分支（stacked branches）

- 门禁的目标是**不在未授权的默认分支上直接提交**，不是「只能从 `main` 开新分支」。
- 当需要**从已有功能分支继续拆新分支**时，Assignment 应写清**祖先分支** `<base>`，例如：`create feature/foo-part2 from feature/foo`。
- **`<base>` 可取**：`main` / `master`（或项目默认分支名）、任意已存在的 `feature/*` / `fix/*`、远程跟踪分支名、或 **`current`**（表示以执行者检出时的 `HEAD` 为祖先，用于「就在当前分支上再拉一枝」）。
- 若只写 **`working_branch`: `feature/foo`且无「create … from …」**：表示**沿用 / 切到**该已存在分支上开发，不要求新建。
- 若写新建但未写 `<base>`：实现侧应**停下问** `project-manager`（或按项目 `AGENTS.md` 的默认 base）；**禁止**擅自假设「一定是 `main`」。

### 角色职责

- **Primary PM alone selects branches:** before dispatching any repo-writing product/architecture/dev/ops/prompt role, record `working_branch` (existing or `create <new> from <base>`) and preserve explicit user branch/base instructions (direct-call exception → § 唯一分支决策者).
- **Repo-writing leaves:** verify the actual checkout/branch before the first edit or commit; report the used branch. Never invent a new branch or restart on `main` / `master`; unresolved Assignment mismatch returns to PM (direct path: to the caller).

## 分支协作契约（Branch Collaboration Contract）

### 适用范围

- 当任务会在项目 Git 仓库产生可合并 diff 时适用。
- Applies to primary PM and repo-writing product, architecture, dev, ops and prompt roles.

### 唯一分支决策者

- 只有 `project-manager` 可以决定分支策略：
  - 继续在现有分支开发，或
  - 使用 `create <new-branch> from <base>` 新开分支，或
  - 使用 `branch_policy: direct on <branch> — <reason>`。
- 其他可写角色不得自行决定开分支。唯一例外：**直接调用**（无 PM Assignment）—— 任一 `direct · writable` 入口点名的 View 由调用方声明上述三式之一，缺了就问一次、绝不代填默认值，PM 分支策略不适用；`lead` 路径不变。共享契约 → `mstar-roles/references/_shared/leaf-executor-core.md` § Direct invocation。

### PM 必须先与用户确认

在派发实现任务前，PM 必须先检查当前分支；若已在非默认开发分支（如 `feature/*`、`fix/*`），必须先与用户确认。

未获得用户明确确认前，PM 不得切回 `main`/`master` 并新开分支。

#### PM 确认话术模板

面向用户沟通时，使用以下结构：

```markdown
当前检测到在分支：`<current-branch>`。
请确认本次任务是：
1) 继续在 `<<current-branch>>` 上开发
2) 新开分支：`<new-branch>`，基于 `<base-branch>`

未确认前，我不会切回 `main`/`master` 或新开分支。
```

### Assignment 要求（PM）

每个可写 Assignment 的 front matter 必须且只能包含以下之一：

- `working_branch: <existing-branch>`
- `working_branch: create <new-branch> from <base>`
- `branch_policy: direct on <branch> — <reason>`

若是新开分支但缺少 `<base>`，必须暂停并向用户澄清，不能猜测。

控制域写入（只写控制根 gitignored harness）另须声明 `write_domain: control`，见「控制域写入」。

### 可写角色执行规则

在首次写仓库或 `commit` 之前：

1. 若 Assignment 含 `worktree_path`，先 `cd` 到该目录，并通过 `git rev-parse --show-toplevel` 校验当前检出根目录与该路径一致；不一致则停下并回报 PM，不得写入。分支校验必须在该目录内进行，避免在 primary checkout 上校验分支而误报冲突。
2. 在上一步校验过的检出目录内校验当前分支与 Assignment 是否一致。
3. 只能执行 PM 在 Assignment 中定义的分支策略。
4. 禁止自行切回 `main`/`master` 再重开分支流程。
5. 若 Assignment 含糊或与本地分支状态冲突，先停下并回报 PM。
6. 提交仅用已配置身份；身份缺失或失败则 **Blocked**，不得编造或用 `-c` 覆盖身份 → `mstar-roles/references/_shared/leaf-executor-core.md`「Git NEVER (repo writes)」。

### 回报要求

可写角色在 Completion Report 中必须明确当前工作分支，例如：

- `Working branch used: <branch-name>`
- 若 Assignment 含 `worktree_path`，还须明确实际使用的绝对检出路径：`Worktree path used: <absolute>`。

## Worktree isolation layers (L1 vs L2)

Two complementary **worktree** isolation layers coexist. Do **not** conflate them with SDD **review** layers (L1–L4 in `mstar-review-qc/references/review-responsibility-boundaries.md`).

| Layer | Scope | When | Mechanism |
|-------|-------|------|-----------|
| **L1** | Cross-plan (iteration Phase 2) | Ready rows implement concurrently | **Main-worktree control root** (process SSOT) + **delivery worktree** (`delivery_worktree_path`) + distinct **feature worktrees** from ordinary row source metadata; atomic coordination |
| **L2** | Within-plan | Same `plan_id`, same business repo, **≥2 concurrent writable implement tracks** | **`references/parallel-writable-pre-dispatch.md`** — distinct absolute **`worktree_path`** per track |

**Stacking rules**

- Default **L1** capacity is **one writable track per plan**. If one plan runs **≥2** concurrent writable tracks, each track **also** satisfies **L2**; L1 does **not** replace L2.
- L1 applies to iteration Phase 2 source/delivery isolation unless an explicit applicable `Worktree mode: waived` exception exists. Any single-plan wave with multiple writable tracks still satisfies L2; source metadata, not a per-row lease, supplies row checkout facts.
- Cross-plan **delivery merge** onto the delivery line (`delivery.head_ref`, or the registered `branch.base` before the first accepted layer) remains **serial** (store.db `execution_integration_leases`) even when L1 feature implementation runs in parallel.

### Main-worktree control root, delivery worktree, feature worktree (iteration / L1)

The delivery checkout is established at Phase 2 entry; the bounded Phase 1 uncommitted-document exception does not switch main. Source metadata and direct completion procedure → `mstar-iteration/references/phase-2-worktree-lease.md`; field semantics → `mstar-artifacts`. No per-plan claim/bind protocol.

| Checkout | Checked-out branch | Path recorded | Writable role |
|----------|-------------------|---------------|---------------|
| **Control root** = the **primary checkout** (main worktree) | the plan's front matter `main_worktree_branch` (never a lifecycle-owned branch; never switched) | **not a recorded state field** — derived from Git (`readMainWorktree`); the branch is recorded once as `main_worktree_branch: <branch>` in the plan front matter | **Forbidden** for product edits — process-SSOT holder + Git-control cwd only |
| **Delivery worktree** | **None — detached** at the recorded delivery line (`delivery.head_ref`, else `delivery.base_sha`, else the registered `branch.base` commit) | `delivery_worktree_path` (ACTIVE store-backed workflow view) — canonical **repository root** (not `{HARNESS_DIR}`) | Sole merge cwd for serial delivery merges (store `execution_integration_leases`) + tracked-result commits (per-plan compound and Phase 3 specs/ADR promotion); **no product-source edits** — merge-ready fixes use a feature worktree |
| **Feature worktree** (per plan) | Plan's Working branch | Row `metadata.worktree_path` (ACTIVE plan view) | **Required cwd** for product/source edits |

**Feature-worktree dependency readiness:** a feature worktree may resolve shared dependencies (installed `node_modules`, another package's built `dist`) from another checkout — a false-green risk recorded in `docs/knowledge/tooling-decisions/worktree-dependency-dist-isolation.md`; before accepting plan evidence run the task's own module-resolution check (dependency presence in that checkout plus the consuming package's build/import), and no generic launch refusal is imposed, since it would reject legitimate git/node-only commands — this is the recorded explicit waiver of the probe-enforcement demand.

### Harness path SSOT under default gitignore (L1) — three write domains

Default process artifacts are **gitignored** (`mstar-conventions`「Git 跟踪策略」); `git worktree add` does **not** copy them into a new checkout. A worktree's `.mstar/` is **not** categorically non-writable — writability is decided per domain. This is the **sole** three-domain statement in the skill corpus; other skills point here instead of restating it.

**Process SSOT** (gitignored: `store.db`, `notes/` (`{NOTES_DIR}`), authored `plans/`, `sdd/`, `iterations/`, `archived/`; retired `status.json` / workflow snapshots / legacy session JSON have no reader or writer and are never imported) lives at the control root = the **primary checkout** (main worktree) and is **never** writable from a worktree: address it only through absolute control-root paths, and never bootstrap a second process-SSOT copy under any worktree. **Tracked results** (Git-following: `{KNOWLEDGE_DIR}`, `{SPECS_DIR}`, `{HARNESS_DIR}/AGENTS.md`, `CONCEPTS.md`) are readable from any worktree and written where the target branch is checked out (per-plan compound and Phase 3 specs/ADR promotion → the delivery worktree), then committed on that branch. **Product source** (repository code) is writable in the feature worktree on `working_branch` only.

**Control harness root** = `<main-repo-root>/{HARNESS_DIR}/` — resolved from Git (the main worktree), never from a recorded state field. Discover it instead of guessing: `mstar harness paths` reports `controlRoot` / `controlHarnessDir` / `linkedWorktree` (resolution order → **`mstar-conventions/references/path-resolution.md` § Harness root**). A linked checkout without `.mstar/` is **not** an uninitialized harness.

**Hard rules**

- Registered `delivery_worktree_path` (ACTIVE store-backed workflow view) **MUST** differ from the main worktree (control root) and from row `metadata.worktree_path` — never merge from the main checkout, never product-edit the delivery checkout.
- Main-worktree residency (engine check below): the main worktree's attached branch must equal the plan front matter's `main_worktree_branch` (recorded before the lifecycle writes; never invented from the current branch at check time) and must not be owned by any non-terminal workflow (delivery, plan or track). Never create a branch or switch main to make a residency check pass; `branch.base` is a creation/merge anchor, never a residency fact.
- A feature worktree's same-looking `{HARNESS_DIR}` path is **not** the SSOT — **never** treat it as the source of plans/status/SDD, and **never** bootstrap a second process-SSOT copy there.
- Before writable dispatch, absolute Worktree path/Working branch appear in leaf Assignments and ordinary row source metadata. Missing/corrected facts use revisable prepare.
- Plan Path and SDD dir are absolute control-root paths; do not resolve a feature checkout's ignored harness as process SSOT.
- Validate the actual source checkout/branch and atomic coordination authority, not a per-plan session/holder or ceremonial prepare record.

#### Worktree mode: waived — anti-pattern (forbidden)

- Inferring `Worktree mode: waived` because “feature worktree has no plans” under default gitignore. Correct response: keep feature worktrees; route harness I/O through control absolute paths. Missing shared safe coordination authority → **`Plan parallelism: serial`** only — that is a **separate** gate and does **not** waive worktree isolation.

**Naming conventions (PM / ops; examples only — paths MUST be canonical absolute)**

1. **Control root** — always the **primary checkout** (main worktree), derived from Git (`readMainWorktree`); never a PM-designated alternative checkout, never a recorded state field; PM passes the recorded **`main_worktree_branch`** unchanged in writable Assignments.
2. **Delivery worktree** — one dedicated **detached** linked checkout at the delivery line, distinct from the main worktree, recorded once as registered `delivery_worktree_path` (ACTIVE store-backed workflow view); sole merge cwd for the iteration.
3. **Feature worktree (per plan)** — one distinct subdirectory under the sibling root **`../<repo>.worktrees/`**, outside the checkout, per active `plan_id` (e.g. `../<repo>.worktrees/<plan-id>-<slug>`). The root is `<parent-of-repo-root>/{repo-basename}.worktrees/`, where repo root is the realpath of the Git top-level. From that repo root, create with `mkdir -p ../<repo>.worktrees && git worktree add ../<repo>.worktrees/<plan-id>-<slug> -b <branch>`. This keeps linked checkouts out of the repository scan/edit surface. In-repo `.worktrees/` remains a legal explicit override; registered absolute source and cleanup paths are location-agnostic. Assignment `worktree_path` / `working_branch` must match row `metadata.worktree_path` / `metadata.working_branch` and actual checkout facts; missing/corrected source scope uses ordinary prepare, never a holder or claim.
4. **L2 track worktrees (within-plan)** — additional distinct directories per parallel implement track under the **same** plan (see **`references/parallel-writable-pre-dispatch.md`**), each with its own PM-approved **`working_branch`**.

> **Engine check:** `mstar worktree verify` owns the engine-enforced checkout facts — workflow entry (`--workflow <id> --entry`: branch metadata, main residency, recorded delivery checkout exists detached at the recorded delivery line and clean, merge-lease state), per-plan L1 (`--workflow <id> --plan <plan-id>`: main residency; main/control, source-metadata and delivery checkouts pairwise distinct; actual branch alignment; plus the workflow's merge-lease fact) and L2 (`--l2 --tracks <json>`: parallel writable tracks). These are factual isolation checks scoped to that engine-enforced subset, not per-row session/lease/seal admission, and not clearance of the full pre-dispatch checklist. `--control-clean` checks the control root's tracked-change gate: run it before a writable dispatch and before compound/close commits — it refuses with `worktree.main.tracked-changes` while the main worktree carries committable changes, a verdict that is repository-global: it is read from the one Git main worktree every linked checkout and factory cell shares — so any committable tracked change in that main checkout fails every cell — while ignored paths (`.mstar/**`) never count and any work — committed or uncommitted — in a linked feature/delivery checkout is that checkout's business, and a cell that cannot prove its control root refuses `worktree.main.unresolved`; it refuses every other selector (`--plan`, the plan-id argument, `--workflow`, `--l2`, `--tracks`, `--entry`, `--main-branch`, `--control`) instead of silently skipping it, and only `--harness` combines (it names the harness asked about). A control root that resolves no `{HARNESS_DIR}` (`.mstarc` `harness_dir` → `.mstar/` → `.agents/` → `.plans/`/`plans/`) has no control-root contract and skips. Workflow-wide delivery merge exclusion and serial real merge proof remain distinct requirements. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.


## Concurrency and QC / PM Acceptance alignment

同仓并发写入、worktree 隔离、QC / PM Acceptance 检出对齐、单一待审快照与执行约束 → **`references/worktree-concurrency-and-qc-alignment.md`**。派发前清单与常见反模式 → **`references/parallel-writable-pre-dispatch.md`**。

## History rewrite 与推送安全

- 已推送分支的任何 history rewrite：先 `git fetch` 记录远端**精确 OID**，发布用 `--force-with-lease=<branch>:<observed-oid>`；**禁止**裸 `--force`。
- Rewrite 推送后：重新 fetch heads；rewrite 前的 review threads / approvals / check 结果**不再是当前证据** — merge 结论前须重审（commit hash 与 inline-comment anchor 已失效）。
- 证据最窄原则（audit / PM Acceptance record 场景）：选择会在目标回归上失败的**最窄**检查；不因「push 在即」重跑已通过的检查。
- 本节只管 rewrite / lease / 证据失效面；CI / review 波次 push 门禁（时序）SSOT → `mstar-roles/references/project-manager/pr-delivery.md`「Push cadence」。

## Worktree / branch cleanup（merge 后回收）

Ownership, refusals, merge-evidence gates, `--apply` order, and the two legal timing lanes live in **`references/worktree-cleanup.md`** (sole contract body); that reference also carries the **checkout lifecycle inventory** (source / review / final-tree / fix / propagation / delivery / close: creator, owner, trigger, lifetime, recovery) and the **K/P/R responsibility mapping** (Keep / Plan / Review — responsibilities, never branch prefixes). Call sites: Phase-2 same-round → `mstar-iteration` `mstar-iteration/references/phase-2-worktree-lease.md`; Workflow Close Out → `mstar-roles/references/project-manager/workflow-close.md`「Cleanup handoff」. Dry-run command: `mstar worktree cleanup --workflow <id>` (engine `planWorktreeCleanup`).

The **execution-row** half is a separate lane, never part of this cleanup: after a valid terminal close, `mstar workflow cleanup --workflow <id> --reason <text>` deletes that lifecycle's execution rows once the promotion its kind requires is re-read from the store (`mstar-artifacts/references/plan-workflow-lifecycle-contract.md` §4h). Discard touches no worktree, branch or document, and this cleanup neither implies nor requires it; physical cleanup never deletes execution rows.

## Evidence

Correct result: reviewed changes converge on one `working_branch` HEAD with text-identical QC/PM Acceptance checkout fields, branch/worktree isolation verified before dispatch, and merge-time cleanup proven per `references/worktree-cleanup.md`.

## Workflow

PM selects branches → isolated source tasks → all reviewed commits converge on one Working branch HEAD → aligned QC seats/PM Acceptance → explicit serial Git merge in the delivery checkout → direct complete verifies its actual base/result and QC/PM Acceptance. Standalone development instead verifies its registered source checkout; report-only follows its declared policy without fabricated Git. Main remains on its recorded branch. L1/L2 isolation precedes dispatch; transaction/CAS protects state.

## References

- 派发与反递归红线 → **`mstar-dispatch-gates`**
- SDD implement 波次（file handoff / reviewer）→ **`mstar-sdd`**
- 迭代 Phase 2 delivery worktree + lease 细则 → **`mstar-iteration`** §2（`mstar-iteration/references/phase-2-worktree-lease.md`）：准备或校验 Phase 2 集成 worktree / lease 时打开

- L1 refusal diagnostics (`worktree.l1.*` across CLI/dsh/omp; engine vs host seam) → **`references/l1-refusal-diagnostics.md`**：遇到 L1 拒绝码、或需比较 host 与 engine 行为时打开
- When aligning concurrent writable tracks or QC/PM Acceptance checkout fields → **`references/worktree-concurrency-and-qc-alignment.md`**
