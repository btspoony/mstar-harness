---
category: Fixed
packages: root
---

- Restored the **frontend visual delivery chain**: `mstar-design-md` and `mstar-design-system` return to default `core` (15 skills), `mstar-prepare` re-wires prototype → fixture → `DESIGN.md` sync and rendered capture collection for Direct Contract, and `mstar-verification` / `verifier.md` hard-refuse missing visual captures.
- Added `mstar verify --surface <visual|behavioral|none>`, `verify.visual-captures-missing`, `--fixture-file` tracking (`verify.fixture-not-tracked` / `verify.fixture-untracked`), the Owner waiver receipt gate (`verify.prototype-waiver-unattested`), deterministic `## Visual Captures` packet sections, and a self-contained offline `visual-compare/index.html`.
- Added native `Prototype vs CP` side-by-side and curtain comparison in `mstar view` with EN/ZH labels, plus restored `pm` route table and References index.

<!-- CN -->
- 恢复**前端视觉交付链**：`mstar-design-md` 与 `mstar-design-system` 回到默认 `core`（15 skills）；`mstar-prepare` 重新接线 Direct Contract 下的 prototype → fixture → `DESIGN.md` 单向同步与真实渲染截图采集；`mstar-verification` / `verifier.md` 对缺失视觉截图执行硬拒。
- 新增 `mstar verify --surface <visual|behavioral|none>`、`verify.visual-captures-missing`、`--fixture-file` 跟踪（`verify.fixture-not-tracked` / `verify.fixture-untracked`）、Owner 豁免凭据门禁（`verify.prototype-waiver-unattested`）、确定性 `## Visual Captures` 盲包段以及零外部依赖的离线 `visual-compare/index.html`。
- `mstar view` 原生支持 `Prototype vs CP` 并排与滑帘对比及 EN/ZH 本地化；修复 `pm` 空路由表并恢复 References 索引。
