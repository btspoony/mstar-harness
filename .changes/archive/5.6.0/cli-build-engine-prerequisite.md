---
category: Fixed
packages: cli
---

- `bun run --cwd packages/cli build` now rebuilds `@mstar-harness/engine` declarations before compiling commands, so a stale ignored engine build no longer fails as missing-export type errors.
- Dropped the now-duplicate engine build from the package's `test` script; its build step already owns that prerequisite.

<!-- CN -->
- `bun run --cwd packages/cli build` 现在会先重建 `@mstar-harness/engine` 的声明，再编译 commands，避免因过期的引擎构建产物而报缺失导出的类型错误。
- 包内 `test` 脚本里重复的引擎构建已移除，其构建步骤已覆盖该前置条件。
