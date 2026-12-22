---
category: Fixed
packages: root
---

- Extended **native subagent precedence** to `mgr` alongside `pm`/`pm-iteration` across `mstar-host/references/capability-protocol.md`, `orche/references/channel.md`, `orche/references/wish-handoff.md`, `mstar-verification/references/shared/async-sidecar.md`, `mgr/SKILL.md`, and `mgr/references/async-shadow-verification.md`: bounded `drt` seats prefer host-native subagent tools, while `orche/references/channel.md` handles `orche`/`pm` reporting/steering and external-session fallback when native subagents are unavailable.
- Documented the `task_agent_batch` detection signal on the `omp` row in `mstar-host/SKILL.md`.
- Fixed `mgr/references/async-shadow-verification.md` to prescribe `--role ops-engineer --trigger evidence-collection` / `--role verifier` (or `--request-kind goal-verification`) instead of the ambiguous `--role|--request-kind` shorthand, and aligned validation worktree tracking in both `async-sidecar.md` and `async-shadow-verification.md` to `mgr`'s dispatch ledger (`mstar verify` owns `manifest.json` and regenerates `digest.md`; never hand-edit either).
- Added a `pm and mgr native subagent precedence contract` regression suite in `scripts/orche-startup-contract.test.ts`.

<!-- CN -->
- 将**原生子代理优先（native subagent precedence）**规则从 `pm`/`pm-iteration` 扩展至 `mgr`，覆盖 `mstar-host/references/capability-protocol.md`、`orche/references/channel.md`、`orche/references/wish-handoff.md`、`mstar-verification/references/shared/async-sidecar.md`、`mgr/SKILL.md` 和 `mgr/references/async-shadow-verification.md`：有界 `drt` 席位优先使用宿主原生子代理工具，`orche/references/channel.md` 仅用于与 `orche`/`pm` 的汇报/纠偏以及无原生子代理时的外部会话回退。
- 在 `mstar-host/SKILL.md` 的 `omp` 检测行补充 `task_agent_batch` 信号说明。
- 修正 `mgr/references/async-shadow-verification.md` 中的派发示例为 `--role ops-engineer --trigger evidence-collection` / `--role verifier`（或 `--request-kind goal-verification`，取代易产生歧义的 `--role|--request-kind` 简写），并将 `async-sidecar.md` 与 `async-shadow-verification.md` 中的验证工作树追踪口径统一到 `mgr` 的 dispatch ledger（`manifest.json` 由 `mstar verify` 维护，`digest.md` 由其重新生成，均不得手改）。
- 在 `scripts/orche-startup-contract.test.ts` 中新增 `pm and mgr native subagent precedence contract` 回归测试。
