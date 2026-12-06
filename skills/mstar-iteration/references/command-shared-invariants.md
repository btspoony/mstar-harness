# Iteration 命令共享 invariants + preflight

本文件是 `commands/iteration-*.md`（`iteration-start` / `iteration-drive` / `iteration-loop`）**重叠内容**的单一共享副本（SSOT）。**只收录出现在 ≥2 个命令中的行**；命令专属内容迁入 **`references/command-entries/`**，命令正文只保留 Entry 与一行指针：

- `iteration-start` interactive direction lock、Plan-mode Phase 1、`pause` 与 report — `command-entries/iteration-start.md`
- `iteration-loop` no-grill-me、autonomous 进度里程碑、scale 与 report — `command-entries/iteration-loop.md`
- `iteration-drive` no-args、resume recovery、merge authorization 与 report — `command-entries/iteration-drive.md`

命令正文经一行指针引用本文件，不重复定义以下 invariants / preflight / progress milestones / STOP。

## PM invariants（重叠行）

Execute 到 close 全程有效（drive + loop 共有的行）：

| 禁止（PM 线程） | 必须 |
|-----------------|------|
| Product-code edits, test authoring or QC execution (Phase 2) | Dispatch implementer/QC specialists; only bounded PM acceptance checks are direct → `mstar-roles/references/project-manager/acceptance.md` |
| **多 task plan 用 inline 大包派发**（整份 plan / T1–Tn 贴进一个 dev Assignment） | **SDD**：`mstar-sdd` per-task 循环 — `mstar sdd task-brief` → implementer → `mstar sdd review-package` → task reviewer → `progress.md` |
| 只写 Assignment 就进入下一 gate | 同轮发出对应 invoke（paste-only 判据 → **`mstar-host`** § `1. Delegation & Role Binding`） |
| 最后一个 plan `Done` 后跳过 iteration-close，或在该点宣称交付完成；单层「Merge-ready checklist」exit、单层 merge 或整链未证明即宣称交付完成 | 最后 1 个 plan `Done` 后先对账未发布的执行范围（必要时按 §2.0 恢复发布）再进 iteration-close（§3.0→§3.5）；已发布的层可在 close 前后落地，close-delta 层须在 close 之后；每层 PR 按 `mstar-roles/references/project-manager/pr-delivery.md` 逐层走到 merge，整链证明后 Workflow Close Out |
| PR 修复时 PM 自己改产品代码 | 需改产品代码时 **dispatch** `fullstack-dev` / `ops-engineer` |

派发细则 → **`mstar-dispatch-gates`** + **`mstar-host`**。Phase 3 细则 → **`mstar-iteration/references/phase-3-iteration-close.md`** + **`mstar-doc-corpus`**。

## Assignment preflight（bash 块 — byte-identical 共享副本）

Before each implementer/QC dispatch, validate the latest SDD task brief or saved Assignment when the CLI is available. PM Acceptance is not dispatched. Enforcement follows the iteration compass:

- **默认（compass 无 `enforcement: hard`）— 可选 warn-only**：exit 1 仅提示，不阻断派发（Slice 3 行为不变）：

```bash
command -v mstar-harness >/dev/null 2>&1 && mstar-harness dispatch validate "<latest-assignment-file>"
```

- **`enforcement: hard`（迭代 compass frontmatter 声明）— fail-fast**：校验失败即 `exit 1` 阻断派发（bin 缺失仍静默跳过）：

```bash
if command -v mstar-harness >/dev/null 2>&1; then mstar-harness dispatch validate "<latest-assignment-file>" || exit 1; fi
```

> 路径必须加引号且替换为具体文件（如最新 `{SDD_DIR}/task-N-brief.md`，勿留尖括号）——agent 代入的路径不得进入 shell 无引号展开。

## Progress tracking（重叠行；drive + loop 共有）

The primary coordinator tracks the entire selected iteration in Morning Star's own `{HARNESS_DIR}/store.db`, `{HARNESS_DIR}/planboard.md`, `{PLAN_DIR}`, `{SDD_DIR}/progress.md`, and compass `PR stack` without invoking host Todo tools; a row completing does not discharge its parent delivery obligations.

| Milestone id | 何时记录 | 何时可关闭 |
|--------------|----------|------------|
| plan-wave milestones | 进入 Phase 2 | 各 plan `Done` |
| `phase-3-iteration-close` | 仅剩 1 个非 `Done` plan | Phase 3 §3.5 exit 全 `[x]` |
| `delivery-chain` | 首个 layer PR 发布时（execute 期间） | 每层 PR 均已 merge 且整链证明记录在 compass `PR stack` 表（第 7 项是每层 merge 前置、该层第 8 项 merged 后才可勾） |
| `workflow-close` | 整链证明记录后 | Workflow Close Out 完成：Terminal write → Unregister → Projection reconciliation → Cleanup handoff（`mstar status workflow-close --workflow <id>` exit 0 + 投影一致） |

Phase/gate 转换按 ACTIVE 执行行、authored plan 证据与 compass `PR stack` 刷新自有进度板（参见 **`mstar-host`** § `3. Plan & /goal Projections (No Host Todo Tools)`）：不调用宿主 Todo 工具，也不由投影授权转换。

## Continuous execution STOP list（重叠行；start / drive / loop 共有）

Execute **`mstar-iteration` §2.6**（Continuous execution SSOT：自 execute 入口至 whole-chain proof 与 Workflow Close Out 前 PM **连续编排**，进度汇报后下一条必须是 dispatch 或下一 gate 动作，不向用户例行 yes/no check-in；每层 merge 授权与 `owner-gated` 的停等 → `mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」）。

**合法 STOP（仅此升级用户）**：

- 迭代 branch metadata 缺失（`iteration_base_branch` / `target_branch`）
- **某层「Merge authorization」未满足**：该层按 compass `pr_merge_policy` 的三个分支各自等待（谓词、恢复路径与 `pr_merge_policy` 缺失处理 → `mstar-roles/references/project-manager/pr-delivery.md`「Merge authorization」）。这是设计的等待点，不是流程问题
- **tracker 报告它无法解决的 blocker**：收回该 PR 的观测与 triage，由 coordinator 按 `mstar-iteration/references/pr-stack.md`「Tracking」处置并记录
- **`Blocked`**：真冲突、secrets、不可逆范围缺口、某层多轮仍无法 merge-ready
- 用户本轮显式打断

**Turn closure during continuous execution from execute through close**: retain the existing in-flight-action discipline (invoke issued or next dispatch Assignment named); do not end with a routine user-confirmation question.

**Phase 1 distinction**: interactive prototype feedback and explicit current-revision design confirmation (§1.2.5) are required before formal authoring, not forbidden routine execution check-ins. Explicit autonomous opt-in instead retains a reasoned prototype/disposition without routine human approval. Neither route waives host Plan-mode permissions or implementation authorization.
