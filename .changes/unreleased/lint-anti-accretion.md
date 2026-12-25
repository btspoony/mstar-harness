---
category: Added
packages: root, engine, commands
---

- Added **three structural anti-accretion checks** to `mstar lint --type test-hygiene --diff-base <ref>`: `twin-file` (same-dir or cross-layer `src/`+`test/` duplicate test files), `bloated-file-growth` (test files exceeding the line threshold that grow or are newly added), and `accretion-ratio` (diff-wide net test-to-production line ratio above threshold with at least 80 net test lines).
- Extended `.mstarc` `[testing]` configuration with per-check keys `twin_file`, `bloated_file_growth`, `max_test_file_lines`, `accretion_ratio`, and `max_test_to_prod_ratio` (when omitted, `twin_file` inherits `[testing] ratchet` while `bloated_file_growth` and `accretion_ratio` default to `warn`), and enabled defaults in this repository's `.mstarc` (`twin_file=error`, `bloated_file_growth=warn`, `max_test_file_lines=1500`, `accretion_ratio=warn`, `max_test_to_prod_ratio=1.5`).

<!-- CN -->
- 为 `mstar lint --type test-hygiene --diff-base <ref>` 新增**三项反膨胀结构检查**：`twin-file`（同目录或跨 `src/`+`test/` 层的重复测试文件）、`bloated-file-growth`（超过行数阈值且新增或净增长的测试文件）以及 `accretion-ratio`（净增测试行数至少 80 行且超过测试/生产代码行比例阈值的 diff）。
- 扩展 `.mstarc` 的 `[testing]` 配置段，新增 `twin_file`、`bloated_file_growth`、`max_test_file_lines`、`accretion_ratio` 与 `max_test_to_prod_ratio` 配置项（省略时，`twin_file` 继承 `[testing] ratchet`，而 `bloated_file_growth` 与 `accretion_ratio` 默认为 `warn`），并在本仓库 `.mstarc` 中启用默认值（`twin_file=error`、`bloated_file_growth=warn`、`max_test_file_lines=1500`、`accretion_ratio=warn`、`max_test_to_prod_ratio=1.5`）。
