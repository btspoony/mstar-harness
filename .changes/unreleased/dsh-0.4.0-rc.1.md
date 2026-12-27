---
category: Changed
packages: root, dsh
---

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.3` to `0.4.0-rc.1`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.4.0-rc.1`. Cordis moves to the rc.1 cohort's `~4.3.0` peer range and schemastery to `^3.21.0`, matching the `dsh-*@0.4.0-rc.1` declarations.
- Moved both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — to `0.10.0`; its peers accept `^0.4.0-rc.1` (and keep `^0.3.0-rc.3` for the previous train), and the consumed structural service surface is unchanged.
- Adaptations for 0.4: retargeted the `MessageSourceMap` declaration to `@deepseek-ai/dsh-llm/types`, renamed the fake `agents` registry seam from `register` to `enter`, and fixed the pre-existing `Bun.spawnSync` probe typings in the install e2e specs. The removed workflow/ralph tools and packages, `AgentFactory.start()`, `session.search`, subagent `outputSchema`, system-prompt `Config` volatility, compaction/ptc-runtime and preset-delegation changes do not touch a consumed seam.

<!-- CN -->
- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.3` 升到 `0.4.0-rc.1`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.4.0-rc.1`；cordis 迁到 rc.1 cohort 的 `~4.3.0` peer 范围，schemastery 迁到 `^3.21.0`，与 `dsh-*@0.4.0-rc.1` 的声明一致。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）升到 `0.10.0`；其 peer 接受 `^0.4.0-rc.1`（同时保留 `^0.3.0-rc.3` 兼容上一版本线），本包消费的结构化服务面未变。
- 0.4 适配：将 `MessageSourceMap` 声明改到 `@deepseek-ai/dsh-llm/types`，测试假 `agents` registry 的 seam 从 `register` 更名为 `enter`，并修复安装 e2e 中既有的 `Bun.spawnSync` 探测类型错误。已删除的 workflow/ralph 工具与包、`AgentFactory.start()`、`session.search`、subagent `outputSchema`、system-prompt `Config` 可变性、compaction/ptc-runtime 与 preset delegation 改动均未触达本包消费的 seam。
