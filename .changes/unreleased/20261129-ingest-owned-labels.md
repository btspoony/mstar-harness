---
category: Fixed
packages: engine
---

- Fixed **ingest false drift on human-added labels**: `issue-sync ingest` now hashes only the labels mstar itself owns (the kind facet vocabulary) against `last_request_hash`, so a label a person adds in Linear no longer reports the record as drifted forever. A changed or missing kind label is still drift.

<!-- CN -->
- 修复**ingest 对手工标签误报漂移**：`issue-sync ingest` 现在只用 mstar 自己拥有的标签（kind facet 词表）去比对 `last_request_hash`，因此人在 Linear 里新增的标签不会再让该记录永久报漂移；kind 标签变更或缺失仍然报漂移。
