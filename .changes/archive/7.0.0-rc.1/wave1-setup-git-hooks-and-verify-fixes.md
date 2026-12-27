---
category: Added
packages: root, cli, engine
---

- Added host-agnostic Git hooks (`pre-commit` / `pre-push`) installed to `.mstar/hooks/` via repo-local `core.hooksPath`: blocks commits on the default branch, staged changes to locked paths (`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`), and pushes to the default branch with actionable recovery output; chains an existing hooks path instead of overwriting it, supports `mstar setup --check` / `mstar setup --uninstall-hooks`, and honors `MSTAR_GIT_HOOKS=off`, `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`, and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` escapes.
- Added `mstar setup`: detects the Git root, installed hosts (`omp`/`agy`/`codex`/`dsh`), and `.mstar/`/`.mstarc`/`.gitignore` readiness, then prints a structured report; supports `--level core|full` (default `core`), `--hooks` / `--no-hooks`, `--ci`, `--dry-run`, and `--uninstall-hooks` without writing global host config.
- `mstar plan complete` now returns an explicit hint pointing callers to `mstar plan done` with a help route and recovery command.
- Fixed standalone ad-hoc `mstar verify`: `prototype_file` / `--prototype-revision` updates now keep `prototype_revision` synchronized across `manifest.json` and `digest.md` (plan-backed conflict guard retained), the digest `goal_contract` line is bounded with a plan/manifest pointer, and top-level ad-hoc steering memo recovery commands omit `--plan ad-hoc`.
- Added prototype pre-check guardrails to `skills/orche/references/anchor-prepare.md`, `skills/mgr/SKILL.md`, and `skills/mstar-roles/references/prototyper.md`: one fix round cap (`p1` plus at most one optional `p2`), a blocking vs cosmetic-advisory severity gate, and a lightweight single-file prototype scope/size guideline.

<!-- CN -->
- 新增宿主无关 Git Hooks（`pre-commit` / `pre-push`）：通过仓库级 `core.hooksPath` 安装到 `.mstar/hooks/`，拦截默认分支提交、暂存修改 locked paths（`.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS`）以及推送到默认分支，并输出原因与恢复方式；保留并串联既有 hooks 路径而非覆盖，支持 `mstar setup --check` / `mstar setup --uninstall-hooks`，并支持 `MSTAR_GIT_HOOKS=off`、`MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`、`MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1` 逃生开关。
- 新增 `mstar setup`：探测 Git 根目录、已安装宿主（`omp`/`agy`/`codex`/`dsh`）与 `.mstar/`/`.mstarc`/`.gitignore` 就绪状态并输出结构化报告；支持 `--level core|full`（默认 `core`）、`--hooks` / `--no-hooks`、`--ci`、`--dry-run`、`--uninstall-hooks`，且不写入全局宿主配置。
- 误调 `mstar plan complete` 时返回明确提示，指向 `mstar plan done` 并附带帮助入口与恢复命令。
- 修复 standalone ad-hoc `mstar verify`：更新 `prototype_file` / `--prototype-revision` 时同步 `manifest.json` 与 `digest.md` 的 `prototype_revision`（保留 plan-backed 冲突保护）；`digest.md` 的 `goal_contract` 行改为有界摘要并附 plan/manifest 指针；顶层 ad-hoc steering memo 恢复命令不再包含 `--plan ad-hoc`。
- 在 `skills/orche/references/anchor-prepare.md`、`skills/mgr/SKILL.md`、`skills/mstar-roles/references/prototyper.md` 新增原型预检护栏：最多 1 轮修复上限（`p1` 加最多一轮可选 `p2`）、blocking 与 cosmetic-advisory 分级门禁，以及轻量单文件原型范围与体量准则。
