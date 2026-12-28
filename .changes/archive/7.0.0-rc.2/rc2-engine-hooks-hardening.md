---
category: Fixed
packages: root, engine
---

- **Shared owner-token file lock**: `withExclusiveFileLock` and `withCollaborationLockFile` now share a single kernel primitive (`file-lock.ts`) with owner tokens and a `.recover` slot, so stale recovery cannot delete a freshly acquired lock and release only removes a lock owned by the same token (#1470).
- **git-guard parser and publish coverage**: hardened static parsing for `env -S`/`--split-string`, quoted `$(...)` and backtick inner commands, `sh -c`/`bash -c`/`zsh -c` and static `eval`, wrapper expansion (`exec`, `nohup`, `timeout`, `nice`, `stdbuf`), and publish interception for `pnpm`/`yarn`; `git-guard.mjs` was rebuilt and its header now documents the non-sandbox boundary (#1469).
- **Unified secret redaction**: the kernel redaction rules now cover `lin_api_*` keys, `Authorization: Bearer` headers and URL userinfo, `redactVerificationSecrets` delegates to the same rules, and `delivery-check` diagnostics redact output before truncation and before writing checkout errors (#1471).
- **Portable verification journey shell**: journey commands select `sh -c` on POSIX and on `win32` when `sh` is available, falling back to `ComSpec`/`cmd.exe` (`/d /s /c`) (#1471).
- **Store backup label validation**: `takeVerifiedBackup` rejects empty, `.`/`..`, path-separator, NUL-containing, drive-prefixed or absolute `label` values with an actionable `StoreActivationError` instead of writing outside the backups directory (#1471).

<!-- CN -->
- **共享 owner-token 文件锁**：`withExclusiveFileLock` 与 `withCollaborationLockFile` 现共用 kernel 原语（`file-lock.ts`），使用 owner token 与 `.recover` 恢复槽，stale 恢复不再误删新取得的锁，释放也仅删除同 token 持有的锁（#1470）。
- **git-guard 解析与 publish 覆盖**：强化对 `env -S`/`--split-string`、引号内 `$(...)` 与反引号内层命令、`sh -c`/`bash -c`/`zsh -c` 与静态 `eval`、包装命令（`exec`、`nohup`、`timeout`、`nice`、`stdbuf`）的静态解析，并拦截 `pnpm`/`yarn` 发布；已重建 `git-guard.mjs`，顶部注释明确非沙箱边界（#1469）。
- **统一脱敏规则**：kernel 脱敏规则新增 `lin_api_*`、`Authorization: Bearer` 与 URL userinfo，`redactVerificationSecrets` 委托同一规则，`delivery-check` 诊断在截断前与写入 checkout 错误前先脱敏（#1471）。
- **verification journey 跨平台 shell**：journey 命令在 POSIX 使用 `sh -c`，在 `win32` 上优先使用可用的 `sh`，否则回退到 `ComSpec`/`cmd.exe`（`/d /s /c`）（#1471）。
- **store backup label 校验**：`takeVerifiedBackup` 拒绝空串、`.`/`..`、含路径分隔符、含 NUL、带盘符或绝对路径的 `label`，抛出可执行的 `StoreActivationError`，不再向 backups 目录之外写入（#1471）。
