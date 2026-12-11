---
category: Added
packages: root
---

- **Goal Contract at plan admission**: the plan template and the Prepare gate now carry one `## Goal Contract` section with the six required parts (Goal, Target users, Expected behavior change, Non-goals, Success signals, Assumptions) — five of them owner-confirmed — plus the `goal_contract_revision`, `goal_contract_confirmed_revision`, `goal_contract_confirmation` and `goal_contract_confirmed_at` declarations, so a plan states the goal it was confirmed against and an incomplete or stale contract refuses lock.
- Every shared plan renderer (engine, CLI, dsh, omp test support) emits a complete owner-confirmed contract by default and lets a fixture replace or remove it explicitly.

<!-- CN -->
- **计划准入的 Goal Contract**：plan 模板与 Prepare 门禁现要求正文一个 `## Goal Contract` 覆盖六个必需部分（Goal、Target users、Expected behavior change、Non-goals、Success signals、Assumptions），其中五个由 owner 确认，并在 front matter 声明 `goal_contract_revision`、`goal_contract_confirmed_revision`、`goal_contract_confirmation` 与 `goal_contract_confirmed_at`；契约不完整或过期即拒绝锁 plan。
- 各共享 plan renderer（engine、CLI、dsh、omp 测试支持）默认产出完整且 owner 已确认的契约，fixture 仍可显式替换或移除。
