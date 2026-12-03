---
category: Breaking
packages: root
---

- **The iteration prompt surface drops the integration branch:** `mstar-iteration` (Phase 1/2/3, the PR stack, the compass template), `mstar-branch-worktree`, `mstar-artifacts`, `mstar-conventions`, `mstar-use-cli`, `mstar-dispatch-gates`, `mstar-pr-loop` and the project-manager references now register `branch.base` / `branch.target` only, treat the recorded `delivery.head_ref` as the serial integration point, and describe the delivery workspace as a detached `delivery_worktree_path` whose HEAD follows that line. Phase 1 creates and records the checkout and pushes nothing; every serial merge happens at the delivery line and each plan completion publishes its `iteration-stack/<workflow-id>/sNN` layer ref.
- **Layer refs are the only PR heads:** the aggregate-PR route retires from live prose — its head was `branch.integration`, which no longer exists — so the PR stack, fix boundary, merge conflicts and the review path always address a layer ref. An iteration registered under the old model finishes on the previous release or is stopped and re-registered.
- **Completion and close speak delivery facts:** the `plan complete` delivery group (`--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref`), the detached-checkout proof and `mstar iteration gate --delivery-head` replace the integration pair, the on-branch checkout probe and `--integration`; `mstar workflow delivery-worktree` replaces `mstar workflow integration-worktree` with no alias.

<!-- CN -->
- **迭代 prompt 面不再有 integration 分支**：`mstar-iteration`（Phase 1/2/3、PR stack、compass 模板）、`mstar-branch-worktree`、`mstar-artifacts`、`mstar-conventions`、`mstar-use-cli`、`mstar-dispatch-gates`、`mstar-pr-loop` 与项目经理参考文件现在只注册 `branch.base` / `branch.target`，把记录的 `delivery.head_ref` 当作串行集成点，并把交付工作区描述为 detached 的 `delivery_worktree_path`（HEAD 跟随该交付线）。Phase 1 只创建并记录该 checkout、不做任何 push；每次串行 merge 都发生在交付线上，每个 plan completion 发布自己的 `iteration-stack/<workflow-id>/sNN` layer ref。
- **layer ref 是唯一的 PR head**：aggregate PR 路线从运行中的正文退役——它的 head 是 `branch.integration`，该分支已不存在——因此 PR stack、修复边界、merge 冲突与 review 路径一律针对 layer ref。按旧模型注册的迭代在上一发布版完成，或停止后重新注册。
- **completion 与 close 改用交付事实**：`plan complete` 的交付组（`--delivery-base-sha` / `--delivery-result-sha` / `--delivery-layer-ref`）、detached checkout 证明与 `mstar iteration gate --delivery-head` 取代 integration 对、分支检出探测与 `--integration`；`mstar workflow delivery-worktree` 取代 `mstar workflow integration-worktree`，不提供别名。
