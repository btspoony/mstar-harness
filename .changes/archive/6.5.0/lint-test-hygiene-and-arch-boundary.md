---
category: Added
packages: root
---

- Added **incremental test-hygiene ratchet** (`mstar lint --type test-hygiene --diff-base <ref>`), **symmetric locked-paths CI diff gate** (`mstar lint --type locked-paths --diff-base <ref>`), and **deterministic architecture import-boundary check** (`mstar lint --type arch-boundary`).
- Extended `.mstarc` with optional `[testing]` (`ratchet = warn | error | off`, `invariant_paths`) and `[architecture]` (repeatable `deny_import = <fromGlob>-><toGlob>`) sections, and added `scripts/lint-test-hygiene.ts` (`bun run lint:test-hygiene`).

<!-- CN -->
- 新增**增量 test-hygiene 棘轮**（`mstar lint --type test-hygiene --diff-base <ref>`）、**对称 locked-paths CI diff 门禁**（`mstar lint --type locked-paths --diff-base <ref>`）与**确定性架构导入边界检查**（`mstar lint --type arch-boundary`）。
- 扩展 `.mstarc` 支持可选 `[testing]`（`ratchet = warn | error | off`、`invariant_paths`）与 `[architecture]`（可重复 `deny_import = <fromGlob>-><toGlob>`）配置段，并挂载 `scripts/lint-test-hygiene.ts`（`bun run lint:test-hygiene`）。
