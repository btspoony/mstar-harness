---
category: Added
packages: root
---

- Added `skills/mstar-prepare/references/empirical-research.md` defining the 4-field **Auditable Empirical Research Card** (`Principle alignment & conflicts`, `Subsystem goal & guardrail impact`, `Live read-only probe`, `Flip condition`) and **Graduated Autonomy & Revocation (`L0` / `L1`)** with single-override circuit-breaker revocation back to `L0`.
- Wired `mstar-prepare`, `mstar-solution-options`, and `project-knowledge-bootstrap.md` to the new reference, and updated `mstar-wish` Step 1 inline (preserving its standalone pack closure), without raising any existing `scripts/skill-budgets.manifest.json` ceiling (only the new `empirical-research.md` entry is added).
- Upgraded `scaffold.ts` compass templates (`renderDesignPrinciplesSkill` with `## Autonomy Tiers & Revocation (L0 / L1)` and `renderProjectGoalsSkill` with `Status` and `Baseline -> Target` cues), updated `packages/commands/test/repo-skills-and-sync-agents.test.ts` semantic assertions, and dogfooded both sections in `.agents/skills/{design-principles,project-goals}/SKILL.md`.

<!-- CN -->
- 新增 `skills/mstar-prepare/references/empirical-research.md`，定义 4 字段**可审计实证研究卡**（原则对齐与冲突、子系统目标与护栏影响、实时只读探针、反转条件）以及带单次覆写熔断机制的**分级自治与撤回契约（`L0` / `L1`）**。
- 在零上调既有 `scripts/skill-budgets.manifest.json` 上限的前提下，将 `mstar-prepare`、`mstar-solution-options` 与 `project-knowledge-bootstrap.md` 接入新参考，并在 `mstar-wish` Step 1 内联记录 4 字段卡与 `L0/L1` 级别以保持其独立包闭包（manifest 仅新增 `empirical-research.md` 一条记录）。
- 升级 `scaffold.ts` 的 compass 模板（`renderDesignPrinciplesSkill` 增加 `## Autonomy Tiers & Revocation (L0 / L1)`，`renderProjectGoalsSkill` 增加 `Status` 与 `Baseline -> Target` 提示），更新 `packages/commands/test/repo-skills-and-sync-agents.test.ts` 语义断言，并在本仓 `.agents/skills/{design-principles,project-goals}/SKILL.md` 完成 dogfood。
