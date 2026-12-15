---
category: Changed
packages: dsh
---

- **Bounded dsh native tool contracts (#1092):** `mstar_audit_validate` now returns bounded pages (`AUDIT_VALIDATE_PAGE_SIZE = 25` rows per list per call) with full `counts`, `list` / `offset` parameters, and `page.nextOffset` as the retrieval handle; `secrets` rows stay `{line, type}` only and secret values are never reproduced; missing and unreadable report paths return structured `refused.code` envelopes (`audit.validate.report-missing` / `audit.validate.report-unreadable`) instead of throwing. The three native tool descriptions now state seat, host-derived identity, result, refusal, write, and bounded-result contracts; `mstar_plan_bind` registers under the literal name, and the module header names the `mstar_audit` family's actual `report` / `scan` actions.

<!-- CN -->
- **dsh 原生工具有界输出与失败契约（#1092）：** `mstar_audit_validate` 现在返回有界分页结果（`AUDIT_VALIDATE_PAGE_SIZE = 25`，每个列表每次调用最多 25 条），附带截断前完整 `counts`、`list` / `offset` 参数，并以 `page.nextOffset` 作为 retrieval handle；`secrets` 行仍只含 `{line, type}`，绝不回显 secret 值；报告缺失或不可读时返回结构化 `refused.code` envelope（`audit.validate.report-missing` / `audit.validate.report-unreadable`），不再抛错。三个原生工具描述补齐席位、宿主派生身份、结果、拒绝、写入范围与有界结果契约；`mstar_plan_bind` 以字面量名称注册，模块头注释同步为 `mstar_audit` 家族实际的 `report` / `scan` action。
