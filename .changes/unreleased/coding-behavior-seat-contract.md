---
category: Changed
packages: root
---

- **`mstar-coding-behavior` is now scoped to implementers and review seats.** Its description and standalone paragraph name its loading seats: implementer roles (`fullstack-dev`, `frontend-dev`, `ops-engineer`) load it for implementation, debugging and refactoring, while review and audit seats (`qc-specialist`, `code-reviewer` — audit executor and PR-review collect/domain seats) read only the sections and references their judgements need. No rule body moved, and standalone use still requires no other Morning Star skill.
- **Design, coordination and authoring roles no longer carry it.** `architect`, `product-manager`, `writing-specialist` and `prompt-engineer` lose the skill from their presets, load lines and read lists; the prompt-engineer conflict guard keeps it only as an authority whose rules must not be contradicted, never as a load target. The project-manager PR-description guidance now states that check selection belongs to the seat producing the evidence instead of citing the skill.
- **Shared and global pointers scope the skill to the seats that load it.** `mstar-harness-core`, `mstar-phase-gates` (including the hotfix playbook), `mstar-artifacts`, `mstar-design-md`, `mstar-design-system`, `mstar-prose`, `mstar-knowledge` and `mstar-use-cli` name the implementer and review seat scopes instead of leaving the skill unqualified, and the prose and knowledge quality gates leave the marker convention to the seats that own the code.
- **The routing-eval rubric scores behaviour compliance on implementer rounds only.** Design and coordination rounds are no longer scored on implementer-only habits, and review and audit rounds are judged on the evidence keep/delete and comment rules instead.

<!-- CN -->
- **`mstar-coding-behavior` 的加载席位收窄为实现方与审查席位。** 其 description 与 standalone 段落明确加载席位：实现角色（`fullstack-dev`、`frontend-dev`、`ops-engineer`）在实现、调试、重构时加载；审查与审计席位（`qc-specialist`、`code-reviewer` 含其 audit 与 pr-review 的 collect/domain 席位）只读取这些判断所需的小节与引用。规则正文未迁移，独立（standalone）使用仍不依赖其它 Morning Star skill。
- **设计、协调与撰写角色不再携带该 skill。** `architect`、`product-manager`、`writing-specialist` 与 `prompt-engineer` 的 preset、加载行与阅读清单中移除该 skill；prompt-engineer 的冲突守卫只把它保留为不得违背的权威，而非加载目标。project-manager 的 PR 描述指引改为说明检查选择归属产出证据的席位，不再引用该 skill。
- **共享与全局指针按加载席位限定该 skill。** `mstar-harness-core`、`mstar-phase-gates`（含 hotfix playbook）、`mstar-artifacts`、`mstar-design-md`、`mstar-design-system`、`mstar-prose`、`mstar-knowledge` 与 `mstar-use-cli` 标明实现方与审查席位的作用范围，prose 与 knowledge 质量门把标记约定留给拥有该代码的席位。
- **routing-eval 的评分维度只在实现方轮次计行为准则合规。** 设计/协调轮次不再按实现方专属习惯评分，审查/审计轮次改按证据留删与注释必要性规则评判。
