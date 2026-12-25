---
category: Changed
packages: root
---

- Upgraded **`/codebase-test-rebalance`** to V2 with vertical-domain mode (`--domain <name>`), the Single-Owner Layer Contract (`engine` / `commands` / `cli` / `hosts`), seven dispositions (adding `Deduplicate -> Single Owner` with Cross-Layer Ability-to-Fail proof and `Compress -> Table-Driven / Journey`), and Hard Guardrail 6 (**Anti-Relocation-Only Gate**, classifying `< 15%` net Test LOC reduction with `>= 80%` pure `git mv` changes or any same-package twin file as `Layout-Only (Rebalance Incomplete)`).
- Documented V2 `test-hygiene` anti-accretion settings in `.mstarc [testing]` (`twin_file`, `bloated_file_growth`, `max_test_file_lines`, `accretion_ratio`, `max_test_to_prod_ratio`, `ratchet = off` master switch, `MIN_ACCRETION_NET_TEST_LINES = 80` anti-noise floor) and diagnostic codes (`lint.test-hygiene.twin-file`, `lint.test-hygiene.bloated-file-growth`, `lint.test-hygiene.accretion-ratio`).
- Synced `docs/commands.md`, `docs/runtime-reference.md`, `README.md`, `README_CN.md`, `AGENTS.md`, and the routing-eval corpus (4 updated cases plus `entry-test-rebalance-relocation-only-gate`, keeping the corpus at 50 cases).

<!-- CN -->
- 将 **`/codebase-test-rebalance`** 升级为 V2：新增纵向域模式（`--domain <name>`）、单归属层级契约（`engine` / `commands` / `cli` / `hosts`）、七条处置路径（新增需跨层 Ability-to-Fail 证明的 `Deduplicate -> Single Owner` 与 `Compress -> Table-Driven / Journey`）及硬护栏 6（**Anti-Relocation-Only Gate**：净 Test LOC 降幅 `< 15%` 且 `>= 80%` 文件变更为纯 `git mv`，或新增同包双胞胎文件，判定为 `Layout-Only (Rebalance Incomplete)`）。
- 记录 `.mstarc [testing]` 的 V2 `test-hygiene` 防膨胀配置项（`twin_file`、`bloated_file_growth`、`max_test_file_lines`、`accretion_ratio`、`max_test_to_prod_ratio`、`ratchet = off` 总开关、`MIN_ACCRETION_NET_TEST_LINES = 80` 降噪底线）与诊断码（`lint.test-hygiene.twin-file`、`lint.test-hygiene.bloated-file-growth`、`lint.test-hygiene.accretion-ratio`）。
- 同步更新 `docs/commands.md`、`docs/runtime-reference.md`、`README.md`、`README_CN.md`、`AGENTS.md` 与路由回归语料（更新 4 条用例并新增 `entry-test-rebalance-relocation-only-gate`，总数保持在 50 条）。
