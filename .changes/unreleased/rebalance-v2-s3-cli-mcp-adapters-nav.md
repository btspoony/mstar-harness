---
category: Changed
packages: root, engine, commands, cli
---

- Rebalanced CLI, MCP, adapter, navigation-fixture, kernel, and command test suites (`mcp-harness-root`, `command-adapter`, `tools-v2-smoke`, `mcp-identity`, `mcp-fold`, `store-collaboration`, `sdd-review-process`, `remote-provider-isolation`, `dsh-adapter`, `remote-host-roundtrip`, `verify-mstar-hermetic`, `plugin-version-alignment`, `global-cli`, `codex-agent-files`, `agy-agent-files`, `remote-sandbox-handoff`, `store-db`, `local`, `status`, `local-host-health`, `planboard`, `execution-adoption`, `execution-discard`, `definitions`, `collaboration-github-remote`): extracted in-file fixtures and helpers, table-drove repeated scenarios, fixed temp-dir leaks, and added explicit 30s–60s timeouts to consolidated subprocess tests while preserving protected CI shard paths, exported fixture IDs, and `gate-registry.ts` selectors with zero production changes.

<!-- CN -->
- 完成 CLI、MCP、适配器、导航夹具、内核与命令测试套件的再平衡（`mcp-harness-root`、`command-adapter`、`tools-v2-smoke`、`mcp-identity`、`mcp-fold`、`store-collaboration`、`sdd-review-process`、`remote-provider-isolation`、`dsh-adapter`、`remote-host-roundtrip`、`verify-mstar-hermetic`、`plugin-version-alignment`、`global-cli`、`codex-agent-files`、`agy-agent-files`、`remote-sandbox-handoff`、`store-db`、`local`、`status`、`local-host-health`、`planboard`、`execution-adoption`、`execution-discard`、`definitions`、`collaboration-github-remote`）：提取文件内夹具与辅助函数，将重复场景表格化，修复临时目录泄漏，并为合并后的子进程用例补充显式 30s–60s 超时；同时原样保留受保护的 CI 分片路径、导出夹具 ID 与 `gate-registry.ts` 选择器，零生产代码改动。
