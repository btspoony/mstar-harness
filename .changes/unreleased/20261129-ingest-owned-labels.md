---
category: Fixed
packages: engine
---

- Fixed **ingest false drift on human-added labels**: `issue-sync ingest` now keeps only the one label the CURRENT mapping would write for this issue — the local row's `kind` through the `[linear.mapping]` `kind` facet — when it rebuilds the payload for comparison with `last_request_hash`, which records the label that was last ACTUALLY pushed. A label a person adds in Linear (`risk` beside mstar's `bug`, or a differently-cased `BUG`) therefore no longer reports the record as drifted forever. A changed or missing kind label is still drift. The comparison holds while the effective mapping is unchanged; because the owned label comes from the current LOCAL kind and mapping rather than from what was pushed, a local kind or mapping change intentionally reports drift for an untouched remote — an mstar-owned field moved, so the next push is owed. An unchanged remote plus an unchanged local kind stays associated.
- The drift cause now names no direction: the remote record differs from the payload mstar last pushed and the difference may be on either side, so it offers both recoveries — run `mstar issue-sync pending` and push a changed local issue, or, for a changed remote one, correct it in Linear so it matches what mstar last pushed and then re-run `mstar issue-sync ingest` to confirm.

<!-- CN -->
- 修复**ingest 对手工标签误报漂移**：`issue-sync ingest` 在重建用于与 `last_request_hash`（记录的是**上次实际推送**的标签）比对的载荷时，只保留**当前映射会写入**的那一个标签——本地行 `kind` 经 `[linear.mapping]` 的 `kind` facet 映射后的名字。因此人在 Linear 里新增的标签（mstar 的 `bug` 旁的 `risk`，或大小写不同的 `BUG`）不会再让该记录永久报漂移。kind 标签变更或缺失仍然报漂移。该比对在生效映射未变时成立；又因为自有标签取自**当前**本地 kind 与映射、而非取自已推送内容，本地 kind 或映射变更会刻意对未变的远端报漂移——mstar 自有字段已移动，下一次 push 被欠下。远端未变且本地 kind 未变时保持 associated。
- 漂移原因现不指明方向：远端记录与 mstar 上次推送的载荷不同，差异可能在任何一侧，因此两条恢复路径都会给出——本地已改用 `mstar issue-sync pending` 并推送；远端已改则先在 Linear 中改为与 mstar 上次推送一致，再重跑 `mstar issue-sync ingest` 确认。

