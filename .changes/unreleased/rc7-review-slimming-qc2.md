---
category: Breaking
packages: root, cli, commands, engine, dsh, omp
---

- **Two-seat QC (`qc-specialist-3` retired, clean cut):** removed `qc-specialist-3` (`qc3.md`) and its host agent shells across all surfaces with no alias or shim. Redistributed QC reviewer focuses across two seats: Seat 1 `qc-specialist` (`Architecture, contracts, and maintainability risk`, `qc1`) and Seat 2 `qc-specialist-2` (`Security, correctness, concurrency, and reliability risk`, `qc2`, absorbing `concurrency`).
- **Dual-review API and CLI flags:** renamed `--tri` to `--dual`, `assertTriIdentity` to `assertDualIdentity`, `dispatch.tri-identity.invalid` to `dispatch.dual-identity.invalid`, and the DSH read-only fan-out workflow `mstar-qc-tri` to `mstar-qc-dual`. Targeted re-review now caps at `N = 1–2` seats.
- **PR-bot-aware review seat selection (`--pr-bot` / `prBotPresent`):** aligned L3 plan QC with the orthogonal three-defense stack (`mstar verify` behavioral blind review, opt-in L2 `code-reviewer`, and PR-bot-aware L3 `mstar review seats`). When `--pr-bot` is set and `risks: []`, `mstar review seats` returns `seats: []` (0 local QC seats); declared risks add only their mapped lens seat(s) (1–2 max); `--dual "<owner>: <reason>"` overrides to both seats regardless of `--pr-bot`.

<!-- CN -->
- **双席 QC（干净移除 `qc-specialist-3`）：** 全表面移除 `qc-specialist-3`（`qc3.md`）及其宿主角色壳，无别名或兼容层。两个 QC 席位职责重新分配：席位 1 `qc-specialist`（`Architecture, contracts, and maintainability risk`，`qc1`），席位 2 `qc-specialist-2`（`Security, correctness, concurrency, and reliability risk`，`qc2`，吸收 `concurrency`）。
- **Dual-review API 与 CLI 参数：** 将 `--tri` 重命名为 `--dual`、`assertTriIdentity` 重命名为 `assertDualIdentity`、`dispatch.tri-identity.invalid` 重命名为 `dispatch.dual-identity.invalid`，并将 DSH 只读扇出脚本 `mstar-qc-tri` 重命名为 `mstar-qc-dual`。Targeted re-review 上限收敛为 `N = 1–2` 席。
- **PR bot 感知的审查席位选择（`--pr-bot` / `prBotPresent`）：** L3 Plan QC 与正交三层防线对齐（`mstar verify` 行为盲审、opt-in L2 `code-reviewer`、PR bot 感知的 L3 `mstar review seats`）。传入 `--pr-bot` 且 `risks: []` 时，`mstar review seats` 返回 `seats: []`（0 本地 QC 席位）；声明风险仅追加对应 lens 席位（最多 1–2 席）；`--dual "<owner>: <reason>"` 在任意 `--pr-bot` 状态下均强制双席。
