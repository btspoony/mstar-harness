---
category: Added
packages: root
---

- Added object-first **scaffold and audit actions**: `harness init`, `harness paths` (resolve, or `--check` for ownership), `audit report`, `audit scan <secret-scan|supply-chain>`, and `worktree verify`. Their superseded ids stay callable until cutover.
- Narrowed the owned inputs to consumed fields: `doctor` no longer publishes an unused `--output`; `audit scan` requires its kind and refuses a field belonging to another action.
- CLI help, MCP discovery, skill references and recovery text name the new actions.

<!-- CN -->
- 新增对象优先的**脚手架与审计动作**：`harness init`、`harness paths`（解析路径，或用 `--check` 校验归属）、`audit report`、`audit scan <secret-scan|supply-chain>`、`worktree verify`。旧 id 在 cutover 前仍可调用。
- 收窄本组输入为实际消费字段：`doctor` 不再发布未使用的 `--output`；`audit scan` 必须显式指定 kind，并拒绝属于其他动作的字段。
- CLI help、MCP 发现、技能引用与恢复文本改指新动作。
