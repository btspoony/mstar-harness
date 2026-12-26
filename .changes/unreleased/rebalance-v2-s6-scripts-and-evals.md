---
category: Changed
packages: root
---

- Rebalanced 25 `scripts/**/*.test.ts` suites plus three concern-split `scripts/skill-eval/runner-*.test.ts` files covering drift-lint and contract guards, the skill-eval runner/manifest/report/closure/compare suite, lint-gate scanners, and release/packaging/CI scripts: extracted in-file fixtures and helpers, table-drove repeated scenarios, pruned plan-narrative comments while keeping contract pointers and live constraints, and split the oversized skill-eval runner suite by concern while preserving every unique behavior contract and gate rule with zero production changes. The reduction is a blend of code deduplication and comment/blank-line cleanup; already-compact files were left untouched.

<!-- CN -->
- 完成 25 个 `scripts/**/*.test.ts` 测试文件以及按关注点拆出的 3 个 `scripts/skill-eval/runner-*.test.ts` 文件的再平衡，覆盖 drift-lint 与契约守卫、skill-eval runner/manifest/report/closure/compare 套件、lint 门禁扫描器以及发布/打包/CI 脚本：提取文件内夹具与辅助函数，将重复场景表格化，精简计划叙事注释并保留契约指针与活约束注释，并按关注点拆分超大 skill-eval runner 套件；保留全部唯一行为契约与门禁规则，零生产代码改动。净减行数由代码去重与注释/空行清理共同构成；原本紧凑的文件保持未改动。
