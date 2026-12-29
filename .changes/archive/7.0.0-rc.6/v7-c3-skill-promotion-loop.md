---
category: Added
packages: root, engine, commands, cli
---

- Extended **`mstar audit drift`** with `"skill"` as the 6th last-resort constraint-ladder carrier (after `remove | test | lint | runtime | prose`) and optional `--include-curated-knowledge` to emit `curatedCandidates[]` from `{KNOWLEDGE_DIR}` documents carrying `promote_candidate: true`.
- Extended **`mstar skill-draft generate|promote`** with mutually exclusive `--from-drift [--key]`, `--from-issue`, and `--from-knowledge` structured inputs, `sync_commit`/`kind`/`covered_paths`/`source_refs` frontmatter, paired falsifier bullets in `## Evidence`, and idempotent marker-interior refresh of `AGENTS.md` `<!-- mstar:repo-skills:start/end -->` (repo-local `.agents/skills/*` only; never `CLAUDE.md`).
- Added **`mstar view` skill-promotion preview & decision cards** projecting `{NOTES_DIR}/**/skill-drafts/<slug>/SKILL.md` with `Approve Promote` / `Keep as Knowledge` / `Dismiss` options backed by append-only `owner-decisions.md`.
- Documented **OD-4** proactive skill-promotion checkpoints (`ask-first` default; opt-in `skill_promotion_delegated: owner-opted-in` with 6 deterministic gates) and **OD-004** proactive Anchor Bundle + `mstar-harness view serve` launch in `mstar-wish` and `orche`.

<!-- CN -->
- 扩展 **`mstar audit drift`**：新增 `"skill"` 作为第 6 末位载体（严格位于 `remove | test | lint | runtime | prose` 之后），并新增可选 `--include-curated-knowledge` 扫描 `{KNOWLEDGE_DIR}` 中 `promote_candidate: true` 文档输出独立 `curatedCandidates[]`。
- 扩展 **`mstar skill-draft generate|promote`**：新增互斥输入 `--from-drift [--key]`、`--from-issue`、`--from-knowledge`，输出 `sync_commit`/`kind`/`covered_paths`/`source_refs` 与 `## Evidence` paired falsifier 骨架；`promote` 成功后仅幂等刷新 `AGENTS.md` 中已有的 `<!-- mstar:repo-skills:start/end -->` 标记块（仅项目 `.agents/skills/*`，零插件技能，不动 `CLAUDE.md`）。
- 新增 **`mstar view` 技能晋升预览与决策卡片**：识别 `{NOTES_DIR}/**/skill-drafts/<slug>/SKILL.md`，提供 `Approve Promote` / `Keep as Knowledge` / `Dismiss` 选项并复用 append-only `owner-decisions.md`。
- 更新 **OD-4** 主动晋升发起契约（默认 `ask-first`；显式授权 `skill_promotion_delegated: owner-opted-in` + 6 项确定性门禁）与 **OD-004**（`mstar-wish` / `orche` 主动落 Anchor Bundle 并启动 `mstar-harness view serve`）。
