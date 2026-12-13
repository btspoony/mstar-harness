---
category: Changed
packages: root, cli, commands, omp, opencode, opencode-v2, dsh
---

- **Keep host plugins and MCP on the same release.** Managed launchers request the matching CLI version instead of the registry default. `init` installs the published omp plugin instead of linking a checkout, and updates managed OpenCode entries without replacing custom launchers. `doctor --target omp` reports plugin version mismatches. For a newer plugin, `doctor` recommends its exact CLI release or the matching local build for an unpublished checkout.

<!-- CN -->
- **宿主插件与 MCP 使用同一发行版本。** 受管启动配置改用与插件同版的 CLI，不再跟随注册表默认版本。`init` 安装已发布的 omp 插件，不再链接源码目录；更新 OpenCode 受管配置时保留自定义启动命令。`doctor --target omp` 会报告插件与 CLI 的版本差异。插件较新时，`doctor` 建议安装同版 CLI；插件尚未发布时，建议使用同一份源码构建的 CLI。
