---
category: Fixed
packages: engine
---

- Fixed **ingest false drift on human-added labels**: `issue-sync ingest` now hashes only the one label mstar actually pushed for that issue — the local row's `kind` through the `[linear.mapping]` `kind` facet — against `last_request_hash`, so a label a person adds in Linear (`risk` beside mstar's `bug`, or a differently-cased `BUG`) no longer reports the record as drifted forever. A changed or missing kind label is still drift, and because the owned label is read from the LOCAL kind, a local kind or mapping change intentionally reports drift for an untouched remote: an mstar-owned field moved, so the next push is owed. An unchanged remote plus an unchanged local kind stays associated.

<!-- CN -->
- 修复**ingest 对手工标签误报漂移**：`issue-sync ingest` 现在只用 mstar 为该 issue 实际推送的那一个标签——本地行 `kind` 经 `[linear.mapping]` 的 `kind` facet 映射后的名字——去比对 `last_request_hash`，因此人在 Linear 里新增的标签（mstar 的 `bug` 旁的 `risk`，或大小写不同的 `BUG`）不会再让该记录永久报漂移。kind 标签变更或缺失仍然报漂移；又因为自有标签取自**本地** kind，本地 kind 或映射变更会刻意对未变的远端报漂移——mstar 自有字段已移动，下一次 push 被欠下。远端未变且本地 kind 未变时保持 associated。
