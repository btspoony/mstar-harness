---
category: Added
packages: root
---

- Added an **MCP tool profile** selector: `mstar mcp --profile <runtime|full>`. The default `runtime` connection publishes the executing surface a leaf or coordinator unit calls; `full` adds the maintenance commands (`status.validate`, `status.findings-cleanup`, `status.tech-debt`, `planboard.check`, `issue-sync.*`, `lint`, `design-md.validate`, `skill.lint`, `roles.validate`, `plugin.validate`). A call naming a withheld action refuses as `<id>.profile-hidden` and names the reconnect recovery.
- A host launcher that omits `--profile` inherits the default, so the shipped host configurations need no edit. OpenCode's plugin `config` hook now keeps an operator's trailing arguments (`--profile full`, `--profile=full`) when it refreshes the pinned CLI version, matching the CLI installer's `pinServer` rule.
- `store.*` stays CLI-only on both profiles, and a host's own native tools are unaffected by the flag.

<!-- CN -->
- 新增 **MCP 工具档位**选择：`mstar mcp --profile <runtime|full>`。默认 `runtime` 连接发布叶子与协调单元实际调用的执行面；`full` 追加维护类命令（`status.validate`、`status.findings-cleanup`、`status.tech-debt`、`planboard.check`、`issue-sync.*`、`lint`、`design-md.validate`、`skill.lint`、`roles.validate`、`plugin.validate`）。调用被隐藏的 action 会以 `<id>.profile-hidden` 拒绝，并给出重连恢复方式。
- 未写 `--profile` 的宿主启动配置继承默认档位，随包仓库的宿主配置无需修改。OpenCode 插件的 `config` 钩子在刷新固定的 CLI 版本时会保留操作者追加的参数（`--profile full`、`--profile=full`），与 CLI 安装器的 `pinServer` 规则一致。
- `store.*` 在两个档位下都仅限 CLI；宿主自带的原生工具不受该参数影响。
