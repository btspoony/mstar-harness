---
category: Fixed
packages: root, engine
---

- Re-pinned post-squash `sync_commit` pins in `docs/decisions/{goals,autonomy}.md` and `.agents/skills/verify-mstar/{SKILL.md,features/README.md}` to the merged `main` commit.
- Made `decisions.sync-commit-stale` and `repo-skills.sync-commit-stale` non-blocking advisory warnings/markers (exit 0); missing or unreachable `sync_commit` remains a hard violation.

<!-- CN -->
- 将 `docs/decisions/{goals,autonomy}.md` 与 `.agents/skills/verify-mstar/{SKILL.md,features/README.md}` 在 squash 合并后失效的 `sync_commit` 重新 pin 到合并后的 `main` 提交。
- 将 `decisions.sync-commit-stale` 与 `repo-skills.sync-commit-stale` 降级为非阻塞 advisory 警告/marker（exit 0）；`sync_commit` 缺失或不可达仍保持硬违规。
