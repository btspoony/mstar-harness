---
category: Changed
packages: root, engine, commands, cli
---

- **Layer 3 closure for reusable skills:** promoted `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, and `mstar-use-cli` to `Lifecycle-independent (Layer 3 pure domain method)`, aligned `mstar-prepare`'s frontmatter description with upstream Anchor Bundles and downstream plan-lock binding, updated `mstar-harness-core` (collapsing duplicate `mstar-collaboration` index rows), `mgr`, and `docs/runtime-reference.md`, and recorded the Layer 2/Layer 3 boundary ADR (keeping `mstar-branch-worktree` and `mstar-review-qc` in Layer 2).
- **Repository issue-write actor alignment:** documented and aligned `assertIssueWriteSeat` for authorized lead seats (`project-manager` and `mgr`) on repository-scoped `mstar issue` / `mstar milestone assign` writes while keeping `mstar plan issue-add` / `issue-close` (`issueWriteSeat`) `project-manager`-only and refusing leaf seats, `drt`, and `orche`.

<!-- CN -->

- **Layer 3 纯领域方法收口：** 将 `mstar-collaboration`、`mstar-pr-loop`、`mstar-conventions` 与 `mstar-use-cli` 升级为 `Lifecycle-independent (Layer 3 pure domain method)`，同步更新 `mstar-prepare` 简介以覆盖上游 Anchor Bundle 与下游锁 plan 绑定，更新 `mstar-harness-core`（合并重复的 `mstar-collaboration` 索引行）、`mgr` 与 `docs/runtime-reference.md`，并新增 ADR 记录 Layer 2/Layer 3 边界（明确 `mstar-branch-worktree` 与 `mstar-review-qc` 保留在 Layer 2）。
- **仓库级 issue 写入席位对齐：** 文档化并对齐 `assertIssueWriteSeat` 至 Layer 0 授权 lead 席位（`project-manager` 与 `mgr`），用于仓库级 `mstar issue` / `mstar milestone assign` 写入；Layer 2 计划内 `mstar plan issue-add` / `issue-close`（`issueWriteSeat`）仍仅限 `project-manager`，继续拒绝叶席位、`drt` 与 `orche`。
