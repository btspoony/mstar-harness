---
category: Fixed
packages: root
---

- **Release preparation** — documented that PRs opened by `GITHUB_TOKEN` do not trigger pull-request workflows; use the release-preparation token or an approved manual re-run, and do not treat empty `jobs: []` runs as passing CI.
- **Knowledge corpus** — repaired references left by workflow-gate retirement, corrected drifted guidance, refreshed reviewed commit pins, and aligned the index and routing-eval corpus with file-native handoffs and the delete-in-Git retention rule.
- **Engine dependency lint** — deduplicated root-barrel scanning, removed self-package false positives, tracked the engine audit entry point, and stopped forbidden-domain traversal at domain boundaries.
- **dsh development** — documented linked-`dist` rebuild recovery for live `dsh web` sessions and refreshed the paired README hashes.
- **Local hygiene** — recorded the completed legacy-run/worktree cleanup and kept release surfaces unchanged.

<!-- CN -->
- **发布准备**——说明通过 `GITHUB_TOKEN` 创建的 PR 不会触发拉取请求工作流；应使用发布准备 token 或经批准的手动重跑，且不得把空 `jobs: []` 运行视为 CI 通过。
- **知识语料**——修复 workflow gate 退役后的引用，修正漂移的指导内容，刷新已审阅提交锚点，并使索引与路由评估语料对齐文件原生交接和 Git 历史保留规则。
- **Engine 依赖 lint**——对根 barrel 扫描去重，消除自包误报，追踪 engine audit 入口，并在域边界停止 forbidden-domain 遍历。
- **dsh 开发**——补充运行中 `dsh web` 的 linked-`dist` 重建恢复说明，并刷新配对 README 哈希。
- **本地卫生**——记录遗留运行与 worktree 清理已完成，发布版本面保持不变。
