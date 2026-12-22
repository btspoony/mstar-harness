---
category: Fixed
packages: root
---

- Clarified **native subagent precedence** so `pm`/`pm-iteration` prefer a host's native subagent invoke tool (`task`, `invoke_subagent`, `Agent`, `subagent`) for leaf seats (preserving presets, tool bounds, and extension hooks), overriding generic external mux/terminal hints (e.g., `herdr-core`/`hc` or `$HC_TERMINAL_ID`); external carriers stay for runs without a native tool or independent long-lived/cross-machine/cross-session work (`mstar-host/references/capability-protocol.md`).
- Updated `orche/references/channel.md` and `orche/references/wish-handoff.md` so `pm` uses external channels for reporting/steering with `orche`/`mgr` rather than replacing native subagent dispatch for ordinary leaf tasks, including in the `pm` launch prompt template.

<!-- CN -->
- 明确**原生子代理优先级**：当宿主提供原生子代理调用工具（`task`、`invoke_subagent`、`Agent`、`subagent`）时，`pm`/`pm-iteration` 优先用其派发叶节点（保留预设、工具边界与扩展钩子），覆盖通用外部复用器/终端提示（如 `herdr-core`/`hc` 或 `$HC_TERMINAL_ID`）；仅在无原生工具或需独立长驻/跨机/跨会话运行时使用外部载体（`mstar-host/references/capability-protocol.md`）。
- 更新 `orche/references/channel.md` 与 `orche/references/wish-handoff.md`，明确 `pm` 打开外部通道用于向 `orche`/`mgr` 汇报与纠偏，而非替代普通叶任务的原生子代理派发，并同步更新 `pm` 启动提示模板。
