---
category: Breaking
packages: root, opencode-v2
---

- **Legacy V1 OpenCode slot clean cut:** removed `isLegacyV1OwnedSlot` and legacy V1 npm (`@mstar-harness/opencode`) / `morning-star@git+…` slot stripping from the OpenCode adapter and its docs (`packages/opencode-v2/README.md`), keeping only V2 npm owned slots. Upgrade: V1 users must manually remove old `@mstar-harness/opencode` or `morning-star@git+…` entries from `opencode.json` (or migrate to the V2 `@mstar-harness/opencode-v2` plugin entry) instead of relying on automatic adapter cleanup.

<!-- CN -->
- **旧版 V1 OpenCode slot 彻底清理：** 从 OpenCode 适配器及其文档（`packages/opencode-v2/README.md`）移除了 `isLegacyV1OwnedSlot` 与旧版 V1 npm（`@mstar-harness/opencode`）/ `morning-star@git+…` slot 自动剥离逻辑，仅保留 V2 npm owned slots。升级指引：V1 用户需手动从 `opencode.json` 中删除旧的 `@mstar-harness/opencode` 或 `morning-star@git+…` 条目（或迁移到 V2 `@mstar-harness/opencode-v2` 插件条目），不要再依赖适配器自动清理。
