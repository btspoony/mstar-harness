---
category: Fixed
packages: dsh, root
---

- **DSH 0.4 minor compatibility:** `engines.dsh` now accepts the whole 0.4 line, `>=0.4.0-rc.1 <0.5.0`; the skill-local subplugin is mounted through `ctx.plugin` again, because cordis 4.3.0 (DSH 0.4.0-rc.1) has no `ctx.use`.

<!-- CN -->
- **兼容整个 DSH 0.4 minor 线：** `engines.dsh` 支持范围调整为 `>=0.4.0-rc.1 <0.5.0`；技能本地子插件恢复用 `ctx.plugin` 挂载，因为 DSH 0.4.0-rc.1 的 cordis 4.3.0 没有 `ctx.use`。
