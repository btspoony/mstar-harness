---
category: Fixed
packages: root, omp, opencode-v2, dsh
---

- Updated **reviewer agent shells** (`agents/code-reviewer.md`, `agents/qc-specialist*.md`) to replace deleted v5 `qc validate-report` and `dispatch validate` bash allow entries with live v6 `review validate-qc-report`, `roles dispatch`, and `audit validate` (both `mstar` and `mstar-harness` prefixes).
- Hardened **`hooks/git-guard.mjs`** to evaluate each `commit`/`push` invocation's own `-C` directory hint independently against default-branch protection and to block `git checkout .` / `git checkout HEAD .` (and `<treeish> .` / `./`) working-tree discards while preserving legitimate branch switches and the existing 3-key stdout denial contract.
- Updated **`hooks/src/session-context.ts`** to report storeless `.mstar/` directories cleanly as standalone workspaces (no `store.not-initialized` stderr noise) and acknowledge Layer 3 standalone skills; extracted shared zero-engine-dependency pure Node-stdlib helpers into **`hooks/src/_shared.ts`** and rebuilt committed `hooks/*.mjs` bundles.
- Removed nonexistent retired v1 `packages/opencode` and `tools/**/*.ts` entries from root **`tsconfig.json`**.
- Updated **`@mstar-harness/omp`** (`goal-verification.ts`) to recognize confirmed Layer 3 `mstar-prepare` Anchor Bundles under `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md` and replaced stale SDK version wording in `coordinator-identity.ts`.
- Aligned **`@mstar-harness/opencode-v2`** (`AGENTS.md`) and **`@mstar-harness/dsh`** (`system-prompt.ts`) with on-demand Layer 3 standalone skills; cleaned up obsolete duplicate-packaging comments in `coordinator-seat.ts`.
- Enabled authorized **`mgr` child sessions** in **`@mstar-harness/dsh`** (`dispatch-core.ts`, `_shared.ts`) to dispatch leaf seats while keeping `drt`, grandchild, non-subagent, and unresolvable sessions fail-closed (`dispatch.anti-recursion.empty-binding`) and blocking `mgr -> mgr` recursion (`dispatch.anti-recursion.self-type`).
- Added visible seat launch and mount failure diagnostics in **`@mstar-harness/dsh`** (`role-persona.ts`, `agent-flow.ts`) so preset validation errors, degraded role-gate catches, and activation throws/rejections are warned and recorded instead of silently swallowed.

<!-- CN -->
- 更新 **审查角色 shell**（`agents/code-reviewer.md`、`agents/qc-specialist*.md`）：将已删除的 v5 `qc validate-report` 与 `dispatch validate` 允许项替换为可用的 v6 `review validate-qc-report`、`roles dispatch` 与 `audit validate`（同时保留 `mstar` 与 `mstar-harness` 前缀）。
- 加固 **`hooks/git-guard.mjs`**：对每条 `commit`/`push` 调用自身的 `-C` 目录独立执行默认分支保护，并拦截 `git checkout .` / `git checkout HEAD .`（及 `<treeish> .` / `./`）丢弃工作区变更，保留正常分支切换与既有三键 stdout 拒绝协议。
- 更新 **`hooks/src/session-context.ts`**：对无 `store.db` 的 `.mstar/` 目录干净地报告为独立/无 store 工作区（不再向 stderr 输出 `store.not-initialized`），并补充 Layer 3 独立 skill 加载说明；提取零引擎依赖的纯 Node 标准库辅助模块 **`hooks/src/_shared.ts`** 并重新构建 `hooks/*.mjs`。
- 清理根 **`tsconfig.json`** 中已退役且不存在的 v1 `packages/opencode` 与 `tools/**/*.ts` 条目。
- 更新 **`@mstar-harness/omp`**（`goal-verification.ts`）以识别 `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md` 下已确认的 Layer 3 `mstar-prepare` Anchor Bundle，并移除 `coordinator-identity.ts` 中过期的 SDK 版本号描述。
- 将 **`@mstar-harness/opencode-v2`**（`AGENTS.md`）和 **`@mstar-harness/dsh`**（`system-prompt.ts`）的入口说明与 Layer 3 独立 skill 按需加载对齐；清理 `coordinator-seat.ts` 中过时的重复打包注释。
- 在 **`@mstar-harness/dsh`**（`dispatch-core.ts`、`_shared.ts`）中允许经授权的 **`mgr` 子会话**派发叶席位，同时对 `drt`、孙会话、非 subagent 及不可解析会话保持 fail-closed（`dispatch.anti-recursion.empty-binding`），并拒绝 `mgr -> mgr` 递归（`dispatch.anti-recursion.self-type`）。
- 在 **`@mstar-harness/dsh`**（`role-persona.ts`、`agent-flow.ts`）中补齐席位启动/挂载失败的可见诊断与未解决续接记录，避免预设校验、角色门禁降级或激活异常被静默吞掉。
