---
category: Changed
packages: root, engine, commands, cli
---

- Enforced the **pure-SDD vs verification evidence boundary**: `{SDD_DIR}/` holds dev-task process, diffs, `review/` bundles, and optional unit-test command logs only; Goal/Verification observations, captures (`captures/<scenario-id>.png`), and blind verifier reports live exclusively under `{HARNESS_DIR}/evidence/<workflow-id>/`. `mstar verify` refuses any observation or report path inside `<harnessRoot>/sdd/` with `verify.invalid-input`.
- Unified the **Base-first verification model**: added `base_status` (`captured | feature-absent | not-applicable`) and `base_reason` to `VerificationManifest`, `mstar verify` (`--base-status`, `--base-reason`), `verify status`, and `digest.md`; `verify packet` hard-refuses `verify.base-missing` on `visual` surfaces lacking Base or explicit `feature-absent` + reason and refuses lone `--observation` on `async-sidecar`; `verify record` generates `diff-index.md` for both `sync-checkpoint` and `async-sidecar`. `plan done` Passive Workflow semantics remain unchanged.
- Upgraded **`mstar view` evidence pairing and greenfield baseline UX**: normalized scenario keys across attempt and wrapper directories (`base-<id>`, `cp<k>-<id>`, `att-<nnn>`, `captures/`, `screenshots/`), retained attempt metadata with latest-by-default selection and an attempt selector, rendered a localized greenfield baseline card for `baseStatus === "feature-absent"`, and added `CP1 ↔ CP2` visual comparison alongside `Base ↔ CPk`.
- Aligned canonical verification skills (`mstar-conventions`, `mstar-verification`, `mstar-phase-gates`, `mstar-roles`, `mstar-sdd`, `mstar-use-cli`) and `docs/commands.md` within existing Guard 14 budgets, preserving Guard 17 verdict parity tokens and host-name-free shared skills.

<!-- CN -->
- 强制落实 **Pure-SDD 与验证证据边界**：`{SDD_DIR}/` 仅存放开发任务过程、diff、`review/` 评审包和可选单测命令日志；Goal/Verification 观测、截图（`captures/<scenario-id>.png`）与盲审报告统一存放在 `{HARNESS_DIR}/evidence/<workflow-id>/`。`mstar verify` 会以 `verify.invalid-input` 拒绝任何落在 `<harnessRoot>/sdd/` 内的观测或报告路径。
- 统一 **Base-first 验证模型**：在 `VerificationManifest`、`mstar verify`（`--base-status`、`--base-reason`）、`verify status` 与 `digest.md` 中新增 `base_status`（`captured | feature-absent | not-applicable`）与 `base_reason`；`visual` 表面缺少 Base 或未声明 `feature-absent` + reason 时，`verify packet` 硬拒绝 `verify.base-missing`，`async-sidecar` 同时拒绝未配对的单独 `--observation`；`verify record` 为 `sync-checkpoint` 与 `async-sidecar` 统一生成 `diff-index.md`。`plan done` Passive Workflow 语义保持不变。
- 升级 **`mstar view` 证据配对与绿地基线体验**：规范化跨 attempt 与包装目录（`base-<id>`、`cp<k>-<id>`、`att-<nnn>`、`captures/`、`screenshots/`）的场景键，保留 attempt 元数据并默认选中最新 attempt（多 attempt 时提供选择器），对 `baseStatus === "feature-absent"` 渲染本地化绿地基线卡片，并在 `Base ↔ CPk` 之外支持 `CP1 ↔ CP2` 视觉对比。
- 对齐相关规范技能（`mstar-conventions`、`mstar-verification`、`mstar-phase-gates`、`mstar-roles`、`mstar-sdd`、`mstar-use-cli`）与 `docs/commands.md`，全部保持在现有 Guard 14 预算内，并保留 Guard 17 判定词一致性与共享技能无宿主名约束。
