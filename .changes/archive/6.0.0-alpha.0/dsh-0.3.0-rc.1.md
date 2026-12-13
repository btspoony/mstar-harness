---
category: Changed
packages: root,cli,dsh
---

- **dsh 0.3.0-rc.1 upgrade**: moved the host plugin's whole peer train from `0.2.3-alpha.4` to `0.3.0-rc.1`, cordis from `~4.2.0-alpha.3` to `~4.2.0`, schemastery from `^3.20.0-alpha.3` to `^3.20.0`, and refreshed `bun.lock`; the root `dsh-client-ui-plugin-manager` override follows the train. Every `@deepseek-ai/dsh-*` peer the package declares exists at `0.3.0-rc.1` on npm. `@deepseek-ai/dsh-session-projection` now injects `sessionData`, so both hand-built test compositions mount the real `@deepseek-ai/dsh-session-data-persisted` provider ahead of it (a test-only devDependency); without that provider the projection row never activates and `ctx.tools` stays undefined. The exec-host rename, the projection checkpoint removals and the agent-preset semantic changes do not cross the surface this package consumes.
- **dsh-llm-fallbacks 0.9.0**: bumped the `packages/dsh` devDependency and the CLI's `dshLlmFallbacks` pin from `0.9.0-alpha.1`; its peers match the rc.1 train (cordis `^4.2.0`, `dsh-*` `^0.3.0-rc.1`, schemastery `^3.20.0`, react `^19.3.1`), and the consumed `FallbacksService`, `presetRoles` and seed-type surface is unchanged.

<!-- CN -->
- **dsh 0.3.0-rc.1 升级**：宿主插件的 peer 版本线从 `0.2.3-alpha.4` 整体升到 `0.3.0-rc.1`，cordis 从 `~4.2.0-alpha.3` 升到 `~4.2.0`，schemastery 从 `^3.20.0-alpha.3` 升到 `^3.20.0`，并刷新 `bun.lock`；根 `dsh-client-ui-plugin-manager` override 随版本线更新。本包声明的每个 `@deepseek-ai/dsh-*` peer 在 npm 上都存在 `0.3.0-rc.1`。`@deepseek-ai/dsh-session-projection` 现在注入 `sessionData`，因此两个手写测试组合都在它之前挂载真实的 `@deepseek-ai/dsh-session-data-persisted` provider（仅测试用的 devDependency）；缺少该 provider 时投影行不会激活，`ctx.tools` 保持 undefined。exec-host 改名、投影 checkpoint 移除与 agent-preset 语义变更均未触及本包消费的接口面。
- **dsh-llm-fallbacks 0.9.0**：`packages/dsh` 的 devDependency 与 CLI 的 `dshLlmFallbacks` 钉版本从 `0.9.0-alpha.1` 升级；其 peer 与 rc.1 版本线一致（cordis `^4.2.0`、`dsh-*` `^0.3.0-rc.1`、schemastery `^3.20.0`、react `^19.3.1`），且本包消费的 `FallbacksService`、`presetRoles` 与 seed 类型面未变。
