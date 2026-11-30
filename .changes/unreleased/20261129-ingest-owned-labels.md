---
category: Fixed
packages: engine
---

- Fixed **ingest ownership of kind labels**: `issue-sync ingest` now owns exactly the labels mstar wrote for that issue — the push ledger's recorded `lastKindLabels`, falling back to the current kind's mapped label only when no ledger row exists — and requires the remote's own labels to be exactly the label the current mapping would write. Human-added labels (another kind's name, a differently-cased copy) are ignored, while a previously-owned label mstar did not remove still reports drift, as does a local kind or mapping change against an untouched remote (an mstar-owned field moved, so the next push is owed). No whole-vocabulary matching.
- The drift cause now names no direction: the remote record differs from the payload mstar last pushed and the difference may be on either side, so it offers both recoveries — run `mstar issue-sync pending` and push a changed local issue, or, for a changed remote one, correct it in Linear so it matches what mstar last pushed and then re-run `mstar issue-sync ingest` to confirm.

<!-- CN -->
- 修复**ingest 对 kind 标签的归属判定**：`issue-sync ingest` 现在只把 mstar 为该 issue 写过的标签视作自己的——推送台账记录的 `lastKindLabels`，仅当没有台账行时才回退到当前 kind 经映射得到的标签——并要求远端自有的标签恰好等于当前映射会写入的那一个。人手新增的标签（另一个 kind 的名字、仅大小写不同）被忽略；而 mstar 未移除的历史自有标签仍报漂移，本地 kind 或映射变更而对未变的远端也报漂移（mstar 自有字段已移动，下一次 push 被欠下）。不再按整个词表匹配。
- 漂移原因现不指明方向：远端记录与 mstar 上次推送的载荷不同，差异可能在任何一侧，因此两条恢复路径都会给出——本地已改用 `mstar issue-sync pending` 并推送；远端已改则先在 Linear 中改为与 mstar 上次推送一致，再重跑 `mstar issue-sync ingest` 确认。
