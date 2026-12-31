---
category: Added
packages: root, engine, commands, cli, dsh
---

- `mstar view serve --bind` now defaults to `auto`, selecting the first non-internal Tailscale `100.64.0.0/10` IPv4 interface and falling back to `127.0.0.1`; explicit `--bind tailscale` stays fail-closed and explicit `127.0.0.1` stays loopback.
- `mstar harness init` refreshes an existing root `AGENTS.md` `mstar:repo-skills` index block, `--refresh-skills` also refreshes an existing `project-decision/SKILL.md` without requiring `--decisions`, and rerunning it pins an unpinned `design-system/SKILL.md` `sync_commit` once the repository has a commit.
- `mstar skill-draft promote --to knowledge` writes the current `HEAD` as `sync_commit` (plus `affected_paths`) when `--covered-paths` or `--affected-paths` is supplied.
- `mstar setup --check` now checks tracked corpora, `.agents/skills/`, the root `AGENTS.md` repo-skills index, a `verify-<app>` cockpit, and `collaboration.db`, reporting an executable recovery command for each; a missing `.mstar/` recommends `mstar harness init`.
- Fixed `DESIGN.md` `consumerRoots` to point at `packages/dsh/src/client/panel` and replaced undeclared `--ms-*` variables in `panel.module.css` with tokens declared in `design-system/tokens.css`.

<!-- CN -->
- `mstar view serve --bind` 默认值改为 `auto`：优先选择第一个非内部 Tailscale（`100.64.0.0/10`）IPv4 接口，否则回落 `127.0.0.1`；显式 `--bind tailscale` 仍 fail-closed，显式 `127.0.0.1` 仍仅回环。
- `mstar harness init` 刷新已存在的根 `AGENTS.md` `mstar:repo-skills` 索引块；`--refresh-skills` 在无 `--decisions` 时也会刷新已存在的 `project-decision/SKILL.md`；仓库已有提交后重跑会把 `design-system/SKILL.md` 的 `sync_commit: "unpinned"` 钉到当前 `HEAD`。
- `mstar skill-draft promote --to knowledge` 在提供 `--covered-paths` 或 `--affected-paths` 时写入当前 `HEAD` 的 `sync_commit`（及 `affected_paths`）。
- `mstar setup --check` 新增检查 tracked 语料、`.agents/skills/`、根 `AGENTS.md` repo-skills 索引、`verify-<app>` 验证驾驶舱与 `collaboration.db`，每项给出可执行恢复命令；缺少 `.mstar/` 时建议运行 `mstar harness init`。
- 修正 `DESIGN.md` `consumerRoots` 指向 `packages/dsh/src/client/panel`，并将 `panel.module.css` 中未声明的 `--ms-*` 变量替换为 `design-system/tokens.css` 已声明的 token。
