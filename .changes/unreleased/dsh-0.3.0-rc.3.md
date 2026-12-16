---
category: Changed
packages: root, dsh
---

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.2` to `0.3.0-rc.3`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.3.0-rc.3`. Cordis moves to the rc.3 cohort's `~4.2.1` peer range and schemastery to `^3.20.1`, matching the `dsh-*@0.3.0-rc.3` declarations.
- Kept both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — at `0.9.0`; its published peer range `^0.3.0-rc.1` accepts `0.3.0-rc.3`. The newer `0.9.1` release exists and is also compatible; the pins are unchanged.
- The rc.3 user-question timeout, optional working-directory/tool-registry config, Chat preset tool narrowing, and CUA default changes do not reach this package; no source or test-composition adaptation was required. The corridor knowledge pages record the rc.3 hop.

<!-- CN -->
- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.2` 升到 `0.3.0-rc.3`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.3.0-rc.3`；cordis 迁到 rc.3 cohort 的 `~4.2.1` peer 范围，schemastery 迁到 `^3.20.1`，与 `dsh-*@0.3.0-rc.3` 的声明一致。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）保持 `0.9.0`，其已发布 peer 范围 `^0.3.0-rc.1` 接受 `0.3.0-rc.3`；更新的 `0.9.1` 已发布且同样兼容，pin 不变。
- rc.3 的 user-question 超时、working-directory/tool-registry 可选配置、Chat preset 工具收窄与 CUA 默认值均不触达本包，无需源码或测试组合适配；走廊知识页记录了 rc.3 这一跳。
