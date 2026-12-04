---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to `@oh-my-pi/pi-coding-agent` **19.4.2** in the root and `@mstar-harness/omp` devDependencies, and moved the optional omp peer to `^19.4.2` so the packaged-plugin smoke test validates against the host range the package declares. `bun.lock` re-resolves the `@oh-my-pi/*` stack to 19.4.2. No adapter change was required: the advertised breaks between 19.2.1 and 19.4.2 (`maxInFlightRequests` process scoping / `ProviderSlotBroker`, `KnownProvider`/`OAuthProvider` renames, OpenAI `promptCache.breakpoint`, `SPEECH_FORMATS` import path, `CursorExecHandlers.mcpEffect`, `withThinkingLoopGuard` request context, and `complete`/`completeSimple` thinking-loop retry) are not used by the plugin's loader, session manager, event bus, MCP tool bridge or shim surfaces.

<!-- CN -->
- 将 omp 宿主基线升至 `@oh-my-pi/pi-coding-agent` **19.4.2**（根与 `@mstar-harness/omp` 开发依赖），并把可选 omp peer 升至 `^19.4.2`，使打包插件冒烟测试校验的宿主版本范围与包声明一致。`bun.lock` 将 `@oh-my-pi/*` 栈重新解析到 19.4.2。无需适配层改动：19.2.1 到 19.4.2 之间声明的破坏性变更（`maxInFlightRequests` 改为进程内作用域 / `ProviderSlotBroker`、`KnownProvider`/`OAuthProvider` 重命名、OpenAI `promptCache.breakpoint`、`SPEECH_FORMATS` 导入路径、`CursorExecHandlers.mcpEffect`、`withThinkingLoopGuard` 的 request context，以及 `complete`/`completeSimple` 的 thinking-loop 重试行为）未被插件的加载器、session manager、event bus、MCP 工具桥或 shim 面使用。
