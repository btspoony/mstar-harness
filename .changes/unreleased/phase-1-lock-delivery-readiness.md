---
category: Changed
packages: root
---

- **The Phase 1 host checkpoint and the compass mirrors follow the delivery model:** `phase-1-lock` now fires once the detached delivery checkout is recorded (it no longer waits for a branch push), and its readiness facts drop the remote-tip comparison. Readiness validates the checkout's HEAD rather than a push: equal to `delivery.head_ref` resolved to its commit when that ref exists, else the pinned `delivery.base_sha`, else the registered `branch.base` commit. The authored compass keeps mirroring only `iteration_base_branch` / `target_branch`; the integration-branch and checkout mirrors retire with the anchor they validated, so a host validates the ACTIVE workflow's `delivery_worktree_path` and `delivery.head_ref` instead of authored copies.

<!-- CN -->
- **Phase 1 host checkpoint 与 compass 镜像跟随交付模型**：`phase-1-lock` 现在在 detached delivery checkout 登记后触发一次（不再等待分支 push），其就绪事实删除 remote-tip 比对。就绪校验的是该 checkout 的 HEAD 而非推送：`delivery.head_ref` 存在时等于其解析出的提交，否则等于 pin 下的 `delivery.base_sha`，再无则等于注册 `branch.base` 的提交。authored compass 只继续镜像 `iteration_base_branch` / `target_branch`；integration 分支与 checkout 镜像随其校验的锚点一起退役，宿主改为校验 ACTIVE workflow 的 `delivery_worktree_path` 与 `delivery.head_ref`，而不是正文副本。
