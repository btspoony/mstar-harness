---
category: Breaking
packages: root, cli, opencode-v2, omp
---

- **OpenCode V2 default entry:** the plugin now ships a single primary overlay `orchestrator.md` (`id: orchestrator`, `name: Orchestrator`, `mode: primary`, loading the `orche` skill) and calls `editor.default("orchestrator")` unless `opencode.json` sets an explicit `default_agent`; the former `project-manager.md` and `drt.md` overlays are removed. `pm`, `pm-iteration`, `mgr`, and `drt` enter through native `Build` + `/skill:<name>`.
- **CLI model override clean cut:** `--pm-model` is replaced by `--orche-model`, which writes `agents.orchestrator.model`; `ALL_ROLES` now includes `orchestrator` and `code-reviewer`, and `mstar doctor --target opencode` warns on the retired `agents.project-manager.model` key and directs you to rename it to `agents.orchestrator.model`. Upgrade by renaming the config key and updating scripts or docs that still pass `--pm-model`.
- **Host entry alignment:** Kimi `sessionStart.skill` now auto-loads `orche`; the Codex, ZCode, and omp manifests remove the stale `QA verification` wording and point `defaultPrompt` at the orchestrator entry; the Cursor plan-mode rule, session-context hooks, and host docs for OpenCode, Kimi, StepCode, ZCode, Qoder, Devin, and omp align on `orche` / `mgr` / `pm` / `drt` entries.
- **OpenCode V2 smoke coverage:** the smoke script and its tests now require `harness-agents/orchestrator.md` and the canonical `architect` nested reference instead of `project-manager` assets.

<!-- CN -->
- **OpenCode V2 默认入口**：插件现在只提供唯一的 primary overlay `orchestrator.md`（`id: orchestrator`、`name: Orchestrator`、`mode: primary`，加载 `orche` skill），并在 `opencode.json` 未显式设置 `default_agent` 时调用 `editor.default("orchestrator")`；旧的 `project-manager.md` 与 `drt.md` overlay 已移除。`pm`、`pm-iteration`、`mgr`、`drt` 通过原生 `Build` + `/skill:<name>` 进入。
- **CLI 模型覆盖清理**：`--pm-model` 替换为 `--orche-model`，写入 `agents.orchestrator.model`；`ALL_ROLES` 补齐 `orchestrator` 与 `code-reviewer`，`mstar doctor --target opencode` 会对已退役的 `agents.project-manager.model` 发出警告并提示改名为 `agents.orchestrator.model`。升级时请改配置键名，并更新仍传递 `--pm-model` 的脚本或文档。
- **宿主入口对齐**：Kimi `sessionStart.skill` 改为自动加载 `orche`；Codex、ZCode、omp manifest 移除残留的 `QA verification` 文案并把 `defaultPrompt` 指向 orchestrator 入口；Cursor plan-mode rule、session-context hooks 以及 OpenCode、Kimi、StepCode、ZCode、Qoder、Devin、omp 的宿主文档统一到 `orche` / `mgr` / `pm` / `drt` 入口。
- **OpenCode V2 smoke 覆盖**：smoke 脚本及其测试改为要求 `harness-agents/orchestrator.md` 与 canonical `architect` nested reference，不再依赖 `project-manager` 资产。
