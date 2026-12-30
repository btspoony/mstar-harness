---
category: Breaking
packages: root, engine, commands, cli
---

- **Added the tracked `{DECISIONS_DIR}` corpus** (`decisions_dir` in `.mstarc`, falling back to `.agents/decisions/` then `docs/decisions/`), exposed as `decisionsDir` by `mstar harness paths`, and a new `mstar lint --type decisions` that validates the core decision files, subsystem goals table, autonomy tiers, and boundary precedents.
- **Clean Cut `--compass` → `--decisions`**: `mstar harness init --decisions` seeds the static read-only `.agents/skills/project-decision/SKILL.md` router and `{DECISIONS_DIR}/` starter documents (principles, goals, autonomy, precedents guide), pinning only unpinned opening `sync_commit` frontmatter on rerun; `--compass` and the retired `.agents/skills/{design-principles,project-goals}/SKILL.md` seeds are removed. `mstar lint --type repo-skills` treats `project-decision` as a static built-in router skill and drops `repo-skills.compass-length-advisory`.
- **Updated decision health and drift**: `mstar audit health` inspects `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` and active precedents, advises `decisions.router-missing` when the fixed router is absent, and refuses `audit.health.decisions-missing` when the corpus is absent; `mstar audit drift --include-decisions` targets `{DECISIONS_DIR}/precedents/`.
- **Explicit `mstar skill-draft promote` destinations**: `--to <precedent|knowledge|workflow-skill>` writes to `{DECISIONS_DIR}/precedents/`, `{KNOWLEDGE_DIR}/`, or `.agents/skills/<slug>/`; omitting both `--to` and `--target` refuses `skill-draft.destination-required`.

<!-- CN -->
- **新增受跟踪的 `{DECISIONS_DIR}` 语料**（`.mstarc` 的 `decisions_dir`，回退 `.agents/decisions/` → `docs/decisions/`），`mstar harness paths` 输出 `decisionsDir`，并新增 `mstar lint --type decisions` 校验核心决策文件、子系统目标表、自治层级与边界先例。
- **Clean Cut `--compass` → `--decisions`**：`mstar harness init --decisions` 生成静态只读 `.agents/skills/project-decision/SKILL.md` 路由器与 `{DECISIONS_DIR}/` 种子文档（principles、goals、autonomy、precedents 指南），重跑仅钉住未固定的 opening `sync_commit` frontmatter；移除 `--compass` 与已退役的 `.agents/skills/{design-principles,project-goals}/SKILL.md` 种子。`mstar lint --type repo-skills` 将 `project-decision` 视为静态内置路由器 skill 并移除 `repo-skills.compass-length-advisory`。
- **更新决策健康度与漂移**：`mstar audit health` 检查 `{DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}` 与 active 先例，缺失固定路由器时给出 `decisions.router-missing` 建议，语料缺失时拒绝 `audit.health.decisions-missing`；`mstar audit drift --include-decisions` 指向 `{DECISIONS_DIR}/precedents/`。
- **显式 `mstar skill-draft promote` 目的地**：`--to <precedent|knowledge|workflow-skill>` 写入 `{DECISIONS_DIR}/precedents/`、`{KNOWLEDGE_DIR}/` 或 `.agents/skills/<slug>/`；同时省略 `--to` 与 `--target` 时拒绝 `skill-draft.destination-required`。
