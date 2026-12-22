---
category: Fixed
packages: root
---

- Clarified **native subagent precedence** so `pm`/`pm-iteration` prefer any host-native subagent invoke tool exposed in the live schema per the active host ref (e.g., `task`, `invoke_subagent`, `Agent`, `subagent`, `run_subagent`, `collaboration.spawn_agent`) for leaf seats (preserving presets, tool bounds, and extension hooks), overriding generic external mux/terminal hints (e.g., `herdr-core`/`hc` or `$HC_TERMINAL_ID`), and reconciled the fallback chain: use an external carrier when no native tool is exposed (or for independent long-lived/cross-machine/cross-session work), and return `Blocked` when neither exists unless explicitly overridden for this turn (`mstar-host/SKILL.md`, `mstar-host/references/capability-protocol.md`).
- Updated `orche/references/channel.md` and `orche/references/wish-handoff.md` so `pm` uses external channels unconditionally for reporting/steering with `orche`/`mgr` rather than replacing native subagent dispatch for ordinary leaf tasks, including in the `pm` launch prompt template.

<!-- CN -->
- 明确**原生子代理优先级**：当实时 schema（按当前宿主参考）暴露任一宿主原生子代理调用工具（如 `task`、`invoke_subagent`、`Agent`、`subagent`、`run_subagent`、`collaboration.spawn_agent` 等）时，`pm`/`pm-iteration` 优先用其派发叶节点（保留预设、工具边界与扩展钩子），覆盖通用外部复用器/终端提示（如 `herdr-core`/`hc` 或 `$HC_TERMINAL_ID`），并对齐回退链：无原生工具（或需独立长驻/跨机/跨会话运行）时使用外部载体，两者均不可用时返回 `Blocked`（除非本轮明确覆盖）（`mstar-host/SKILL.md`、`mstar-host/references/capability-protocol.md`）。
- 更新 `orche/references/channel.md` 与 `orche/references/wish-handoff.md`，明确 `pm` 无条件通过外部通道向 `orche`/`mgr` 汇报与纠偏，而非替代普通叶任务的原生子代理派发，并同步更新 `pm` 启动提示模板。
