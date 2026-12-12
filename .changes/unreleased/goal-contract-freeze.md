---
category: Added
packages: root
---

- **Goal Contract at plan admission**: the plan template and the Prepare gate now carry one `## Goal Contract` section with the six required parts (Goal, Target users, Expected behavior change, Non-goals, Success signals, Assumptions) — five of them owner-confirmed — plus the `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation` and `goal_contract_confirmed_at` declarations, so a plan states the goal it was confirmed against and an incomplete or stale contract refuses lock.
- Every shared plan renderer (engine, CLI, dsh, omp test support) emits a complete owner-confirmed contract by default and lets a fixture replace or remove it explicitly.
- A Goal Contract part ignores four-space or tab indented code: an indented contract sample satisfies nothing and a visible contract beside one stays the single section, while indented list prose still fills its part.
- A bare iteration compass selector names two candidates, the harness-relative entry and the canonical `iterations/<id>/delivery-compass.md`: two readable candidates refuse as ambiguous, a sole readable root-level file is selected, and the canonical compass wins only when the root-level entry is not a readable file. An unreadable candidate still refuses instead of replaying a registration receipt.

<!-- CN -->
- **计划准入的 Goal Contract**：plan 模板与 Prepare 门禁现要求正文一个 `## Goal Contract` 覆盖六个必需部分（Goal、Target users、Expected behavior change、Non-goals、Success signals、Assumptions），其中五个由 owner 确认，并在 front matter 声明 `goal_contract_revision`、`goal_contract_confirmed_revision`、`goal_contract_confirmation` 与 `goal_contract_confirmed_at`；契约不完整或过期即拒绝锁 plan。
- 各共享 plan renderer（engine、CLI、dsh、omp 测试支持）默认产出完整且 owner 已确认的契约，fixture 仍可显式替换或移除。
- Goal Contract 的每个部分忽略四空格或制表符缩进的代码：缩进示例不算满足，可见契约旁的缩进副本不构成重复章节，缩进列表文本仍可填充该部分。
- `iteration run` 的裸 compass 选择器对应两个候选：harness 相对条目与规范的 `iterations/<id>/delivery-compass.md`。两个候选都可读时以歧义拒绝；只有根级文件可读时选中它；仅当根级条目不是可读文件时才选中规范 compass。不可读候选仍拒绝，而不会重放注册 receipt。
