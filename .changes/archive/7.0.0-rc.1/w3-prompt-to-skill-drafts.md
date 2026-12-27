---
category: Added
packages: root, engine, commands
---

- Added CLI-only `mstar skill-draft generate` and `mstar skill-draft promote` for offline, human-reviewed prompt-to-skill distillation from explicitly supplied Markdown/text or exported JSONL samples, with redaction, automatic skill lint/budget checks, and explicit promotion without host configuration changes or auto-mounting.
- Added a Prompt-to-Skill method reference covering the independent-reuse threshold, operator workflow, human review checklist, and Skill Purpose Test promotion criteria, linked from `mstar-skill-authoring`.

<!-- CN -->
- 新增仅限 CLI 的 `mstar skill-draft generate` 与 `mstar skill-draft promote`，基于显式提供的 Markdown/文本或导出的 JSONL 样本离线生成经人工审查的 skill 草稿；支持脱敏、自动 skill lint 与预算检查，显式晋升时不修改宿主配置、不自动挂载。
- 新增 Prompt-to-Skill 方法参考，覆盖独立复用阈值、操作流程、人工审查清单及与 Skill Purpose Test 一致的晋升条件，并从 `mstar-skill-authoring` 链接。
