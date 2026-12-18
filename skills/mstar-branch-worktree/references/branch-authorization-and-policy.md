# Branch authorization and policy

## Git 功能分支门禁（业务仓库）

适用于 cwd 为 **Git 托管的业务/应用仓库** 且本轮会产生**仓库内可合并 diff** 的任务（代码、业务向测试与 fixture、影响构建或运行时的配置等）。**不**用于约束 `~/.config/opencode/` 全局配置目录（该目录对 agent 只读；落盘仅由用户执行）。

### 默认规则

- 不得在**默认保护分支**（常见名：`main`、`master`；以项目约定为准）上直接实现功能改动，除非 Assignment 含显式例外。
- 例外须在 Assignment front matter 中写明一行：**`branch_policy: direct on <branch> — <reason>`**（典型：团队约定的热修直接打默认分支）。

### 控制域写入（`write_domain: control`）

仅当 Assignment **只写控制根的 gitignored 过程目标**（plans、assignments、sdd、iterations、workflows、notes、reviews、`store.db`）时声明 **`write_domain: control`**（取值 `control` | `work`；缺省 = `work`），并用 **`control_write_paths: [<path>, …]`** 列出实际要写的目标（绝对路径，或相对 `worktree_path` 解析；结尾的 `/` **显式声明目录**，适用 Git 目录规则如 `!.mstar/notes/`；不带 `/` 的条目**同时**按文件与目录两条规则核验，**两种形状都必须被忽略**——任一形状会被提交即拒绝（`dispatch.control-write.target-committable`）。例：`.mstar/**` 下 `.mstar/plans/run.md` 两种形状都被忽略因而通过；`.mstar/**` + `!.mstar/notes/` + `!.mstar/notes/**` 下 `.mstar/notes` 的文件路径被忽略、目录内容却仍会提交，因此被拒）。这类单子可写 **`worktree_path`** = 控制根、**`working_branch`** = 控制检出**当前检出**的分支（默认 `main` 的仓库即 `main`；`main` 只是示例，不是字面指令），**豁免**默认保护分支门禁；三种分支写法仍全部有效（`working_branch: <existing>` | `create <new> from <base>` | `branch_policy: direct on <branch> — <reason>`），声明值须与控制检出实际检出的分支一致。

引擎核验（`mstar roles dispatch`；同一个控制域写入 validator 也被宿主 dispatch 门禁复用）：`worktree_path`（按 Assignment 所在目录解析后 realpath）等于控制根、声明的分支（三种写法任一，含 `branch_policy: direct on <branch> — <reason>`）等于控制根当前检出分支，且**逐个探测声明的目标**——结尾带 `/` 的目标只按目录核验，其余目标须在文件**与**目录两种形状下都被 Git 忽略（任一形状会被提交即拒），全部目标还须位于控制根内。核验的是真实声明目标而非整个 harness：仓库只忽略 `.mstar/plans/` 时，声明 `plans/` 下的目标即通过；声明被跟踪的目标（如 `.agents/specs/…`）被拒。拒绝码：`dispatch.control-write.control-root-unresolved`（从本仓库的检出运行）、`dispatch.control-write.worktree-not-control`、`dispatch.control-write.branch-mismatch`、`dispatch.control-write.target-committable`（该目标会被提交 ⇒ 改用工作分支/PR）、`dispatch.control-write.target-outside-control`、`dispatch.control-write.target-unverifiable`。字段层另有 `assignment.field.write-domain-unknown`、`assignment.field.control-write-missing-worktree`、`assignment.field.control-write-missing-branch`、`assignment.field.control-write-paths-missing`（`control` 域必须写 `worktree_path`、`working_branch` 与 `control_write_paths`）。同一个控制域写入 validator 也在共享宿主 dispatch 门禁（`composeDispatchGate`，OpenCode v2 / dsh / omp 的 hard enforcement）内运行：控制域文本只在控制根可解析且 worktree、分支、逐目标全部通过时放行——宿主无法靠声明该字段绕过硬门禁；控制根不可核验（无控制根、git 探测失败）一律保持拒绝并附修复路径，绝不静默放行。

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
