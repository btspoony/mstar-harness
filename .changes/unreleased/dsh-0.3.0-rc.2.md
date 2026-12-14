---
category: Changed
packages: root, dsh
---

- Upgraded the `@deepseek-ai/dsh-*` peer and devDependency corridor from `0.3.0-rc.1` to `0.3.0-rc.2`, and the root `@deepseek-ai/dsh-client-ui-plugin-manager` override to `0.3.0-rc.2`. Cordis (`~4.2.0`) and schemastery (`^3.20.0`) are unchanged by this release.
- Kept both `dsh-llm-fallbacks` pins — `packages/dsh` devDependency and the CLI `mstar.dshLlmFallbacks` — at `0.9.0`; its published peer range `^0.3.0-rc.1` accepts `0.3.0-rc.2`.
- The rc.2 CUA bundle retirement, the new `cua-mcp` profile, and the `agent-loop.agents` relaxation do not reach this package; no source or test-composition adaptation was required.

<!-- CN -->
- 将 `@deepseek-ai/dsh-*` peer 与 devDependency 通道从 `0.3.0-rc.1` 升到 `0.3.0-rc.2`，根 `package.json` 的 `@deepseek-ai/dsh-client-ui-plugin-manager` override 同步到 `0.3.0-rc.2`；cordis（`~4.2.0`）与 schemastery（`^3.20.0`）本次不变。
- `dsh-llm-fallbacks` 两处 pin（`packages/dsh` devDependency 与 CLI `mstar.dshLlmFallbacks`）保持 `0.9.0`，其已发布 peer 范围 `^0.3.0-rc.1` 接受 `0.3.0-rc.2`。
- rc.2 的 CUA bundle 退役、新增 `cua-mcp` profile 与 `agent-loop.agents` 放宽均不触达本包，无需源码或测试组合适配。
