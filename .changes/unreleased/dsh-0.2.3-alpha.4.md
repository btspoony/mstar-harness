---
category: Changed
packages: dsh
---

- **dsh 0.2.3-alpha.4 upgrade**: moved the host plugin's peer train from `0.2.2-rc.5` to `0.2.3-alpha.4` (cordis `~4.2.0-alpha.3`, schemastery `^3.20.0-alpha.3`); renamed the mounted executor row to `@deepseek-ai/dsh-tool-registry-native` (`setRoot`), mounted `@deepseek-ai/dsh-session-projection` ahead of `system-prompt` (now `inject = ['sessionProjections']`), and adapted the real-composition harness to the type-only session split (`readonlyView` fakes) and the alpha.4 client `/client` bundle chunks.
- **dsh-llm-fallbacks 0.9.0-alpha.1**: bumped the devDependency and the CLI's `dshLlmFallbacks` pin from `0.8.11`; its peers match the alpha.4 train (cordis `^4.2.0-alpha.3`, `@deepseek-ai/dsh-*` `^0.2.3-alpha.4`, schemastery `^3.20.0-alpha.3`, react `^19.3.1`), and `resolveRootContext` no longer reads a bare `ctx.root`, so the fallbacks composition no longer fails `cannot get property "root" without inject`.

<!-- CN -->
- **dsh 0.2.3-alpha.4 升级**：宿主插件的 peer 版本线从 `0.2.2-rc.5` 升到 `0.2.3-alpha.4`（cordis `~4.2.0-alpha.3`、schemastery `^3.20.0-alpha.3`）；执行器行更名为 `@deepseek-ai/dsh-tool-registry-native`（`setRoot`），在 `system-prompt` 之前挂载 `@deepseek-ai/dsh-session-projection`（后者现为 `inject = ['sessionProjections']`），并让真实组合测试适配纯类型 session 拆分（`readonlyView` 假件）与 alpha.4 的客户端 `/client` 分包。
- **dsh-llm-fallbacks 0.9.0-alpha.1**：devDependency 与 CLI 的 `dshLlmFallbacks` 钉版本从 `0.8.11` 升级；peer 与 alpha.4 版本线一致（cordis `^4.2.0-alpha.3`、`@deepseek-ai/dsh-*` `^0.2.3-alpha.4`、schemastery `^3.20.0-alpha.3`、react `^19.3.1`），且 `resolveRootContext` 不再裸读 `ctx.root`，fallbacks 组合不再报 `cannot get property "root" without inject`。
