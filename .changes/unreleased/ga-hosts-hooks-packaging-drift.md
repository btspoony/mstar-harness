---
category: Changed
packages: root, cli, omp, dsh
---

- **Hook target resolution hardening:** hardened `hooks/git-guard.mjs` target resolution (with matching test coverage in `hooks/git-guard.test.mjs`) and rebuilt the bundled `hooks/mstar-write-gate.mjs` and `hooks/session-context.mjs` runtime hooks.
- **Host adapters, CLI `doctor`, and package alignment:** retired `qc-specialist-3` from `agy` and `codex` agent-file generation, added `qa-engineer.md` retirement detection and backup handling for `agy` (matching `codex`), wired retired-agent checks (`qa-engineer`, `product-manager`, `qc-specialist-3`) into both explicit and bare auto-detected `doctor` runs, aligned multi-target bare `doctor` success code to `doctor.ok`, added auto-detection for bare `mstar doctor`, fixed the `omp` pre-hook hint, removed unused workflow-picker client code from `packages/dsh`, and refreshed the paired `packages/dsh` README triplet.
- **Anti-drift machine guards and stale-label cleanup:** added Guards 17–19 in `scripts/drift-lint.ts` (with unit tests in `scripts/drift-lint.test.ts`) to enforce `VERIFICATION_VERDICTS` parity across the four verification skills, `orche` carrier parity between `skills/orche/references/carriers.md` and `README.md`/`README_CN.md`, and valid `docs/adr/proposed/` citations in non-test source files under `packages/*/src/` and `scripts/`; replaced the stale `tri-review N=3` wording in `scripts/skill-eval/ablations.json`.

<!-- CN -->
- **Hook 目标解析加固：** 加固 `hooks/git-guard.mjs` 的目标解析逻辑（补充 `hooks/git-guard.test.mjs` 测试覆盖），并重建 `hooks/mstar-write-gate.mjs` 与 `hooks/session-context.mjs` 运行时 hook 打包产物。
- **宿主适配器、CLI `doctor` 与包对齐：** 从 `agy` 与 `codex` agent 文件生成逻辑中移除 `qc-specialist-3`，为 `agy` 补充与 `codex` 对齐的 `qa-engineer.md` 退役检测与备份逻辑，将已退役角色检查（`qa-engineer`、`product-manager`、`qc-specialist-3`）接入显式与裸自动检测 `doctor` 路径，将多目标裸 `doctor` 成功码对齐为 `doctor.ok`，为裸 `mstar doctor` 增加自动宿主检测，修复 `omp` pre-hook 提示，清理 `packages/dsh` 中未使用的 workflow-picker 客户端代码，并同步更新 `packages/dsh` 三语 README。
- **反漂移机器门禁与过期标签清理：** 在 `scripts/drift-lint.ts` 新增 Guard 17–19（附 `scripts/drift-lint.test.ts` 单元测试），分别校验 `VERIFICATION_VERDICTS` 在四个核心验证 skill 中的一致性、`skills/orche/references/carriers.md` 与 `README.md`/`README_CN.md` 的 `orche` 载体一致性，以及 `packages/*/src/` 与 `scripts/` 非测试源码中 `docs/adr/proposed/` 引用的有效性；将 `scripts/skill-eval/ablations.json` 中过期的 `tri-review N=3` 表述更新为 `risk-selected QC seats`。
