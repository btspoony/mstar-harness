---
category: Changed
packages: root
---

- **Unified CLI-grammar anti-drift guards**: extracted shared `extractCliGrammar()`/`argvFailure()` into `scripts/cli-grammar.ts`; `lint:refusal-quality` now walks all six runtime packages for retired-CLI leaks while structured-envelope proof stays on the canonical engine/commands producers; Guard 1 validates real command verbs and flags across skills, rules, agents, codex TOML shells, opencode agents and hooks; added Guard 25 `SEAT_ACTIONS` parity; hardened Guard 23/24 (`.toml` coverage, tracked `packages/opencode-v2/agents/`, comma-clause negation, `mstar-feedback` presets, symmetric parenthetical exclusions, bidirectional role rows).
- **Zero-theater CI and stale-pin surfacing**: `ci.yml` passes `--diff-base` to `design-md`/`knowledge`, gates root Markdown, runs `routing-evals.test.ts` and `lint:test-hygiene`, and surfaces stale `sync_commit` advisories to the step summary and warning annotations without blocking unrelated PRs; `release-preflight.ts` prints a stale-pin summary; reusable `lint.yml` adds an optional `verify-doctor` check.
- **Parity and Direct Contract closure**: fixed the verify-mstar SQLite claim, the engine import path, the DSH bundle, Direct Contract and PR-description close-out, `workflow_id` → `run_id`, paired copies, `.gitignore`, and documented OD-004 Tailscale `--bind auto` behavior.

<!-- CN -->
- **统一 CLI 文法防漂移门禁**：抽取共享 `extractCliGrammar()`/`argvFailure()` 至 `scripts/cli-grammar.ts`；`lint:refusal-quality` 现遍历全部六个运行时包扫描退役 CLI 泄露，结构化信封证明仍由 engine/commands 规范生产者覆盖；Guard 1 校验 skills、rules、agents、codex TOML 壳、opencode agents 与 hooks 中的真实命令动词和 flag；新增 Guard 25 `SEAT_ACTIONS` parity；加固 Guard 23/24（`.toml` 覆盖、真实跟踪的 `packages/opencode-v2/agents/`、逗号子句否定、`mstar-feedback` 角色菜单、对称括号排除、双向角色行校验）。
- **消灭 CI 假绿与 stale pin 暴露**：`ci.yml` 为 `design-md`/`knowledge` 传递 `--diff-base`、纳入根 Markdown、运行 `routing-evals.test.ts` 与 `lint:test-hygiene`，并将 stale `sync_commit` advisory 写入 step summary 与 warning 注解而不阻断无关 PR；`release-preflight.ts` 输出 stale pin 摘要；可复用 `lint.yml` 新增可选 `verify-doctor` 检查。
- **parity 与 Direct Contract 闭环**：修复 verify-mstar 的 SQLite 描述、引擎导入路径、DSH bundle、Direct Contract 与 PR description 收口、`workflow_id` → `run_id`、成对副本、`.gitignore`，并记录 OD-004 Tailscale `--bind auto` 行为。
