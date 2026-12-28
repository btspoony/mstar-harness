## 同仓并发写入与 Git worktree（强制）

**首要场景是开发阶段（L2；迭代多 plan 时另见上文 L1）**：多条可写流 **并发** 改 **同一仓库** 时，用 worktree 做 **写入侧目录隔离**。派发前清单 → **`references/parallel-writable-pre-dispatch.md`**。下列规则针对该类开发并发；**统一审查 / PM Acceptance 阶段的检出约定**见下一小节。

当 **`pm` 在同一调度轮次内并发启动多个** subagent（含宿主侧「并行 Task / 并行 subagent」），且 **≥2 个承接方**可能对 **同一 Git 仓库的同一工作区（同一 cwd 检出目录）**产生写文件或 `git commit` 级改动时：

- **必须**为每条并发写流使用 **独立检出目录**：优先使用宿主原生 worktree/checkout 隔离能力；没有原生能力时使用 `git worktree`，并按本 skill 的目录、分支和审查/PM Acceptance 对齐规则执行。
- **必须**与既有分支门禁一致：每个可写承接方的 Assignment 仍须含 PM 已批准的 **`working_branch`** / **`branch_policy`**；在某一 worktree 内 **不得**擅自 `checkout` 到未授权分支或私自新建分支。
- **PM 须在 Assignment 中写清**各并发写流的 **检出约定**（例如预期 **`worktree_path`** / 命名规则，或「由承接方创建/使用隔离 worktree 并在 Completion Report 回报路径」），避免多代理默认共享同一目录导致互相覆盖、冲突或半写入状态。
- **同仓、同一 plan、≥2 可写并行轨**：派发各轨实现 Assignment **之前** 确认 **`branch_policy`** 与 plan 集成分支 / topic 分支关系（见下节 **「默认编排」**），并完成 reference 清单中的 worktree 步骤。

**串行不豁免**：并发流全部为只读、或各写入者针对**不同 Git 仓库根**时不存在共享写入面；但**写入串行**（同一时刻仅一个代理持有该仓工作区）**不**豁免隔离——只要本轮存在对同一仓库工作区的可写改动，每条写流都使用独立检出目录（主 checkout 可能被链接的技能/命令消费者读取，任何生命周期分支都不得落到主 worktree）。worktree 默认的唯一豁免通道：本轮显式 **`Worktree mode: waived`** 与 Phase 1 Review & Edit 链的未提交文档例外（`mstar-iteration` §1.6 / §6）。

### 并发 subagent 与同仓工作树（对齐）

当多个可写 subagent **并发**修改 **同一仓库** 时，**不得**共用同一检出目录作为写入 cwd。PM 在分派前应规划 worktree/checkout 隔离，并在各承接方 Assignment 中写明 **`working_branch`** / **`branch_policy`** 及 **检出路径约定**（或要求回报实际 worktree 路径）。单分支决策权仍仅属 PM；worktree 只解决「目录与工作区隔离」，不替代分支授权。

**同仓、同一 plan、多可写并行轨**：挂齐各轨 worktree **之前** 先确认 plan 集成分支与各轨 topic 分支及 merge 靶；验证或统一审查前归并到单一 **`working_branch` `HEAD`**。分步见下节 **「默认编排」**。

**Review and PM Acceptance share one feature scope:** before review, PM records the integrated `worktree_path`, `working_branch`, `plan_id` (or unambiguous scope label) and `review_range` / `diff_basis`. Any permitted unified review Assignment and the acceptance record keep these fields text-identical; acceptance is not a leaf Assignment.

## Activated review checkout alignment

Before an optional unified review or activated PM Acceptance, record the implementation-aligned `worktree_path`, `working_branch`, `plan_id` (or `N/A` plus an unambiguous feature/scope label for no-plan work), and reproducible `review_range` / `diff_basis`. Use the integrated feature checkout containing every scoped commit, never an arbitrary cwd.

- All permitted reviewers and activated acceptance reuse the same scope, cwd, and branch. Strict Review-Once adds no second static round.
- With concurrent writable worktrees, integrate all commits into one `working_branch` HEAD before review or acceptance. Never point at one track while claiming coverage of another.
- Keep each intentionally independent PR as its own scope and snapshot; do not disguise multiple PRs as one review.
- On one branch, any checkout updated to the complete HEAD is valid; a stale worktree is not.
- Read-only review runs no tests/builds/installs/lints in the shared checkout. Runtime evidence belongs to implementation/ops or the narrow activated acceptance exception (`mstar-audit/references/finding-format.md`).
- A permitted review writes only its Assignment report path under `{SDD_DIR}/review/`; `pm` applies report-backed plan updates and issue capture.
- Activated acceptance verifies the same locked scope and checkout before any bounded direct check (`skills/pm/references/acceptance.md`).

Parallel pre-dispatch checklist → `references/parallel-writable-pre-dispatch.md`.
