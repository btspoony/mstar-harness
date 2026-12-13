---
category: Added
packages: root
---

- Added the **5.x → 6.x command map** to `INSTALL.md` (`#upgrading-from-5x`): each retired id beside its current form — `harness init`, `harness paths`, `plan status|done|run`, `session run`, the `workflow` registration move to `plan run` / `iteration run`, `iteration run|next|push-check`, `review *` with `pr review post`, `audit report` / `audit scan <kind>`, `worktree verify` — plus the in-flight rule (rows recorded under 5.x keep their state and continue through the renamed verbs) and the `store backup` taken before the update. Both root READMEs point at that section.
- Removed retired command ids from the user-facing docs: `harness scaffold` now reads `harness init` in `INSTALL.md`, and both `packages/dsh` READMEs name `mstar harness paths` (not `path resolve`), the native `mstar_plan_bind` tool (not `plan bind`), `mstar audit report` and the `report` / `scan` family actions (not `audit scaffold`), and the `harness.init` / `harness.paths` command ids. The dsh pairing hashes are re-recorded.

<!-- CN -->
- `INSTALL.md` 新增 **5.x → 6.x 命令对照**（`#upgrading-from-5x`）：每个退役 id 旁列出当前形态——`harness init`、`harness paths`、`plan status|done|run`、`session run`、workflow 注册改由 `plan run` / `iteration run` 承担、`iteration run|next|push-check`、`review *` 配 `pr review post`、`audit report` / `audit scan <kind>`、`worktree verify`；并说明在途规则（5.x 记录的行保留状态，经改名后的动词继续推进）与升级前先做 `store backup`。两份根 README 都指向该节。
- 面向用户的文档移除退役命令 id：`INSTALL.md` 的 `harness scaffold` 改为 `harness init`；`packages/dsh` 中英 README 改指 `mstar harness paths`（而非 `path resolve`）、原生 `mstar_plan_bind` 工具（而非 `plan bind`）、`mstar audit report` 与 `report` / `scan` 家族动作（而非 `audit scaffold`）以及 `harness.init` / `harness.paths` 命令 id。dsh 配对哈希已重新记录。
