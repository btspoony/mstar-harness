---
category: Added
packages: root, engine, commands
---

- Require **`prototyper`** and visual delivery guidance to inject resolved `DESIGN.md`/`fixture.json` tokens as `:root`, declare a structured `Token & Pattern Delta` table for intentional changes, and phase DS-delta work as `CP1` DS-First (refreshing `.agents/skills/design-system/SKILL.md` via `mstar design-md init-skill`) then `CP2` Consumer Purge.
- Added standard **`## Live Feature Invariants (Preserve Over Mock Data)`** (`R-STYLE` vs `R-FUNC`) guidance and blind-packet output (plus `--live-invariants` appended after the plan section on `mstar verify packet`), and fixed `extractLevel2SectionRaw` to match level-2 headings with ASCII or full-width parenthetical suffixes such as `## Goal Contract (r1)`.
- Added **`design-metrics.json`** capture guidance (preferring `ego-browser` with explicit close on fallback), strict runtime validation, the hybrid hard-and-advisory geometry gate (`verify.design-metrics-failed` on horizontal overflow, missing/invisible declared card borders including zero-alpha colors, or control height delta `> ±2px`), and the Geometry & Token Diff table in `visual-compare/index.html`.

<!-- CN -->
- 要求 **`prototyper`** 与视觉交付规范在存在 `DESIGN.md`/`fixture.json` 时注入 resolved tokens 作为 `:root`，对有意变更在原型顶部声明结构化 `Token & Pattern Delta` 表，并按 `CP1` DS-First（通过 `mstar design-md init-skill` 刷新 `.agents/skills/design-system/SKILL.md`）→ `CP2` Consumer Purge 分阶段交付。
- 在盲包输出与视觉评估/交付规范中新增标准 **`## Live Feature Invariants (Preserve Over Mock Data)`** 段（拆分 `R-STYLE` 与 `R-FUNC`，`mstar verify packet --live-invariants` 追加到 plan 段落之后），同时修复 `extractLevel2SectionRaw` 以匹配带括号后缀的二级标题（如 `## Goal Contract (r1)`）。
- 补充 **`design-metrics.json`** 采集规范与格式示例（优先 `ego-browser`，回退强制 `close`）、严格类型校验、混合门禁（水平溢出、缺失或零透明度的声明卡片边框、控件高度 `> ±2px` 触发 `verify.design-metrics-failed` 硬拒，其余数值高亮进盲审），并在 `visual-compare/index.html` 中嵌入 Geometry & Token Diff 几何差值表。
