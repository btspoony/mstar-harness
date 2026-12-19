# Continuous execution and push discipline

## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）

**Continuous execution（HARD）**：execute 入口经 whole-chain proof 与 Workflow Close Out 全程 — 不向用户做例行 yes/no check-in。

- **Autonomous stop point**：`owner-gated` 停在 merge-ready 等人类 owner 批准；`reviewed-auto` / `reviewed-bot` 达标后由 PM 合并。授权来自 policy，非 agent 自判。
- 不因流程常问「是否继续」—— **决策、记录、dispatch**。
- 汇报/Completion Report 后下一条须是 **dispatch 或下一 gate**，不以确认问句收束。
- **Dispatch channel/wake:** 由活跃宿主决定（读 `mstar-host` 及 `host-quirks.md`）；One Assignment = one delegation。
- 未知查 `mstar-*`；仅 `Blocked`、secrets、范围缺口、缺 branch metadata 或多轮未 merge-ready 升级用户。
- tracker 报告无法解决的 blocker → 收回由 coordinator 按 `references/pr-stack.md` 处置。
- Actual Git 与记录不符 → 经 `mstar plan prepare` / `progress` 如实修正，不手改状态。
- **跨 plan 并行安全闸**与 **delivery merge 串行** → `phase-2-worktree-lease.md` §2.0 #5（无论 `waived`）。
- plan 内独立 ready tasks **并行**，依赖/共享写串行 — `mstar-sdd`。
- **allow-residual（默认）**：open finding 先 `mstar plan issue-add` 捕获并披露；critical 阻断 Approve；`zero-residual` 需 opt-in — `mstar-artifacts`。
- 共享 PM invariants / preflight / STOP → **`references/command-shared-invariants.md`**。
- **CP / Steering Memo**：按 `mstar verify status` / `resolve-memo` 处置，不阻断无关 ready 工作（`plan done` 门禁：`coordination.verification-incomplete` / `coordination.steering-unresolved`）。
- **Push cadence（HARD）**：禁止在该 PR 的 CI/review 波次（含 `mstar-inspector*`）未结束时 `git push` → `pr-delivery.md`「Push cadence」。
