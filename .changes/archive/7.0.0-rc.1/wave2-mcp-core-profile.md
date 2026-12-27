---
category: Changed
packages: root, commands, cli
---

- Restricted the default `mstar mcp` runtime profile to the five core control-plane families — `status`, `plan`, `verify`, `view` and `schema` (23 command ids) — publishing exactly `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view` and `mstar_schema`; `mstar_store` is not published.
- Moved every other MCP-published command family and maintenance action (`workflow.*`, `session.*`, `iteration.*`, `worktree.*`, `issue.*`, `milestone.*`, `sdd.*`, `audit.*`, `lint`, `roles.*`, `review.*`, `pr.*`, `harness.*`, `doctor`, `host.*`, `persist.*`, `issue-sync.*`, `artifact.*` and `plan.findings-cleanup`) to `mstar mcp --profile full`, which keeps the complete 23-tool MCP catalogue unchanged. This is a clean cut with no compatibility alias; the CLI command surface is unchanged.
- Kept withheld calls actionable: hidden same-family actions refuse as `<id>.profile-hidden` naming `mstar mcp --profile full`, wholly hidden family tool-name calls return a transport error naming `mstar mcp --profile full`, the CLI-only store family returns the CLI recovery route and `mstar schema --family store`, and `mstar_schema` marks hidden members `profile: "full"` / CLI-only members `transport: "cli"`.
- Measured over real stdio `tools/list`: the default runtime dropped from 20 tools / 30,608 JSON schema bytes to 5 tools / 9,986 bytes (-67.4%), and `--profile full` stayed at 23 tools / 33,812 bytes.
- Updated the runtime reference, command reference, architecture spec, architecture-pattern knowledge note, install guide and an architecture decision record for the five-family runtime profile.

<!-- CN -->
- 默认 `mstar mcp` runtime profile 收口为五个核心控制面族 —— `status`、`plan`、`verify`、`view` 与 `schema`（23 个命令 id），仅发布 `mstar_status`、`mstar_plan`、`mstar_verify`、`mstar_view` 与 `mstar_schema`；`mstar_store` 不发布。
- 其余全部 MCP 发布命令族与维护 action（`workflow.*`、`session.*`、`iteration.*`、`worktree.*`、`issue.*`、`milestone.*`、`sdd.*`、`audit.*`、`lint`、`roles.*`、`review.*`、`pr.*`、`harness.*`、`doctor`、`host.*`、`persist.*`、`issue-sync.*`、`artifact.*` 及 `plan.findings-cleanup`）移入 `mstar mcp --profile full`，完整 23 个工具的 MCP 目录保持不变；干净切换、不保留兼容别名，CLI 命令面 100% 不变。
- 隐藏调用保持可操作：同族隐藏 action 以 `<id>.profile-hidden` 拒绝并指向 `mstar mcp --profile full`；整族隐藏工具名调用返回指向 `mstar mcp --profile full` 的传输错误；仅 CLI 的 store 族返回 CLI 恢复路径与 `mstar schema --family store`；`mstar_schema` 标注隐藏成员 `profile: "full"`、仅 CLI 成员 `transport: "cli"`。
- 真实 stdio `tools/list` 实测：默认 runtime 从 20 个工具 / 30,608 JSON schema 字节降至 5 个工具 / 9,986 字节（-67.4%），`--profile full` 保持 23 个工具 / 33,812 字节。
- 同步更新运行时参考、命令参考、架构规范、架构模式知识笔记、安装指南与架构决策记录。
