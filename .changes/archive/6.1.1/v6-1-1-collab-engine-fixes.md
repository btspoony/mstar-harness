---
category: Fixed
packages: engine, commands
---

- Handled `collaboration.upgrade-required`, `collaboration.not-initialized`, and `issue.batch` `store.revision-conflict` explicitly in `issue` and `milestone` refusal recovery builders so users are directed to `mstar store upgrade --operator <name>`, `mstar store init`, or reviewed `remote bind` instead of generic input hints.
- Switched issue batch `expectStore` CAS mismatches from `milestone.revision-conflict` to `store.revision-conflict` in both local and remote batch paths while preserving refusal details and recovery text.
- Updated `migration.output-exists` refusal messages in `exportRemoteMigration` to state only established facts (existing file not compared to this manifest and not modified) without claiming byte-identity.
- Re-ran `assertSelectionUnchanged` before unlinking the canonical lane in the crash-replay arm of `retireLocalPredecessorLane`.
- Refused hostile `-->`, `;`, and `=` sequences in `encodeMarker` with `sync.invalid-input` and field-specific recovery so the frozen marker format cannot be truncated or mis-split.
- Echoed caller-supplied `url` and `remoteUpdatedAt` on confirmed `issue-sync apply` report `items[]` entries (omitting them on refused and ambiguous entries).
- Added dedicated named recovery refusals for UTF-8 BOM-prefixed (`\uFEFF`) and leading-blank-line plan front matter fences instead of reporting a missing `plan_id` (leaving unterminated-fence handling unchanged).
- Wrapped post-cache-commit `remote.selector-unavailable` failures during `bindRemoteAuthority` publication so the refusal reports that the cache stage committed and this attempt published no checkout binding, keeping the shared commit-fence refusal neutral.
- Updated default `collaboration.stale-binding` recovery to name `collaboration-binding.json` inside the control harness directory only when a binding file exists there.

<!-- CN -->
- 在 `issue` 与 `milestone` 拒绝恢复逻辑中显式处理 `collaboration.upgrade-required`、`collaboration.not-initialized` 与 `issue.batch` 的 `store.revision-conflict`，引导用户执行 `mstar store upgrade --operator <name>`、`mstar store init` 或经评审的 `remote bind`，避免落回通用参数提示。
- 将本地与远端 issue 批量 `expectStore` CAS 冲突码由 `milestone.revision-conflict` 改为 `store.revision-conflict`，保留原有细节字段与恢复指引。
- 修正 `exportRemoteMigration` 的 `migration.output-exists` 拒绝文案，仅陈述已确认事实（既有文件未与当前清单比对且未被修改），不再声称字节一致。
- 在 `retireLocalPredecessorLane` 的崩溃重放分支 unlink 规范路径前重新执行 `assertSelectionUnchanged`。
- 在 `encodeMarker` 中对 `-->`、`;`、`=` 三个保留分隔符以 `sync.invalid-input` 与按字段定制的恢复指引拒绝，避免破坏冻结的 marker 格式。
- 在 `issue-sync apply` 报告的已确认 `items[]` 条目中回显调用方传入的 `url` 与 `remoteUpdatedAt`（拒绝/存疑条目不回显）。
- 为 UTF-8 BOM（`\uFEFF`）前缀和前导空行形式的 plan front matter 增加独立命名恢复提示，不再误报缺失 `plan_id`（保留未闭合 fence 分支不变）。
- 在 `bindRemoteAuthority` 发布阶段包裹缓存提交后的 `remote.selector-unavailable` 拒绝，明确报告缓存阶段已提交且本次尝试未发布 checkout binding，同时保持共享提交栅栏拒绝文案中性。
- 更新默认 `collaboration.stale-binding` 恢复指引，仅在 control harness 目录内存在 `collaboration-binding.json` 时提及该文件，并准确表述为位于目录“内”。
