---
category: Fixed
packages: engine
---

- Fixed `mstar verify record` so packet contamination checks scan only the canonical `## Observations` section after `## Prototype Baseline` instead of the whole packet; packets whose Goal Contract or scope metadata mention diff or verdict markers now record while contaminated or structurally tampered packets still refuse.

<!-- CN -->
- 修复 `mstar verify record` 的污染检查：仅扫描 `## Prototype Baseline` 之后规范的 `## Observations` 小节，不再扫描整份 packet；Goal Contract 或范围元数据包含 diff/verdict 字样时可正常记录，而被污染或结构被篡改的 packet 仍会被拒绝。
