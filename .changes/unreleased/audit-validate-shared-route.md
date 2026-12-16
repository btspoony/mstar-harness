---
category: Breaking
packages: root, engine, commands, dsh, cli
---

- Removed the dsh native `mstar_audit_validate` tool (use the shared `mstar audit validate <report>` command, also folded as `mstar_audit` action `validate`). Added `mstar audit validate <report> [--list violations|secrets] [--offset <n>]` — the shared review-report credential validator, available on the CLI, the folded `mstar_audit` MCP family (action `validate`) and the command schema; a clean report returns zero counts, findings return `audit.validate.secrets-found` with a bounded page and `page.nextOffset` retrieval handle (secret rows carry only `line` and `type`), and missing/unreadable reports refuse as `audit.validate.report-missing` / `audit.validate.report-unreadable`.
- The dsh audit write-intent gate now consumes the shared engine validator through the kernel entry (the credential scan is unchanged) and the dsh surface exposes the two boundary tools only (`mstar_plan_bind`, `mstar_execution_clear`).
- The tool-admission manifest, spec and checker tests are updated for the retired record — no `pending-retirement` entry remains.
- Updated the `mstar-host` host-quirks dsh bullet to name the shared `mstar audit validate <report>` command.

<!-- CN -->
- 移除 dsh 原生 `mstar_audit_validate` 工具（改用共享的 `mstar audit validate <report>` 命令，也可经折叠 `mstar_audit` action `validate` 调用）。新增 `mstar audit validate <report> [--list violations|secrets] [--offset <n>]` —— 共享的评审报告凭据校验器，覆盖 CLI、折叠的 `mstar_audit` MCP 家族（action `validate`）与命令 schema；干净报告返回零计数，发现凭据时返回 `audit.validate.secrets-found` 与有界分页及 `page.nextOffset` 取回句柄（凭据行只含 `line` 与 `type`），报告缺失/不可读时以 `audit.validate.report-missing` / `audit.validate.report-unreadable` 拒绝。
- dsh 的 audit 写意图门现经 kernel 入口消费共享校验器（凭据扫描不变），dsh 表面只保留两个边界工具（`mstar_plan_bind`、`mstar_execution_clear`）。
- 工具准入清单、规格与检查器测试已按退役记录更新 —— 不再有 `pending-retirement` 条目。
- 同步更新 `mstar-host` host-quirks 的 dsh 条目，指向共享的 `mstar audit validate <report>` 命令。
