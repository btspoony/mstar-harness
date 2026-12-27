---
category: Added
packages: root, engine, commands, cli
---

- Added **`@mstar-harness/engine/artifact`** and `mstar artifact pack|verify|unpack` for offline, immutable, redacted portable artifact bundles (`mstar-artifact/1`) in directory or `.tar.gz` form, with zero `store.db` access and zero network I/O.
- Added fail-closed bundle verification and safe unpacking for tampered files, size or hash mismatches, unlisted files, symlinks, path escapes, unsafe archives and blind-verifier contamination, each with actionable recovery.
- Added `--role blind-verifier` mechanical stripping of diffs, patches, source files, QC reports, PM acceptance and task reports into `strippedEntries[]`, plus kernel `redactSecrets` redaction recorded as `redacted: true`.
- Added the `artifact` command family (`artifact.pack`, `artifact.verify`, `artifact.unpack`) with owning skill `mstar-artifacts`; it publishes only on the maintenance MCP profile (`mstar mcp --profile full`), leaving the default runtime MCP tool list and schema unchanged.

<!-- CN -->
- 新增 **`@mstar-harness/engine/artifact`** 与 `mstar artifact pack|verify|unpack`，提供离线、不可变、自动脱敏的可移植产物包（`mstar-artifact/1`），支持目录与 `.tar.gz` 两种格式，零 `store.db` 访问、零网络 I/O。
- 新增 fail-closed 的产物包校验与安全解包，覆盖文件篡改、大小或哈希不符、未列文件、symlink、路径逃逸、不安全归档与盲测污染，并给出可操作的恢复步骤。
- 新增 `--role blind-verifier` 机械剔除 diff、patch、源码文件、QC 报告、PM 验收与任务报告并记录到 `strippedEntries[]`，同时使用 kernel `redactSecrets` 脱敏并记录 `redacted: true`。
- 新增 `artifact` 命令族（`artifact.pack`、`artifact.verify`、`artifact.unpack`），归属 skill 为 `mstar-artifacts`；仅在维护 MCP profile（`mstar mcp --profile full`）发布，默认 runtime MCP 工具列表与 schema 保持不变。
