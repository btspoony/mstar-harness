---
category: Fixed
packages: root, cli, opencode, opencode-v2, commands
---

- **Live OpenCode pin text matches the installed manifests.** V1 citations now name `@opencode-ai/plugin` 1.19.6, and V2 citations name `@opencode/plugin` and `@opencode/schema` 2.4.2. The V2 shape receipts that moved with that pin were rechecked against the installed declarations: `Plugin.define` is `dist/effect/plugin.d.ts:62-66`, `Tool.Error` is `dist/tool.d.ts:76`, and session bootstrap messages are `Array<SessionRequestMessage>` (`dist/effect/session.d.ts:23-37`). `tool.execute.before` on V1 is still `Promise<void>`, and the V2 `$schema` / `Mcp.LocalConfig` / agent-mode / permission-rule shapes are unchanged at the new pin. Dependency versions and historical changelogs were not rewritten.

<!-- CN -->
- **OpenCode 的现行 pin 文案与已安装的 manifest 对齐。** V1 引用改为 `@opencode-ai/plugin` 1.19.6，V2 引用改为 `@opencode/plugin` 与 `@opencode/schema` 2.4.2。随该 pin 移动的 V2 形状收据已对照已安装声明复核：`Plugin.define` 在 `dist/effect/plugin.d.ts:62-66`，`Tool.Error` 在 `dist/tool.d.ts:76`，session bootstrap 的消息是 `Array<SessionRequestMessage>`（`dist/effect/session.d.ts:23-37`）。V1 的 `tool.execute.before` 仍是 `Promise<void>`，V2 的 `$schema`、`Mcp.LocalConfig`、agent mode 与 permission rule 形状在新 pin 下未变。依赖版本与历史 changelog 未改写。
