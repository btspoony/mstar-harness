---
category: Fixed
packages: root
---

- **Release preparation** — documented that checks on bot-created release PRs may wait for approval (`action_required`) and must be approved and re-run before merging; a repository `RELEASE_PREP_TOKEN` secret avoids the wait.
- **Knowledge corpus** — repaired references left by workflow-gate retirement, corrected drifted guidance, refreshed reviewed commit pins, and aligned the index and routing-eval corpus with file-native handoffs and the delete-in-Git retention rule.
- **Engine dependency lint** — deduplicated root-barrel scanning, removed self-package false positives, tracked the engine audit entry point, and added regression coverage locking forbidden-domain traversal at domain boundaries.
- **dsh development** — documented linked-`dist` rebuild recovery for live `dsh web` sessions and refreshed the paired README hashes.
- **Local hygiene** — recorded the completed legacy-run/worktree cleanup and kept release surfaces unchanged.

<!-- CN -->
- **发布准备**——说明 bot 创建的发布 PR 的检查可能等待批准（`action_required`），合并前需批准并重跑；配置仓库 `RELEASE_PREP_TOKEN` secret 可避免等待。
- **知识语料**——修复 workflow gate 退役后的引用，修正漂移的指导内容，刷新已审阅提交锚点，并使索引与路由评估语料对齐文件原生交接和 Git 历史保留规则。
- **Engine 依赖 lint**——对根 barrel 扫描去重，消除自包误报，追踪 engine audit 入口，并新增锁定 forbidden-domain 域边界遍历的回归测试。
- **dsh 开发**——补充运行中 `dsh web` 的 linked-`dist` 重建恢复说明，并刷新配对 README 哈希。
- **本地卫生**——记录遗留运行与 worktree 清理已完成，发布版本面保持不变。
