---
category: Added
packages: root, engine, cli
---

- Added **Slot 6 (`Native Team / Swarm Coordination`)** to the Runtime Capability Protocol (`skills/mstar-host/SKILL.md`, `skills/mstar-host/references/capability-protocol.md`, and the Qoder package projection in `scripts/package-qoder-plugin.ts`), standardizing `activation`, `visibility`, `recursion_control`, and `workspace_ownership` across `dsh`, `kimi`, and `agy`.
- Extended `detectHost` (`packages/engine/src/kernel/host.ts`) to recognize `agy` swarm and workflow signals (`swarm`, `post_message`, `read_board`, `swarm_wait`, `run_workflow`) while preserving row ordering.
- Documented `agy`'s three-primitive split (`invoke_subagent`, `/swarm`, `run_workflow`), `user-swarm-only` opt-in, blind `verifier` isolation, quota/pane non-SSOT traps, and `share`/`branch` worktree rules in `skills/mstar-host/references/hosts/agy.md`; aligned `dsh.md`, `kimi.md`, `skills/orche/references/channel.md` (separating cross-session `mux` carriers from in-session Slot 6 boards without shims), and `skills/mstar-branch-worktree/` (sibling worktrees as recommended default, primary checkout as sole control-root SSOT, deletion only after landing).

<!-- CN -->
- 在运行时能力协议中新增 **Slot 6（`Native Team / Swarm Coordination`）**（覆盖 `skills/mstar-host/SKILL.md`、`skills/mstar-host/references/capability-protocol.md` 及 `scripts/package-qoder-plugin.ts` 的 Qoder 打包投影），在 `dsh`、`kimi`、`agy` 间统一 `activation`、`visibility`、`recursion_control` 与 `workspace_ownership` 不变量。
- 扩展 `detectHost`（`packages/engine/src/kernel/host.ts`），在保持行序的前提下识别 `agy` 的 swarm 与 workflow 信号（`swarm`、`post_message`、`read_board`、`swarm_wait`、`run_workflow`）。
- 在 `skills/mstar-host/references/hosts/agy.md` 中补齐三原语分工（`invoke_subagent`、`/swarm`、`run_workflow`）、`user-swarm-only` 显式开启、盲测 `verifier` 隔离、配额与非 SSOT 面板陷阱以及 `share`/`branch` worktree 规则；同步对齐 `dsh.md`、`kimi.md`、`skills/orche/references/channel.md`（区分跨会话 `mux` 载体与会话内 Slot 6 面板且不加 shim）及 `skills/mstar-branch-worktree/`（兄弟 worktree 为推荐默认、主检出为唯一控制根 SSOT、仅在 landing 后删除）。
