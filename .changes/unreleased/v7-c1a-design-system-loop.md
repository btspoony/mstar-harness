---
category: Added
packages: root, engine, commands, cli
---

- Extended **`DESIGN.md` frontmatter schema** with optional `geometry` (`bodyTypography`, `controlHeights`, `rowHeights`, `tabHeight`), `surfacePatterns`, `primitiveGlobs`, and `designSystem` (`fixture`, `consumerRoots`, `generatedStylesheet`), plus optional `.mstarc` `[config] design_system_check` and dual-theme parity coverage for `geometry`.
- Added **conditional `.agents/skills/design-system/SKILL.md` seeding** in `mstar harness init` (only when `DESIGN.md` or `design-system/` exists; backend/CLI repos receive zero files) and explicit **`mstar design-md init-skill [--project-dir <abs>] [--force]`** (symlink-safe, refreshes only the interior of an existing root `AGENTS.md` `mstar:repo-skills` marker block with project-local skills, never touches `CLAUDE.md`).
- Added **four framework-agnostic `mstar lint --type design-md` hard checks**: bidirectional `DESIGN.md` <-> `fixture.json` sync (including `geometry` slots and explicit `unexpressed` counts), per-theme dangling CSS `var(--*)` / Tailwind `bg-(--*)` scanning with fail-safe self-cycle rejection, WCAG AA contrast (`>= 4.5:1` text, `>= 3.0:1` non-text/chart for sRGB hex and `oklch()`), and the single-source guard (`primitiveGlobs` full-repo hard reject plus `--diff-base` consumer ratchet with expiring `.design-system-allowlist.json` entries).
- Added **`skills/mstar-design-md/references/enforcement-checks.md`** and minimal pointers in `mstar-design-md` / `mstar-design-system`.

<!-- CN -->
- 扩展 **`DESIGN.md` frontmatter schema**：新增可选 `geometry`（`bodyTypography`、`controlHeights`、`rowHeights`、`tabHeight`）、`surfacePatterns`、`primitiveGlobs` 与 `designSystem`（`fixture`、`consumerRoots`、`generatedStylesheet`），以及 `.mstarc` `[config] design_system_check`；双主题对称校验同步覆盖 `geometry`。
- 新增 **`.agents/skills/design-system/SKILL.md` 条件播种**（`mstar harness init` 仅在存在 `DESIGN.md` 或 `design-system/` 时播种，纯后端/CLI 仓库零写入）与显式 **`mstar design-md init-skill [--project-dir <abs>] [--force]`**（拒绝 symlink，仅在根 `AGENTS.md` 已存在 `mstar:repo-skills` 标记时刷新块内项目本地技能，绝不动 `CLAUDE.md`）。
- 新增 **4 项框架无关 `mstar lint --type design-md` 硬检查**：`DESIGN.md` ↔ `fixture.json` 双向同步（含 `geometry` 槽位与显式 `unexpressed` 计数）、分主题悬空 CSS `var(--*)` / Tailwind `bg-(--*)` 扫描及自引用环拒绝、WCAG AA 对比度（sRGB hex 与 `oklch()`，文本 `>= 4.5:1` / 非文本与图表 `>= 3.0:1`）、以及单源守卫（`primitiveGlobs` 全仓硬拒 + 消费页默认 `--diff-base` 增量棘轮 + 会过期的 `.design-system-allowlist.json` 豁免）。
- 新增 **`skills/mstar-design-md/references/enforcement-checks.md`** 并在 `mstar-design-md` / `mstar-design-system` 补齐最小索引。
