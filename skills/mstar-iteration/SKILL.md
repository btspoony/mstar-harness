---
name: mstar-iteration
description: "Iteration lifecycle — direction lock, file-native run coordination, stacked layer PRs, iteration-close, whole-chain proof and Workflow Close Out — entered through `pm-iteration`."
---
# mstar-iteration（迭代管理）
## Load order
Read `mstar-harness-core` first. Load only the current topic: paths → `mstar-conventions`; gates → `mstar-phase-gates`; implement → `mstar-sdd` + `mstar-dispatch-gates`; review → `mstar-audit`; Git/worktree → `mstar-branch-worktree`; roadmap → `mstar-collaboration`; compound → `mstar-knowledge`. Leaf red lines → `mstar-roles/references/_shared/leaf-executor-core.md`.
## Authority
- Primary coordinator owns coordination and dispatches leaves; product edits stay in feature worktrees.
- Run/track/head/landed facts live in `{RUNS_DIR}/<run-id>/ledger.json`; read with `mstar run status --run <id>`. Compass/plans are authored mirrors. `mstar run init` registers only; `mstar run track` records Git facts; `mstar run land` proves landing via pure Git `proveLandedDelivery`.
- Unresolved Steering Memos, safety/merge/storage boundaries, blocking findings and scope mismatch hard-stop. Disclose documentation gaps; never fabricate Done.
## Phase route map
| 动作 | 必读 detail（一次一行） |
|------|------------------------|
| **start** | `references/phase-1-prepare.md` |
| **execute / resume** | `references/phase-2-worktree-lease.md` |
| **close** | `references/phase-3-iteration-close.md` |
| **PR delivery**（PR / merge-ready） | `mstar-delivery/references/pr-delivery.md` |
| **stack** | `references/pr-stack.md` |
| **收口 / archive** | `mstar-artifacts/references/plan-files-and-reports.md` → Workflow Close Out |
| **PR helper** | `references/pr-helper-discovery.md` |
## Phase transition gates（HARD — 防跳步）
| 边界 | 门禁（细则 → `references/phase-transition-gates.md`） |
|------|------------------------------------------------------|
| **→ Phase 2** | §2.0 五道闸全过；不把 lifecycle 分支切到主 checkout |
| **→ Phase 3** | 全部 plan `Done`、每个 track landed、pending publication 对账；打印 close checklist |
| **close → delivery chain** | §3.5 + `status: completed` + `end_date`；按 `mstar-delivery/references/pr-delivery.md` 交付非空 close-delta |
| **→ Workflow Close Out** | 整链证明已记录，所有 track 经 `mstar run land` 证明 landed |
| **→ 迭代交付完成** | `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` 成功，投影对齐并完成清理交接 |
| **start → delivery worktree** | prototype checkpoint + Review & Edit + `pr_merge_policy` + `status: locked` |
## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）
execute → close 连续编排，不做例行 yes/no check-in。CI/AI review 波次未结束不 push；跨 plan 并行须隔离写域，delivery merge 始终串行。
- `owner-gated` 等人类 owner 对当前 head 的书面批准；其余政策按 `mstar-delivery/references/pr-delivery.md`「Merge authorization」。每个 PR 都须过「Unresolved conversation gate」。
- 只升级：缺 branch metadata、缺 merge authorization、不可解 blocker、真实冲突/secrets/不可逆范围缺口、多轮无法 merge-ready、用户打断。
- 更新 compass `## Plans` 与 `mstar run track` 的 head/PR；Assignment preflight 用 `mstar roles dispatch "<file>"`，`enforcement: hard` 时非零即阻断。
- 用 `mstar pr checks --pr <n>` 观察 CI/bot，用 `mstar pr merge-gate --pr <n>` 枚举 threads；都不代替授权。Git 与记录不符时核实真实 ref，再用 `mstar run track` 修订，不手改 ledger。
## Decision Rules
- 一次迭代 = 一条有序 PR 链；开 PR、merge-ready 或单层 merge 都不是迭代完成。
- 不跳过 thread gate、compound、整链证明或 Workflow Close Out；不在 delivery/主 checkout 改产品代码。
- 不使用退役命令、DB 执行权威、执行席位、lease 或兼容路径；按门禁运行 `mstar verify --run <id>`、`mstar worktree verify --run <id>`，失败如实停在当前 phase。
## 产物存储位置
路径 SSOT → `mstar-conventions/references/artifact-storage-paths.md`。Run → `{RUNS_DIR}/<run-id>/{ledger.json,ledger.md,merge.lock}`；package → `{ITERATION_DIR}/<iteration-id>/`。模板 → `references/iteration-compass-template.md`；边界 → `references/iteration-artifact-boundaries.md`。
## Workflow
`start` → `Autonomous Execute`（隔离实现 → 验证 / 激活时 PM Acceptance → layer PR → Git landing proof）→ `iteration-close` → 整链证明 → `Workflow Close Out`（archive + 投影对齐 + 清理交接）。
## Evidence
交付完成 = `PR stack` 整链证明 + 全部 track landed + archive 成功 + 清理交接。Phase 3 完成 = `completed` + `end_date` + §3.5 全 `[x]`。只记录实际检查及结果。
## References
Phase routes, stack, helper and gates are in the map above. Also load `references/autonomous-direction-lock.md`（仅 autonomous）, `references/iteration-corpus-hygiene.md` and `references/command-shared-invariants.md`.
