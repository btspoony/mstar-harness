---
type: feature
---

## English

- Require `prototyper` and visual delivery guidance to inject resolved `DESIGN.md`/`fixture.json` tokens as `:root`, declare a structured `Token & Pattern Delta` table for intentional changes, and phase DS-delta work as `CP-1` DS-First then `CP-2` Consumer Purge.
- Add standard `## Live Feature Invariants (Preserve Over Mock Data)` (`R-STYLE` vs `R-FUNC`) guidance and packet output (plus `--live-invariants` on `mstar verify packet`), and fix `extractLevel2SectionRaw` so headings with parenthetical suffixes such as `## Goal Contract (r1)` populate blind packets.
- Add `design-metrics.json` capture instructions (preferring `ego-browser` with explicit close on fallback), implement the hybrid hard-and-advisory geometry gate (`verify.design-metrics-failed` on overflow, missing declared card border, or control height delta `> ±2px`), and embed the Geometry & Token Diff table in `visual-compare/index.html`.

## 中文

- 要求 `prototyper` 与视觉交付规范在存在 `DESIGN.md`/`fixture.json` 时注入 resolved tokens 作为 `:root`，对有意变更在原型顶部声明结构化 `Token & Pattern Delta` 表，并强制带 DS Delta 的视觉任务按 `CP-1` DS-First → `CP-2` Consumer Purge 分阶段交付。
- 在盲包输出与视觉评估/交付规范中新增标准 `## Live Feature Invariants (Preserve Over Mock Data)` 段（拆分 `R-STYLE` 与 `R-FUNC`，并为 `mstar verify packet` 增加 `--live-invariants`），同时修复 `extractLevel2SectionRaw` 使带括号后缀的标题（如 `## Goal Contract (r1)`）可正确提取进盲包。
- 在浏览器采集规范补充 `design-metrics.json`（优先 `ego-browser`，回退强制 `close`），实现混合门禁（水平溢出、卡片缺边、控件高度 `> ±2px` 触发 `verify.design-metrics-failed` 硬拒，其余数值高亮进盲审），并在 `visual-compare/index.html` 中嵌入 Geometry & Token Diff 几何差值表。
