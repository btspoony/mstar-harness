---
category: Changed
packages: root,engine,commands
---

- **Review selection replaces the standing tri wave**: plan QC reviews the integrated deliverable over the seats a round declares — one by default, an added lens seat per declared named risk, and the full three-seat wave only as an explicit `--tri "<owner>: <reason>"` override. The selector lives in `review-selection.ts` and `executionModeToN` projects it.
- **A task-level review is selected, never standing**: a declared handoff or a protected risk adds it, and only a selected review has a `task-N-review.md`; the `progress.md` complete line alone marks a verified unit.
- **Delegation records its reason**: each unit records whether it ran in the lead or in a child, why, and a writable unit the seat may not write directly is refused rather than silently kept or handed off.
- **`mstar review seats` publishes the selection**: `--risks` is required for `sdd` (including `none`), `--handoffs` and `--tri` are new, and the response gains `seats`, `lenses`, `taskReview`, `taskReviewReasons` and `policyOverride`.
- **Evidence scope**: the scenario fixtures count review and sub-agent calls; token usage, repeated reads and latency stay unmeasured without a live model run, so no token saving is claimed.

<!-- CN -->
- **评审波次由选择决定，不再恒定三席**：plan QC 评审整合交付物，席位由本轮声明选出 —— 默认一个，每个已声明的具名风险追加对应镜头席位，完整三席仅是带 `--tri "<owner>: <reason>"` 的显式 override。选择器位于 `review-selection.ts`，`executionModeToN` 投影其结果。
- **task 级 review 是按需选出的，不再恒常存在**：声明的 handoff 或受保护风险才会追加，且只有被选中的 review 才有 `task-N-review.md`；`progress.md` 的 complete 行本身即标记已验证单元。
- **委派决定记录理由**：每个单元记录其留在 lead 还是交给 child、原因为何；可写单元若本席位无权直接写入则直接拒绝，而不是静默保留或转交。
- **`mstar review seats` 输出选择结果**：`sdd` 必须声明 `--risks`（含 `none`），新增 `--handoffs` 与 `--tri`，响应增加 `seats`、`lenses`、`taskReview`、`taskReviewReasons` 与 `policyOverride`。
- **证据范围**：场景 fixture 只统计 review 与 sub-agent 调用次数；token 用量、重复读取与延迟在没有真实模型运行时保持未测量，因此不主张 token 节省。
