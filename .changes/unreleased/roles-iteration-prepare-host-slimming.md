---
category: Changed
packages: root
---

- Slimmed and de-shouted `mstar-roles` (`operating-contract.md`, `pr-delivery.md`, `leaf-executor-core.md`) and `mstar-iteration` (`phase-1-prepare.md`, `phase-2-worktree-lease.md`, `phase-3-iteration-close.md`) references, replacing repetitive pressure phrasing with plain rationale-backed rules, pointers to executable hooks/checks, and shorter lines while preserving all pinned headings, frozen host-hook markers, recovery paths, and Qoder packaging anchors.
- Added **Acceptance-Tests-First + Tamper-Lock** (`MSTAR_LOCKED_PATHS` / `.mstar/locked-paths.json` backed by `.github/CODEOWNERS`) and the autonomous `Stop` verification hook contract (`mstar-verify-stop.ts` + `scripts/check.sh`) to `mstar-prepare` and `mstar-phase-gates` (keeping trivial and docs-only tasks exempt), slimmed `quick-judgment-checklist.md` to 12 PM semantic checks backed by engine-command pointers, and fixed the stale `mstar iteration next` flag form to `--iteration <id>`.
- Added the **Local vs Cloud / Hook-Less Enforcement Matrix** to `mstar-host/references/host-quirks.md` (with a host-agnostic pointer in `mstar-host/SKILL.md`), documented the `agy` custom-agent `model: inherit` override quirk, aligned `plan-mode-bridge.md` with `PM Execution Boundary`, and tightened `scripts/skill-budgets.manifest.json` ceilings for the slimmed files.

<!-- CN -->
- 精简并去除 `mstar-roles`（`operating-contract.md`、`pr-delivery.md`、`leaf-executor-core.md`）与 `mstar-iteration`（`phase-1-prepare.md`、`phase-2-worktree-lease.md`、`phase-3-iteration-close.md`）参考文档中的施压式重复表述，改为简明理由规则、可执行钩子/检查指针与短行排版，同时完整保留引擎固定标题、冻结 host-hook 标记、恢复路径与 Qoder 打包锚点。
- 在 `mstar-prepare` 与 `mstar-phase-gates` 中补齐非平凡行为/功能变更的 **Acceptance-Tests-First + Tamper-Lock**（`MSTAR_LOCKED_PATHS` / `.mstar/locked-paths.json` 配合 `.github/CODEOWNERS`）与自主模式 `Stop` 校验钩子契约（`mstar-verify-stop.ts` + `scripts/check.sh`，trivial/docs-only 任务豁免），将 `quick-judgment-checklist.md` 精简为 12 项 PM 语义检查并指向引擎门禁命令，同时修正过期的 `mstar iteration next` 参数形式为 `--iteration <id>`。
- 在 `mstar-host/references/host-quirks.md` 新增 **Local vs Cloud / Hook-Less Enforcement Matrix**（`mstar-host/SKILL.md` 仅留宿主无关指针），补充 `agy` 自定义代理 `model: inherit` 覆盖参数的行为说明，将 `plan-mode-bridge.md` 与 `PM Execution Boundary` 对齐，并收紧已精简文件在 `scripts/skill-budgets.manifest.json` 中的上限。
