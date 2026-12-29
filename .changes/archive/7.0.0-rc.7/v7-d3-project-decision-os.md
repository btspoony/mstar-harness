---
category: Changed
packages: root, engine, commands
---

- **Retire `STRATEGY.md` (clean cut)**: deleted `skills/mstar-knowledge/references/strategy-document.md`, removed its entry from `scripts/skill-budgets.manifest.json` (removal only), removed `lintStrategySections` and the `strategy` lint type from `@mstar-harness/engine` and `@mstar-harness/commands`, and updated active skill/doc pointers to `.agents/skills/{design-principles,project-goals}/SKILL.md`.
- **Opt-in Project Decision OS compass skills (`T1`)**: added `renderDesignPrinciplesSkill` / `seedDesignPrinciplesSkill` and `renderProjectGoalsSkill` / `seedProjectGoalsSkill` (symlink-refusing, zero-CLI, `<= 1 page`) wired through opt-in `mstar harness init --compass` (plain `harness init` stays unchanged); extended `mstar lint --type repo-skills` to validate `design-principles` and `project-goals` with a non-blocking `repo-skills.compass-length-advisory` above 80 lines; dogfooded both skills in this repo and refreshed the root `AGENTS.md` marker block via `mstar harness sync-agents --apply`.
- **Empirical 3-check framing**: updated `mstar-wish` and `mstar-prepare` Step 1 to consult `.agents/skills/{design-principles,project-goals}/SKILL.md` when present for principle tie-breakers, subsystem guardrails, and 1 cheapest read-only probe (deferred heavy `T2` eval runner).

<!-- CN -->
- **Clean Cut 退役 `STRATEGY.md`**：删除 `skills/mstar-knowledge/references/strategy-document.md` 及 `scripts/skill-budgets.manifest.json` 中对应条目（仅删不增）；从 `@mstar-harness/engine` 与 `@mstar-harness/commands` 移除 `lintStrategySections` 与 `strategy` lint 类型；更新活跃技能与文档指针至 `.agents/skills/{design-principles,project-goals}/SKILL.md`。
- **Opt-in 项目决策罗盘技能（`T1`）**：新增 `renderDesignPrinciplesSkill` / `seedDesignPrinciplesSkill` 与 `renderProjectGoalsSkill` / `seedProjectGoalsSkill`（拒绝 symlink、零 CLI、`<= 1` 页），通过 opt-in `mstar harness init --compass` 生成（普通 `harness init` 保持不变）；扩展 `mstar lint --type repo-skills` 识别 `design-principles` 与 `project-goals` 并对超过 80 行发出非阻塞 `repo-skills.compass-length-advisory`；在本仓 dogfood 两个技能并通过 `mstar harness sync-agents --apply` 刷新 root `AGENTS.md` marker 块。
- **轻量 3-check 实证框架**：更新 `mstar-wish` 与 `mstar-prepare` Step 1，在 `.agents/skills/{design-principles,project-goals}/SKILL.md` 存在时检查原则冲突/tie-breaker、子系统指标/护栏与 1 个最低成本只读探针（重型 `T2` eval runner 延后）。
