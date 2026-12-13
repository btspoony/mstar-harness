---
category: Added
packages: root, cli, engine, commands, opencode, opencode-v2, dsh, omp
---

- **New Prototyper seat for experience exploration.** It tries alternative user journeys, builds throwaway prototypes and derives design-system and test inputs, and hands the result to implementation instead of writing production code. `mstar roles direct --request-kind prototype` selects it.
- **New read-only Verifier seat for goal judgment.** It independently challenges whether a prototype, an implementation and its evidence meet the user's original goal — goal fit, prototype fidelity and evidence adequacy — without taking over PM acceptance, QC, code review or test execution. Dispatch registers it with `edit`, `bash` and nested `task` denied, so a writable disguise is refused rather than admitted; `mstar roles direct --request-kind goal-verification` selects it, and OpenCode V2 projects the same denials through the documented resource-to-effect permission map.
- **Routing, capability declarations and host shells carry both seats.** PM routes experience exploration and design handoff separately from implementation and keeps acceptance authority; role capability packs, host agent shells (`agents/`, `agy/`, `codex/`), CLI adapters and the routing-eval corpus list both roles.

<!-- CN -->
- **新增 Prototyper 角色，负责体验探索。** 它尝试多种用户旅程、构建一次性原型并提取设计系统与测试输入，然后把结果交给实现，而不编写生产代码。用 `mstar roles direct --request-kind prototype` 选择。
- **新增只读 Verifier 角色，负责目标判断。** 它独立质疑原型、实现和证据是否满足用户初衷，覆盖目标契合度、原型保真度和证据充分性，但不接管 PM 验收、QC、代码评审或测试执行。派发时以 `edit`、`bash` 与嵌套 `task` 均拒绝的权限注册，伪装成可写角色的派发会被拒绝；用 `mstar roles direct --request-kind goal-verification` 选择，OpenCode V2 通过文档化的「资源到效果」权限映射投影同一组拒绝。
- **路由、能力声明与各宿主 agent 外壳同步覆盖两个角色。** PM 把体验探索与设计交接和实现分开路由并保留验收权；角色能力包、宿主 agent 外壳（`agents/`、`agy/`、`codex/`）、CLI 适配器与 routing-eval 语料都列出这两个角色。
