# Specialist review-and-edit dispatch and dispatch anti-patterns

## Specialist review-and-edit dispatch

当 PM 派发**文档编辑类**专业角色（如 architect、writing-specialist）直接修订 harness 产物时：

- PM 写初稿；各角色通过宿主 invoke **直接编辑**目标文件（**不**另写仅评论式 `reports/` 替代修订）。
- **Development preparation** → `mstar-prepare` and the PM's Verification framing for standalone and iteration trials. Contributions inform formal iteration review selection (`mstar-iteration/references/phase-1-prepare.md` §1.2.5); they are not review receipts or permission to bypass host Plan restrictions. The §1.6 editing chain below is iteration-only.
- **Phase 1 role selection** (§1.6): PM owns product editing directly and selects `architect` by technical complexity and remaining gaps, recording include/skip reasons and reusing prototype contributions. An included `architect` round runs before the **mandatory writing-specialist last** round. Each selected role must actually be invoked; a skipped role gets no completion receipt and leaves no role-owned markers or unresolved blocking questions. Reassess selection if drafting reveals new gaps; material design changes return to prototype review.
- **`Inputs` (Phase 1 review-and-edit Assignment)**: include approved/current prototype path and disposition, reusable prototype-stage contributions, draft and compass paths, direction decisions (or exact compass `## Decisions` pointer), owned open questions (or exact `## Open Questions` pointer), non-goal reasons and that role's owned marker list (`TODO(owner: …)`). Draft depth and marker vocabulary → **`mstar-iteration/references/phase-1-prepare.md`** §1.3; removal/reassignment counts belong in the role's Completion Report per §1.6. Do not make the recipient reconstruct PM-only context.
- **1 Assignment ⇒ 1 invoke**。
- **Phase 1 Review & Edit** (§1.6) edits the **`{ITERATION_DIR}/<iteration-id>/` package** and linked plans. No start-chain additions to `{KNOWLEDGE_DIR}` or global `{SPECS_DIR}`; per-plan capture and Phase 3 corpus promotion remain with `mstar-knowledge` / `mstar-doc-corpus`.
- 其他彼此独立、无先后依赖的文档编辑任务：可并行（同条消息发满 N），见 **`mstar-host`** § `1. Delegation & Role Binding`。
- PM 线程代做 specialist-owned 编辑（architect 规范文档、实现）超出 `mstar-roles/references/project-manager.md` § PM Execution Boundary = **反模式**（`mstar-iteration` §1.6、`mstar-roles/references/_shared/leaf-executor-core.md`「Shared anti-recursion NEVER」）；PM-owned 产品文档与该节允许的 bounded lead unit 不在此列。
- PM merge / lock follows the final writer return and revised files. Do not create the delivery checkout or push a layer ref before the selected chain completes; Phase 1 commits no package artifacts.

## 反模式（派发）

共享反递归红线全清单见 **`mstar-roles/references/_shared/leaf-executor-core.md`**「Shared anti-recursion NEVER」；lease / worktree / Phase 相关反模式见 **`mstar-branch-worktree`** 与 **`mstar-iteration`**。本节仅列派发机制专属：

- 宿主支持批调用却把所选席位拆成等待完成的串行轮次，或单席未附 review-package 路径。
- 仅 1 次 invoke 却声称所选多席已并行启动。
- SDD 并行 implementer 未隔离 worktree / ownership / session；把任务独立当作跳过 L1/L2 安全闸的理由。
- 递归同角色 subagent；把 Handoff / 多轨编排措辞当 invoke。
- Review-and-edit 链未完成即推进交付线（layer ref）；超出 `mstar-roles/references/project-manager.md` § PM Execution Boundary 代做专业角色编辑而不 invoke。
- Dispatching selected Phase 1 shared-document editors in parallel or before the preceding selected role returns; skipping writer, manufacturing skip receipts, or leaving omitted-role markers / blocking questions.
- 派发 Phase 1 编辑角色时不给方向决策 / open questions（或只写「见 compass」而不给路径）⇒ 承接方被迫重推它看不到的上下文，且其 own 的 marker 无人清除。
- Assignment 已写、invoke 为零（paste-only）却进入下一 gate。
- Task/subagent item 漏写角色绑定字段（字段名与静默回退行为以当前宿主的 `mstar-host` reference 为准）⇒ **静默回退 generic worker**，却因 count=N 通过而误判「派发完成」；属 paste-only 同级的 **dispatch-incomplete**。N=1 顺序 Review-&-Edit 链最易在此漏字段。
