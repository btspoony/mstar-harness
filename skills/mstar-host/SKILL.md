---
name: mstar-host
description: "Host adapter for Qoder, Devin, Antigravity CLI (agy), OpenCode, Cursor, Codex, Kimi, ZCode, omp, dsh: entry, dispatch, plan mode, parallel dispatch, skill/command loading. Detect from session tools, then read `references/<host>.md`."
---

# Morning Star Host Adapter

Host-specific **capabilities and entry behavior** for Morning Star. Process gates and invariants stay in `mstar-harness-core` and topic `mstar-*` skills.

## Load order

Read `mstar-harness-core` first; this skill only adapts host entry, detection and plan UX.

## First action

Read **`mstar-harness-core`** before this skill (even when the host injects project `AGENTS.md`).

## Default path

This skill adapts **host detection, tools and invocation only** — it owns no load order. The Boot chain for every entry (skill-form or command-form) is owned by `mstar-harness-core/references/entry-contract.md`; each host reference states only its own entry spelling.

1. Read **`mstar-host`** (this skill) and detect host below
2. Read **`references/<host>.md`** for the active host
3. Follow the Boot chain in `mstar-harness-core/references/entry-contract.md`, then execute with evidence-first completion checks

Cursor routing-eval (`.cursor/skills/mstar-routing-eval/`) is regression tooling only — not part of runtime load order.

## Command text fallback

A host may deliver command Markdown as request text without command discovery. Load the named owning skill, then follow the command's exact reference pointer; if skill loading is unavailable, read that named file from the installed plugin/repo (for example `skills/<owner>/references/command-entries/<command>.md` or `skills/<owner>/SKILL.md`). If neither is readable, stop and name the missing procedure; never infer it from the command title.

## Detect active host

Detect from **explicit session host identity, tool shapes and available commands** — not from plugin markers on disk. The `*-plugin/plugin.json` files **cannot** identify the host: they all coexist in this harness source repo and in any multi-host install.

| Signal | Host | Next read |
|--------|------|-----------|
| The session explicitly identifies its host as **Qoder** (engine signal `qoder`) | `qoder` | `references/qoder.md`; Plan mode also `references/_shared/plan-mode-bridge-core.md` |
| **`run_subagent`** / **`read_subagent`**, **`message_user`**, or **`devin_*`** tools | `devin` | `references/devin.md` |
| **`invoke_subagent`** / **`define_subagent`** / **`manage_subagents`** / **`ask_question`** / **`update_steps`** | `agy` | `references/agy.md`; Plan mode also `references/_shared/plan-mode-bridge-core.md` |
| **`subagent_type`** param on the Task tool (plus **CreatePlan**/**SwitchMode** when Plan mode is active) | `cursor` | `references/cursor.md`; Plan mode also `references/cursor-plan-mode-bridge.md` |
| **`question`** tool, or **`task`** tool with **`subagent`** (singular) — no `tasks[]` batch | `opencode` | `references/opencode.md` |
| **`task`** tool with **`agent`** / **`tasks[]`** batch, **`ask`**, **`hub`** (omp also exposes `/goal`; goal rule is host-agnostic per `references/host-session-contract.md` § Goal directive) | `omp` | `references/omp.md`; Plan mode also `references/omp-plan-mode-bridge.md` |
| **`subagent`** tool (dsh's model-facing delegation tool — `@deepseek-ai/dsh-tool-subagent` default `toolName`), **`team_task_create`** (dsh Agent Teams board tool — `@deepseek-ai/dsh-tool-agent-team`) | `dsh` | `references/dsh.md` |
| **`Agent`** / **`AskUserQuestion`** / **`EnterPlanMode`** + **`AgentSwarm`** (Kimi-only) | `kimi` | `references/kimi.md`; Plan mode also `references/kimi-plan-mode-bridge.md` |
| **`Agent`** / **`AskUserQuestion`** / **`EnterPlanMode`** / **`TodoWrite`**, **no `AgentSwarm`** | `zcode` | `references/zcode.md`; Plan mode also `references/zcode-plan-mode-bridge.md` |
| `/plan`, `/goal` slash commands; **Goal tools**; **`functions.*`** / **`codex_app.*`** tool namespaces; **`tool_search`**; Browser plugin tools | `codex` | `references/codex.md`; Plan mode also `references/_shared/plan-mode-bridge-core.md` |
| Still ambiguous | - | Read sections in **`qoder.md`**, **`devin.md`**, **`agy.md`**, **`cursor.md`**, **`opencode.md`**, **`codex.md`**, **`kimi.md`**, **`zcode.md`**, **`omp.md`**, and **`dsh.md`** that match tools you have; **`mstar-harness-core` wins** on conflict |

Order matters: check explicit `qoder` identity → `devin` → `agy` → `cursor` → `opencode` → `omp` → `dsh` → `kimi` → `zcode` → `codex`. Devin and Antigravity's specific signals precede generic namespace signals. The four Task-shaped tokens remain distinct: `subagent_type` (Cursor), `task_subagent` (OpenCode), `agent`/`tasks[]` (omp), and `subagent` (dsh).

> **Engine check:** run `mstar host detect --signals <comma-list>` (engine `detectHost`) to resolve the detection table above from session tool shapes (prints the host id, or `ambiguous` to fall back on the table + judgment). On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Parallel dispatch

Dispatch and dsh fan-out rules → **`references/host-session-contract.md` § Parallel dispatch**.

## `/goal` directive (host-agnostic)

Goal applicability, full-flow objective and dsh exception → **`references/host-session-contract.md` § Goal directive**.

## Phase-transition todo refresh (host-agnostic)

Todo projection and refresh duty → **`references/host-session-contract.md` § Todo refresh**.

## Host hooks (anchor contract)

Anchor vocabulary, marker form, carrier locations and shared-text boundary → **`references/host-session-contract.md` § Host hooks**.

## Resolve loaded skill root

Per-host URI and filesystem fallback table → **`references/host-session-contract.md` § Skill root**.

## Conflict order（Decision Rules）

1. User explicit instructions (this turn)
2. Project `AGENTS.md` / `CLAUDE.md`
3. `mstar-harness-core` and related `mstar-*` skills
4. This `mstar-host` skill and `references/*`

## Workflow

按 `## Default path` 执行：读本 skill 并按 `## Detect active host` 检测宿主（explicit `qoder` → `devin` → `agy` → `cursor` → `opencode` → `omp` → `dsh` → `kimi` → `zcode` → `codex`）→ 读 `references/<host>.md`（计划模式另读对应 plan-mode bridge）→ 按 `mstar-harness-core/references/entry-contract.md` 的 Boot 链加载 → 执行并以证据收尾。

## Evidence

正确结果 = 检测输出：`mstar host detect --signals <comma-list>` 打印 `host: <id>`（或 `ambiguous` → 按检测表 + 判断降级）；已加载的是**对应当前宿主工具形状**的 `references/<host>.md`。计划模式按宿主 plan-mode bridge 完成双写 / 对齐。

For iteration Phase 1, use the shared bridge's prototype-first exception to early formal dual-write: preserve one session carrier, separate current-design approval from implementation permission, and use documented host permission recovery for restricted package writes/invoke. Procedure authority → `mstar-iteration/references/phase-1-prepare.md` §1.2.5 / §1.6; host limits/recovery → `references/_shared/plan-mode-bridge-core.md` + active host bridge.

## References

- 各宿主适配细则 → `references/<host>.md`：确认当前宿主、按宿主解析工具形状或入口时打开（qoder / devin / agy / cursor / opencode / omp / dsh / kimi / zcode / codex；计划模式另见 plan-mode bridge references）
- 需要并行派发、goal/todo、host hooks 或 skill root 时打开 → `references/host-session-contract.md`
- invoke-capable 宿主并行派发 → `references/parallel-dispatch.md`：在可 invoke 宿主派发并行 subagent 时打开
- 角色加载与参数 → **`mstar-roles`**
