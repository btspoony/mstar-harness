---
category: Changed
packages: root, engine
---

- Calibrated **Scoring V2** to `scoring-v2.0-beta.4` (preserving persisted `beta.2`/`beta.3` envelope compatibility):
  - Added optional `changedPaths?: readonly string[]` to `ScoringV2Signals` with unified sensitive-surface path detection (`auth`, `security`, `migration`, `schema`, `store`, `hook`, `contract`, `webhook`, `crypto`, `billing`, `secret`, `sql`, `sqlite`, `middleware`) and precedence `sensitiveSurface` > `changedPaths` > findings fallback (only when both are omitted), keeping clean or remediated sensitive-surface PRs at `100` (`applicable: true`). Exported `hasSensitiveChangedPath` and `resolveSensitiveSurface`.
  - Updated `verification_hygiene` so only `ci === "failing"` (`-15`) penalizes delivery score; `ci === "pending"` and `ci === "none"` carry penalty `0` (preserving `checks pending` / `checks not reported` notes and Axis 2 `verifyScore`). Exported `resolveHighRiskUnverified`, limiting automatic `high-risk-unverified` caps to unverified sensitive-surface PRs with failing CI or unresolved security findings.
  - Decoupled unlinked `spec_alignment` (`hasSpec: false`) from Review Confidence via dynamic weight renormalization (removing the fixed `-6` penalty) and updated `renderScoreBreakdown` Notes to display `no linked issue`. Kept `mstar.review/v1` free of a redundant top-level `unmet_ac` key (`synthesizeReview({ unmetAc })` remains the single input).
  - Exported `filterTruncatedScopes` to deterministically strip negative disclaimers (e.g., `"none"`, `"No truncated scopes."`, `"No broad cross-file..."`) before scoring/capping, and tightened `prReviewSeatPrompt` plus `skills/mstar-audit/references/{pr-review,finding-format}.md` so JSON `finding.body` holds only compact `Why` (no nested `**Fix sketch**`, `- **Confidence**`, or `- **Evidence tier**`).
  - Added optional `sinceSha?: string` to `RenderReviewMarkdownOptions` (`renderVerdictHead` renders ``Round N · `<sha7>` · since `<since7>` · Gate <floor>[ passed]``) and a 50-PR calibration replay test verifying 0% false caps.

<!-- CN -->
- 将 **Scoring V2** 校准升级至 `scoring-v2.0-beta.4`（保留已持久化 `beta.2`/`beta.3` envelope 解析与展示兼容性）：
  - 在 `ScoringV2Signals` 新增可选 `changedPaths?: readonly string[]`，基于统一敏感面词典（`auth`、`security`、`migration`、`schema`、`store`、`hook`、`contract`、`webhook`、`crypto`、`billing`、`secret`、`sql`、`sqlite`、`middleware`）执行路径判定，优先级为显式 `sensitiveSurface` > `changedPaths` > findings 回退（仅在两者皆省略时触发），确保干净或修复后的敏感面 PR 稳定返回 `applicable: true, score: 100`。导出 `hasSensitiveChangedPath` 与 `resolveSensitiveSurface`。
  - 调整 `verification_hygiene` 仅在 `ci === "failing"`（`-15`）时扣除交付分；`ci === "pending"` 与 `ci === "none"` 交付扣分为 `0`（保留 `checks pending` / `checks not reported` 提示及 Axis 2 `verifyScore`）。导出 `resolveHighRiskUnverified`，仅在未验证敏感面且存在 `ci-failing` 或未解决安全 finding（或显式标记）时触发 `high-risk-unverified` 封顶。
  - 将无关联 Issue 的 `spec_alignment`（`hasSpec: false`）与置信度解耦，改为动态权重重归一化（消除固定 `-6` 惩罚），并在 `renderScoreBreakdown` 的 Notes 列显示 `no linked issue`。`mstar.review/v1` 不新增冗余顶层 `unmet_ac` 字段（维持 `synthesizeReview({ unmetAc })` 单一入口）。
  - 导出 `filterTruncatedScopes`，在计分与封顶前确定性过滤显式否定免责声明（如 `"none"`、`"No truncated scopes."`、`"No broad cross-file..."`），并收紧 `prReviewSeatPrompt` 与 `skills/mstar-audit/references/{pr-review,finding-format}.md`，要求 JSON `finding.body` 仅写紧凑 `Why`（禁嵌 `**Fix sketch**`、`- **Confidence**`、`- **Evidence tier**`）。
  - 为 `RenderReviewMarkdownOptions` 新增可选 `sinceSha?: string`（`renderVerdictHead` 输出 ``Round N · `<sha7>` · since `<since7>` · Gate <floor>[ passed]``），并补充 50-PR 合成校准回放测试验证 0% 误杀。
