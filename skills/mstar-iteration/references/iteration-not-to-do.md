# Iteration NOT to do

共享反递归红线全清单见 **`mstar-roles/references/_shared/leaf-executor-core.md`**「Shared anti-recursion NEVER」。迭代级高频陷阱（其余各 Phase 内已含对应 hard rule）：

- **不要把开 layer PR 或单层 merge-ready 等同于迭代交付完成** — 每层须按 `mstar-roles/references/project-manager/pr-delivery.md`「Merge-ready checklist」走到「Merge authorization」并核实 merge
- **不要把单层「Merge-ready checklist」exit 或单层 merge 当作生命周期终点** — 整链证明后必须 Workflow Close Out（`mstar-roles/references/project-manager/workflow-close.md`：Terminal write → Unregister → Projection reconciliation → Cleanup handoff）；禁止为通过 close 释放 lease 或伪造 Done/关闭 residual
- **不要在该 PR 的 CI 仍跑或 AI review 波次（含该 PR 最近 commits 的 `mstar-inspector*` check-runs）未结束时 push**（「Push cadence」）— 本地可提前修，push 等 idle
- **不要在缺「Merge authorization」时 merge PR** — merge-ready / CI 绿 / QC Approve / review `ship it` 各自都不构成 merge 授权；三分支完整谓词、外部 bot 的 P1/未达标分数与 `pr_merge_policy` 缺失时的 STOP → **`mstar-roles/references/project-manager/pr-delivery.md`**「Merge authorization」；**merge 前还必须过「Unresolved conversation gate」**——未解决的 review thread（任何 merge class）须先清零，或逐条 waive 并经两次确认
- **不要在 delivery worktree 或主 checkout（control root）上直接编辑产品代码** — PR 修复走 fix feature worktree，review 后 merge 回该 PR 的 layer ref（`mstar-roles/references/project-manager/pr-delivery.md`「Fix boundary」）
- **不要在缺 `iteration_base_branch` / `target_branch` 时默认 `main` / `master`**（门禁、例外写法与 base 解析 → **`mstar-branch-worktree/references/branch-authorization-and-policy.md`** § Git 功能分支门禁（业务仓库））
- **不要在 plan Done 后跳过 compound disposition** — 迭代行在 delivery worktree 执行（有 tracked 变更才提交），独立 plan 写 delivery branch；无可结晶时记录 reasoned `skipped`（→ **`mstar-knowledge`**）
