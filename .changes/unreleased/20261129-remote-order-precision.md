---
category: Fixed
packages: engine
---

- Fixed **provider-only issue ordering** in `mstar issue list`: `providerUpdatedAt` instants are now compared at full precision instead of the millisecond `Date.parse` truncation, so timestamps that differ only below a millisecond order by their true instant. Equal instants, including different fractional spellings such as `.5` and `.500`, still fall through to the `projectId` → `identity.issueId` tie-break.

<!-- CN -->
- 修复 `mstar issue list` 的**仅提供方问题排序**：`providerUpdatedAt` 时刻改为全精度比较，不再受 `Date.parse` 截断到毫秒的影响，因此仅相差亚毫秒的时间戳按其真实时刻排序。相同时刻（包括 `.5` 与 `.500` 等不同小数写法）仍落到 `projectId` → `identity.issueId` 的既定次序。
