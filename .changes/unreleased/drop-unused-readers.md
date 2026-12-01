---
category: Removed
packages: engine, commands
---

- Removed the unused `findRegisteredWorkflow` reader of the root `status.json` workflow list. It was not a published `@mstar-harness/engine` export and had no in-repo caller; catalog registration does not read it.
- Removed the unused `sddFailed` alias from the private `@mstar-harness/commands` barrel. `failed` stays on the SDD family module, which is what tests import.

<!-- CN -->
- 删除未使用的 `findRegisteredWorkflow`（读取根 `status.json` 工作流列表）。它不是已发布的 `@mstar-harness/engine` 导出，仓库内也没有调用方；catalog 注册并不读取它。
- 从私有的 `@mstar-harness/commands` 入口删除未使用的 `sddFailed` 别名。`failed` 仍留在 SDD family 模块上，测试从那里导入。
