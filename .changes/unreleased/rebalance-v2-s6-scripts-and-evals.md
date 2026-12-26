---
category: Changed
packages: root
---

- Rebalanced the `scripts/` test suites (48 files, plus three concern-split `scripts/skill-eval/runner-*.test.ts` files) covering drift-lint and contract guards, the skill-eval runner/manifest/report/closure/compare suite, lint-gate scanners, and release/packaging/CI scripts: extracted in-file fixtures and helpers, table-drove repeated scenarios, fixed temp-dir leaks, replaced redundant assertions with semantic ones, and split oversized runner tests by concern while preserving every unique behavior contract and gate rule with zero production changes.

<!-- CN -->
- 完成 `scripts/` 测试套件（48 个文件，另含按关注点拆出的 3 个 `scripts/skill-eval/runner-*.test.ts` 文件）的再平衡，覆盖 drift-lint 与契约守卫、skill-eval runner/manifest/report/closure/compare 套件、lint 门禁扫描器以及发布/打包/CI 脚本：提取文件内夹具与辅助函数，将重复场景表格化，修复临时目录泄漏，以语义断言替换冗余断言，并按关注点拆分超大 runner 测试；保留全部唯一行为契约与门禁规则，零生产代码改动。
