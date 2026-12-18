---
category: Removed
packages: root, engine, commands, cli, dsh, opencode-v2
---

- **Retired pre-5.0 file-era store migration machinery:** removed legacy register migration modules, file-era `store migrate` / `store activate` / `store retire` / `store init --discard-legacy` verbs, and their recovery/refusal paths; live store init, upgrade, backup and collaboration flows remain, with file-era inputs directed to the published 5.x bridge in `docs/migration-6.0.md`.
- **Removed retired compatibility seams:** dropped `@mstar-harness/opencode` v1 plugin detection, `assignment.presence.*` violation aliases, the dead `plan-path.conflicting-declaration` refusal code, and deduplicated write-intent validation through the shared `declaresWriteIntent` engine export.
- **Cleaned stale comments and recovery text:** corrected archived ADR pointers, removed orphan and tautological comments in the engine and hooks, fixed the version-pin scanner dead flag and docstring example, and rebuilt bundled hooks.

<!-- CN -->
- **移除 5.0 前的文件时代 store 迁移机制：** 删除遗留 register 迁移模块、文件时代的 `store migrate` / `store activate` / `store retire` / `store init --discard-legacy` 命令及其恢复/拒绝路径；保留在线的 store 初始化、升级、备份和协作流程，文件时代输入按 `docs/migration-6.0.md` 迁移到已发布的 5.x 桥接版本。
- **移除退役兼容接缝：** 删除 `@mstar-harness/opencode` v1 插件检测、`assignment.presence.*` 违规别名、无生产方的 `plan-path.conflicting-declaration` 拒绝码，并通过共享的 `declaresWriteIntent` 引擎导出对写意图校验去重。
- **清理过期注释与恢复文案：** 修正归档 ADR 指针，移除引擎与 hooks 中的孤立和同义反复注释，修复版本钉扫描器的死标志与文档示例，并重建打包 hooks。
