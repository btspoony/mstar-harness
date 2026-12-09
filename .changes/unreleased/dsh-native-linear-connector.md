---
category: Changed
packages: dsh
---

- **Adopted the host's native Linear connector**: dropped the mstar-owned `linear-mcp` row and the `MSTAR_LINEAR_TOKEN` operator path from the profile bundle and the issue-mirror guidance. The mirror now runs through `@deepseek-ai/dsh-linear` (install/enable it, then Connect Linear on the Plugins page), loads tools through `mcp__linear__load_tools` when the connector is on-demand, and refuses by name with that recovery when the connector is absent or disabled.

<!-- CN -->
- **改用宿主的原生 Linear 连接器**：从 profile bundle 与 issue-mirror 指引中移除 mstar 自带的 `linear-mcp` 行与 `MSTAR_LINEAR_TOKEN` 路径。镜像流程改走 `@deepseek-ai/dsh-linear`（安装/启用后在 Plugins 页 Connect Linear），连接器为按需加载时先经 `mcp__linear__load_tools` 加载工具；连接器缺失或被禁用时按具名原因拒绝并给出该恢复路径。
