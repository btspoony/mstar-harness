---
category: Changed
packages: root
---

- **Canonical release preparation:** `AGENTS.md` now names the Release prep workflow (`.github/workflows/release-prep.yml`) as the canonical release-preparation path and keeps local `bun run release:prepare` as an offline/debugging fallback only.
- **Release prep token handling and recovery:** the Release prep workflow accepts an optional `RELEASE_PREP_TOKEN` secret with `GITHUB_TOKEN` fallback on checkout and PR steps, and documents how to recover when a bot-authored PR stalls in `action_required`.
- **Repository-scoped `orche` issue writes:** `orche` may perform explicitly authorized repository-scoped `issue` and `milestone` writes, while Layer 2 plan-scoped writes, execution-store rows, branches, `Done`, and merge execution remain `project-manager`-only; the collaboration skill matrix and an ADR record the boundary.
- **Squash-merge local branch cleanup:** local branch cleanup accepts verified exact-tip PR incarnation evidence (`{branch, tip, base}` with `prMerged: true`) and refuses moved, unmatched, missing, or unmerged proof; removal of a squash-proven non-ancestor uses expected-OID `git update-ref -d` instead of `git branch -D`.
- **Orphaned UI session view-model removed:** deleted the unused `packages/ui/src/view-model/session.ts` module and its root re-export without changing the public UI API.
- **Bundled git-guard hook:** `hooks/git-guard.mjs` is now built from `hooks/src/git-guard.ts` through the hook build and shares `emitHookStatus` with the other hook sources, dropping duplicate packaging special-cases.
- **Documentation and diagnostics polish:** aligned the MCP example action, tmux `kill-window` and Devin VM isolation notes (paired EN/ZH), the PM acceptance readback lead-in, and the iteration plan-row diagnostic wording with shipped behavior.
- **Minimal dispatch keys and slimmer `drt`:** dispatch guidance now leads with the minimal intent keys, and `skills/drt/SKILL.md` is tightened under its budget with the request-kind and trigger lookup tables moved to `skills/drt/references/closure-and-request-kinds.md`.

<!-- CN -->
- **发布准备路径收口：** `AGENTS.md` 明确以 Release prep 工作流（`.github/workflows/release-prep.yml`）作为发布准备的标准路径，本地 `bun run release:prepare` 仅保留为离线/调试回退。
- **发布准备令牌与恢复：** Release prep 工作流在 checkout 与 PR 步骤接受可选的 `RELEASE_PREP_TOKEN` 密钥，未设置时回退到 `GITHUB_TOKEN`，并记录 bot 提交 PR 卡在 `action_required` 时的恢复方式。
- **`orche` 仓库级 issue 写入：** `orche` 可执行经明确授权的仓库级 `issue` 与 `milestone` 写入，而 Layer 2 计划级写入、执行存储行、分支、`Done` 与合并执行仍仅限 `project-manager`；协作技能矩阵与 ADR 记录该边界。
- **squash 合并本地分支清理：** 本地分支清理接受经核验的精确 tip PR 化身证据（`{branch, tip, base}` 且 `prMerged: true`），拒绝已移动、不匹配、缺失或未合并的证明；squash 证明的非祖先分支改用带期望 OID 的 `git update-ref -d` 删除，而非 `git branch -D`。
- **移除孤儿 UI 会话视图模型：** 删除未使用的 `packages/ui/src/view-model/session.ts` 模块及其根导出，不改变公开 UI API。
- **打包 git-guard hook：** `hooks/git-guard.mjs` 改为由 `hooks/src/git-guard.ts` 经 hook 构建生成，并复用其他 hook 源的 `emitHookStatus`，移除包装脚本中的重复特判。
- **文档与诊断措辞打磨：** 将 MCP 示例 action、tmux `kill-window` 与 Devin VM 隔离说明（英/中成对）、PM 验收 readback 引导语以及迭代计划行诊断措辞与已发布行为对齐。
- **最小派发键与 `drt` 精简：** 派发指引改为以最小意图键开头，`skills/drt/SKILL.md` 压缩至预算以内，并将请求类型与触发查表移至 `skills/drt/references/closure-and-request-kinds.md`。
