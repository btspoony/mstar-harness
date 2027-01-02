---
category: Fixed
packages: root
---

- **Verification scorecard polish**: `mstar view` claim rows keep `evidence_tier` values fully readable without truncation or word breaks, the claims table uses explicit column widths, disclosure chevrons match prototype p1, and the card title reads "Verification evidence" (`验收证据` in zh); State D absence stays disclosure-free as a deliberate contract deviation.
- **Scorecard layout deviations**: claims column widths are tuned to the CP card width (~1056px vs prototype p1 ~1390px) and claims table header horizontal padding uses `--ms-space-1` (4px) deliberately so all 8 headers stay single-line and rows stay 50px; `evidence_tier`/`severity` tones keep the existing live `--ms-*` token mapping (unchanged from base).
- **Provider boundary tests**: replaced brittle inbound MCP import-spelling assertions with manifest and parsed-import server-transport boundary checks.
- **Role preset contract tests**: `drt-startup-contract.test.ts` now asserts that non-implementer roles never receive `mstar-coding-behavior` and that `Skill presets: none` excludes it for every declaring role.
- **Health refresh**: re-pinned `verify-mstar` and `docs/decisions/goals.md` `sync_commit` to verified baseline commits.

<!-- CN -->
- **验收记分卡视觉润色**：`mstar view` 的断言明细中 `evidence_tier` 值完整可读、不截断不拆词；断言表使用显式列宽；折叠区展开箭头与原型 p1 一致；卡片标题改为“验收证据”（英文为 "Verification evidence"）；State D 降级态保持无折叠摘要，作为契约合规的刻意偏差记录。
- **记分卡布局刻意偏差**：断言表列宽按 CP 卡片宽度调优（~1056px，原型 p1 约 1390px），且表头横向 padding 刻意使用 `--ms-space-1`（4px），以保持 8 列单行表头与 50px 行高；`evidence_tier`/`severity` tone 保持既有 live `--ms-*` token 映射（与 base 一致）。
- **Provider 边界测试**：移除入站 MCP 对 import 拼写的脆弱源码断言，改为校验 manifest 与解析后的 import 仅依赖服务端传输。
- **角色预设契约测试**：`drt-startup-contract.test.ts` 新增断言：非实现者角色不会获得 `mstar-coding-behavior`，且所有声明该技能的角色在 `Skill presets: none` 下都不会加载它。
- **健康度刷新**：将 `verify-mstar` 与 `docs/decisions/goals.md` 的 `sync_commit` 刷新至已核实的基线提交。
