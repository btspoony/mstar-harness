---
category: Changed
packages: dsh, root
---

- Aligned the dsh host with DSH 0.4.1-alpha.1: declared the supported range through `engines.dsh`, trimmed DSH peers to imported modules, moved the remaining corridor pins and the root plugin-manager override to the alpha train, and migrated `ctx.plugin` calls to `ctx.use`.
- Removed the retired `workflow`/`ralph` gate, scripts, tests and model-facing guidance; read-only fan-out now points at multiple `subagent` calls (in Agent Mode, `tools.subagent` from one `run_code` program).
- Injected the Agent Teams prompt contract only while `agentTeams.isEnabled(agent)` is true for the carrying agent, documented Agent Mode (`ptc`/`run_code`) gate coverage, and aligned `dsh.client.inject` with its informational meaning.

<!-- CN -->
- 对齐 DSH 0.4.1-alpha.1：通过 `engines.dsh` 声明支持范围，将 DSH peer 裁剪到实际导入的模块，把剩余走廊版本与根插件管理器 override 推进到 alpha 线，并把 `ctx.plugin` 调用迁移为 `ctx.use`。
- 删除已退役的 `workflow`/`ralph` 闸门、脚本、测试与模型可见指引；只读扇出改为多个 `subagent` 调用（Agent Mode 下在一个 `run_code` 程序中调用 `tools.subagent`）。
- Agent Teams 提示契约仅在承载 agent 的 `agentTeams.isEnabled(agent)` 为真时注入，补齐 Agent Mode（`ptc`/`run_code`）门禁覆盖说明，并将 `dsh.client.inject` 对齐为信息性声明的语义。
