---
category: Changed
packages: root, cli
---

- Rebalanced **`packages/cli/src/`** test suites into **`packages/cli/test/`**: promoted non-duplicated contracts from `command-adapter`, `command-adapter-scope-load`, `leaf-seat-refusal`, `installer-safety`, and `mcp/seat`, relocated `global-cli.test.ts`, removed duplicate cases, and updated `// see` comment pointers (`packages/cli/src/` now has 0 mocked test files).
- Replaced `spyOn(process.stdout, "write")` / `spyOn(console, "log")` in **`packages/cli/src/rex-status.test.ts`** and **`hooks/src/rex-status.test.ts`** with zero-mock subprocess probes verifying stdout purity directly.

<!-- CN -->
- 将 **`packages/cli/src/`** 下的存量测试再平衡至 **`packages/cli/test/`**：提升 `command-adapter`、`command-adapter-scope-load`、`leaf-seat-refusal`、`installer-safety`、`mcp/seat` 中的非重复契约，迁移 `global-cli.test.ts`，移除重复用例并同步更新 `// see` 注释指向（`packages/cli/src/` 现已清零含 mock 测试文件）。
- 将 **`packages/cli/src/rex-status.test.ts`** 与 **`hooks/src/rex-status.test.ts`** 中的 `spyOn(process.stdout, "write")` / `spyOn(console, "log")` 替换为零 mock 子进程探针，直接校验 stdout 纯净性。
