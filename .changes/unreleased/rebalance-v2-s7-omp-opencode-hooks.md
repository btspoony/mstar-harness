---
category: Changed
packages: root, omp, opencode-v2
---

- Reviewed all 24 owned `packages/omp`, `packages/opencode-v2`, and `hooks/` test files and compressed 12 (the other 12 already-compact files were left untouched) covering coordinator identity/extension, Gate-1/Gate-2 parity, goal verification, store cutover, OpenCode V2 entry/assets/gates, git-guard, write gate, and verify-stop: extracted shared in-file fixtures and assertion helpers, table-drove repeated refusal and config-location cases, and added an explicit timeout to the consolidated git-guard bypass test with zero production changes.

<!-- CN -->
- 审阅了 `packages/omp`、`packages/opencode-v2` 与 `hooks/` 下全部 24 个归属测试文件，并压缩其中 12 个（其余 12 个已紧凑文件保持不变），覆盖协调者身份/扩展、Gate-1/Gate-2 一致性、目标校验、存储切换、OpenCode V2 入口/资产/门禁、git-guard、写入门禁与校验停止钩子：提取文件内共享夹具与断言辅助函数，将重复的拒绝与配置位置用例表格化，并为合并后的 git-guard 绕过用例补充显式超时，零生产代码改动。
