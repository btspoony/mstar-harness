---
category: Added
packages: omp, root
---

- **@mstar-harness/omp** adds the opt-in `goal-verification` extension: a `before_subagent_spawn` `note` hint for the `verifier` agent reporting configured candidate model-family status (different family or `cross-family unavailable`) without returning `model`/`block`/`reason` or overriding native verifier configuration.
- With the native plugin setting `prepareSlow` (default `false`), a top-level `mstar-prepare` load switches once to `@slow` and restores the prior model once a plan Goal Contract becomes owner-confirmed; a manual model change cancels pending, failures stay silent, and no notices, advisories, or automatic continuation turns are emitted.
- Updated the omp README, host quirks, and bundle-smoke coverage for the three-extension surface.

<!-- CN -->
- **@mstar-harness/omp** 新增可选的 `goal-verification` 扩展：为 `verifier` agent 的 `before_subagent_spawn` 返回仅含 `note` 的提示，说明已配置候选模型的模型族状态（不同模型族或 `cross-family unavailable`），不返回 `model`/`block`/`reason`，也不覆盖原生 verifier 配置。
- 开启原生插件设置 `prepareSlow`（默认 `false`）后，顶层会话加载 `mstar-prepare` 时切换到 `@slow` 一次，并在计划 Goal Contract 被 owner 确认后恢复原模型一次；手动切换模型会取消待恢复状态，失败场景静默处理，不发送 notice、advisory 或自动续轮。
- 同步更新 omp README、host quirks 与 bundle-smoke 覆盖，匹配三扩展面。
