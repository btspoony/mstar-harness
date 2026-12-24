# Continuous execution and push discipline

## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）

**Continuous execution（HARD）**：execute 入口经 whole-chain proof 与 Workflow Close Out 全程 — 不向用户做例行 yes/no check-in。

- **Autonomous stop point（每层 merge 授权）**：`owner-gated` 停在 merge-ready 等**人类 owner** 书面批准（可一次命名当前 ready prefix，条件 → `references/pr-stack.md`「Landing」）；`reviewed-auto` / `reviewed-bot` 达标后由 PM 合并。三种情况下授权都来自政策与「Merge authorization」，非 agent 自判。
- 不因流程常问「是否继续」—— **决策、记录、dispatch**。
- 汇报/Completion Report 后下一条须是 **dispatch 或下一 gate**，不以确认问句收束。
- **Dispatch channel/wake:** 由活跃宿主决定（读 `mstar-host` 及 `mstar-host/references/hosts/<host>.md`）；One Assignment = one delegation。
- 未知查 `mstar-*`；仅 `Blocked`、secrets、范围缺口、缺 branch metadata 或多轮未 merge-ready 升级用户。
- tracker 报告无法解决的 blocker → 收回由 coordinator 按 `references/pr-stack.md`「Tracking」处置并记录。
- Actual Git 与记录不符 → 经 `mstar plan prepare` / `progress` 如实修正，不手改状态。
- **跨 plan 并行安全闸**与 **delivery merge 串行** → `phase-2-worktree-lease.md` §2.0 #5（无论 `waived`）。
- plan 内独立 ready tasks **并行**，依赖/共享写串行 — `mstar-sdd`。
- **allow-residual（默认）**：open finding 先 `mstar plan issue-add` 捕获并披露；unresolved `critical` 阻断 Approve；`zero-residual` 为显式 opt-in（可修当轮清干净，仅真 blocker-defer + tracked follow-up）— `mstar-artifacts`。
- 共享 PM invariants / preflight / STOP → **`references/command-shared-invariants.md`**。
- **CP / Steering Memo**：按 `mstar verify status` / `resolve-memo` 处置，不阻断无关 ready 工作（`plan done` 对未记录 CP 仅发 `recovery.warnings` `code: "verification.incomplete"`，仅未处置 Steering Memo 硬拒绝 `coordination.steering-unresolved`）。
- **Push cadence（HARD）**：禁止在该 PR 的 CI/review 波次（含 `mstar-inspector*`）未结束时 `git push` → `mstar-delivery/references/pr-delivery.md`「Push cadence」。
