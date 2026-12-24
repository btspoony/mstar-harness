---
category: Changed
packages: root, engine, commands, dsh
---

- **`roles dispatch` dispatch matrix wiring:** `mstar roles dispatch` now reuses the engine `DISPATCH_MATRIX` and `antiRecursionPrecheck`, refusing retired or unknown `execute_as` targets (`dispatch.target.invalid`), leaf/`drt` callers (`dispatch.anti-recursion.zero-delegation`), `mgr -> mgr` (`dispatch.anti-recursion.self-type`), and unauthorized `pm -> mgr` (`dispatch.target.mgr-unauthorized`); an unset `MSTAR_SESSION_IDENTITY` keeps the ordinary `pm` pre-check semantics.
- **`dsh` `agent_preset` target validation:** `dsh` `subagent` / `subagent_fork` calls now validate the `agent_preset` / `agentPreset` spawn target against the caller, so a plain prompt from `pm` targeting `mgr` is refused, and an Assignment whose `execute_as` disagrees with `agent_preset` fails with `dispatch.target-role-mismatch`.
- **`dsh` `workflow` / `ralph` caller guard:** `workflow` and `ralph` runs now refuse leaf roles, `drt`, and unbound/unresolvable callers in every `workflowGate` mode (including `off`) before malformed-args fail-open, while legal delegating callers keep their existing behavior.
- **Verification open-memo recovery hint:** `inspectVerification()` now appends an executable `--reason "<reason>"` placeholder to the `resolve-memo` command when an open Steering Memo has no post-failure `on-track` recovery attempt, so copying the command no longer hits `verify.recovery-invalid`; commands for already-recovered memos stay unchanged.
- **Doctor Kimi/DSH home detection:** `detectDoctorTargets()` now resolves `kimi` via `KIMI_CODE_HOME` (default `~/.kimi-code`) and `dsh` via `DSH_HOME` (default `~/.dsh`), falling back to the default directory on unset or blank env values.
- **Unused config and dead test removal:** removed the unused `packages/opencode-v2/tsconfig.json` and the CI-skipped `packages/cli/test/render-gate.test.ts`.
- **Stale test prune and test env isolation:** pruned retired `EXPLORE_NO_BRANCH` and duplicate dispatch-gate cases, replaced silent early returns in `fallbacks-advisory.spec.ts` with `it.skipIf`, and isolated `MSTAR_SESSION_IDENTITY`, `MSTAR_PROCESS_LANG`, and `HOME` at the top level of affected test files so suites pass under inherited env values.

<!-- CN -->
- **`roles dispatch` 接入派发矩阵：** `mstar roles dispatch` 现复用引擎 `DISPATCH_MATRIX` 与 `antiRecursionPrecheck`，拒绝退役或未知的 `execute_as` 目标（`dispatch.target.invalid`）、叶/`drt` caller（`dispatch.anti-recursion.zero-delegation`）、`mgr -> mgr`（`dispatch.anti-recursion.self-type`）以及未授权的 `pm -> mgr`（`dispatch.target.mgr-unauthorized`）；未设置 `MSTAR_SESSION_IDENTITY` 时保持普通 `pm` 预检语义。
- **`dsh` `agent_preset` 目标校验：** `dsh` 的 `subagent` / `subagent_fork` 调用现按 caller 校验 `agent_preset` / `agentPreset` 派发目标，`pm` 以普通 prompt 指向 `mgr` 会被拒绝，Assignment 的 `execute_as` 与 `agent_preset` 不一致时报 `dispatch.target-role-mismatch`。
- **`dsh` `workflow` / `ralph` caller 守卫：** `workflow` 与 `ralph` 在所有 `workflowGate` 模式（含 `off`）下、malformed args fail-open 之前拒绝叶角色、`drt` 及未绑定/不可解析 caller；合法 delegating caller 行为不变。
- **验证 open memo 恢复提示：** 当 open Steering Memo 缺少失败后 `on-track` 恢复记录时，`inspectVerification()` 会在 `resolve-memo` 命令后追加可执行的 `--reason "<reason>"` 占位符，照抄不再触发 `verify.recovery-invalid`；已有恢复记录的 memo 命令保持不变。
- **Doctor Kimi/DSH 目录探测：** `detectDoctorTargets()` 对 `kimi` 读取 `KIMI_CODE_HOME`（默认 `~/.kimi-code`），对 `dsh` 读取 `DSH_HOME`（默认 `~/.dsh`），环境变量未设置或为空时回落默认目录。
- **移除闲置配置与死测试：** 删除未使用的 `packages/opencode-v2/tsconfig.json` 与 CI 不运行的 `packages/cli/test/render-gate.test.ts`。
- **裁剪过期测试与测试环境隔离：** 裁剪退役的 `EXPLORE_NO_BRANCH` 及重复派发门禁用例，将 `fallbacks-advisory.spec.ts` 中的静默早退改为 `it.skipIf`，并在受影响测试文件顶层隔离 `MSTAR_SESSION_IDENTITY`、`MSTAR_PROCESS_LANG` 与 `HOME`，使测试在继承环境变量时仍可通过。
