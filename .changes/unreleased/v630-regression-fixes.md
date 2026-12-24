---
category: Fixed
packages: root, cli, engine, commands, opencode-v2
---

- **`async-sidecar` checkpoint recovery:** recommended `next[]` commands for missing `sidecar` checkpoints now include `--base-observation <abs-path> --cp-observation <abs-path>` so copying the command with real paths passes the gate.
- **`claude` host detection and skill-root:** aligned `skills/mstar-host/SKILL.md` with `detectHost` (explicit `claude` identity only) and updated `resolveSkillRoot("claude")` and `skills/mstar-host/references/hosts/claude.md` to `${CLAUDE_SKILL_DIR}/../<skill>` (sibling plugin skill directory derived from the loaded skill's base directory).
- **Retired `--pm-model` refusal:** `init` now registers a hidden `--pm-model <model>` flag and exits `1` with a stderr error message directing callers to `--orche-model` (writes `agents.orchestrator.model`) without exposing `--pm-model` in `init --help`.
- **Retired `default_agent` doctor warning:** `opencode-v2` doctor now warns when `default_agent` is set to `"project-manager"` or `"drt"` and recommends `"orchestrator"` or `"build"`.
- **Legacy V1 OpenCode slot clean cut:** removed `isLegacyV1OwnedSlot` and legacy V1 npm / `morning-star@git+…` slot stripping from the OpenCode adapter and its docs (`packages/opencode-v2/README.md`), keeping only V2 npm owned slots.
- **Test environment isolation:** isolated `verification.test.ts` English assertions with `MSTAR_PROCESS_LANG=en` and `roles-corpus.test.ts` with a temporary `fakeHome` directory so tests pass under `process=zh` configs and populated host installs.
- **`omp` anti-recursion doc sync:** updated `skills/mstar-host/SKILL.md` and `skills/mstar-host/references/capability-protocol.md` to document that `omp` also enforces in-engine anti-recursion using caller identity from `ctx.agent`.

<!-- CN -->
- **`async-sidecar` 检查点恢复命令：** 缺失 `sidecar` 检查点时推荐的 `next[]` 命令现携带 `--base-observation <abs-path> --cp-observation <abs-path>`，替换为实际路径后可直接通过门禁。
- **`claude` 宿主识别与 skill-root：** `skills/mstar-host/SKILL.md` 的 `claude` 行与 `detectHost` 对齐（仅凭显式 `claude` identity）；`resolveSkillRoot("claude")` 与 `skills/mstar-host/references/hosts/claude.md` 更新为 `${CLAUDE_SKILL_DIR}/../<skill>`（由当前已加载 skill 的 base dir 推导的插件兄弟 skill 目录）。
- **退役 `--pm-model` 拒绝提示：** `init` 现注册隐藏的 `--pm-model <model>` 参数并以 exit `1` 在 stderr 输出错误提示，指引改用 `--orche-model`（写入 `agents.orchestrator.model`），且不在 `init --help` 中暴露。
- **退役 `default_agent` doctor 告警：** `opencode-v2` doctor 现对 `default_agent` 为 `"project-manager"` 或 `"drt"` 输出告警，并建议改为 `"orchestrator"` 或 `"build"`。
- **彻底清理 V1 OpenCode slot 残留：** 从 OpenCode 适配器及其文档（`packages/opencode-v2/README.md`）移除 `isLegacyV1OwnedSlot` 与旧版 V1 npm / `morning-star@git+…` slot 清理逻辑，仅保留 V2 npm owned slots。
- **测试环境隔离：** 为 `verification.test.ts` 的英文断言用例隔离 `MSTAR_PROCESS_LANG=en`，并将 `roles-corpus.test.ts` 的 `fakeHome` 改为临时目录，确保在 `process=zh` 配置及已安装宿主环境下通过。
- **`omp` 反递归文档同步：** 更新 `skills/mstar-host/SKILL.md` 与 `skills/mstar-host/references/capability-protocol.md`，明确 `omp` 同样基于 `ctx.agent` 中的 caller identity 执行 in-engine 反递归。
