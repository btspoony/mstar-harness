---
category: Changed
packages: root
---

- **Host role shells now carry one direct binding.** Every leaf shell for root `agents/`, Codex and Antigravity is reduced to `Use the drt skill and act as <role-id>.` plus host metadata; Boot chains, role-reference paths, host detection, completion templates and duplicated NEVER rules are removed while role ids and other permission/tool configuration are preserved. Review/QC shells also receive a narrow `"mstar roles direct*": allow` bash rule for the Assignment selector; this does not grant repository-write authority. The OpenCode primary `drt` overlay keeps only its direct-entry identity and host permission configuration, with the instruction `Use the drt skill.` and its View supplied by the request.
- **Dispatched review seats keep their assigned method.** The `drt` loader contract now distinguishes a PM Assignment from a direct request: an explicit Assignment binding selects the L2 SDD review or L3 QC method under the direct preset, while direct remains the default, explicit identity still wins, and lifecycle/Done/delivery authority stays out of the unit.
- **Generated host assets are checked semantically.** Shell validation derives role ids from the canonical inventory and verifies canonical-to-generated parity for role id, binding, mode and permissions across the omp, dsh and OpenCode bundles.

<!-- CN -->
- **宿主角色壳改为单行直连绑定。** root `agents/`、Codex 与 Antigravity 的每个叶子壳都缩减为 `Use the drt skill and act as <role-id>.` 加宿主元数据；移除 Boot 链、角色 reference 路径、宿主探测、完成模板与重复 NEVER 规则，同时保留角色 id 与其他权限/工具配置。评审/QC 壳另获一条窄的 `"mstar roles direct*": allow` bash 规则，仅用于 Assignment 选择器，不授予仓库写权限。OpenCode primary `drt` overlay 仅保留 direct-entry 身份与宿主权限配置，指令为 `Use the drt skill.`，其 View 由请求提供。
- **派发评审席位保留其被指派的方法。** `drt` loader 合同现区分 PM Assignment 与 direct 请求：显式 Assignment 绑定在 direct preset 下选择 L2 SDD 评审或 L3 QC 方法；direct 仍是默认，显式身份仍优先，生命周期/Done/交付权限不进入该单元。
- **生成宿主资产改为语义校验。** 壳校验从 canonical inventory 派生角色 id，并在 omp、dsh、OpenCode bundle 上验证角色 id、绑定、mode 与权限的 canonical-to-generated 一致性。
