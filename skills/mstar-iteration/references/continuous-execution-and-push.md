# Continuous execution and push discipline

## 2.6 Continuous execution + push 纪律（execute → whole-chain close 通用 SSOT）

**Continuous execution（HARD）**：execute 入口经 whole-chain proof 与 Workflow Close Out 全程 — 不向用户做例行 yes/no check-in。

- **Autonomous stop point（每层 merge 授权）**：autonomous 段在每层 PR 的 **「Merge authorization」授权之后的 merge** 处交接——`owner-gated` 下该层停在 **merge-ready**（「Merge-ready checklist」第 1–5 项），等**人类 owner** 书面批准（可一次命名当前 ready prefix，条件 → `references/pr-stack.md`「Landing」）；`reviewed-auto` 与 `reviewed-bot` 下继续至「Merge authorization」谓词成立后由 PM 执行该层 merge（前者等本地 `ship it`，后者等挂载 bot 的最新 review 达门）。三种情况下授权都来自记录的 policy 与「Merge authorization」，**不是** agent 自行判断「流程已走完」
- 不因 harness 流程问题常问「是否继续」「要不要现在启动」—— **决策、记录、dispatch**
- 进度汇报 / subagent Completion Report 后，下一条必须是 **dispatch 或下一 gate 动作**，不得以确认问句收束 turn
- **Dispatch channel and wake discipline:** the active host's mounted dispatch layer decides channel, wake and settlement behavior; read the active `mstar-host` reference and `mstar-host/references/host-quirks.md` § `<host>` rather than assuming one host's channel. One Assignment is one delegation on every channel.
- 未知 → 读 `mstar-*`；仅 **`Blocked`**、secrets、不可逆范围缺口、branch metadata 缺失、或某层多轮仍无法 merge-ready 时升级用户
- 一个 tracker 报告它无法解决的 blocker → 收回该 PR 的观测与 triage，由 coordinator 按 `references/pr-stack.md`「Tracking」处置并记录
- Actual Git differs from recorded source scope → same-round ordinary correction through `mstar plan prepare` / `mstar plan progress` with real facts, updating the current authoritative row, applicable working-branch information and plan projections; never hand-edit state or recreate a per-row claim.
- **跨 plan implement 并行安全闸**与 **delivery merge 串行** → `references/phase-2-worktree-lease.md` §2.0 #5 /「Multi-plan parallelism」（**无论** `Worktree mode: waived`）
- plan 内 SDD 独立 ready tasks **并行**，真实依赖与共享写目标串行 — phase-2 reference §2.4、§2.5、`mstar-sdd` Ready-task scheduling
- **allow-residual（默认）**：open finding 先经 `mstar plan issue-add`（计划外 `mstar issue add`）捕获为 store issue，且各决策面披露（id + issue severity + 跟踪位置；close 面另含 blocker-defer 标记）；unresolved `critical` 仍阻断 Approve；`zero-residual` 为显式 opt-in（可修当轮清干净，仅真 blocker-defer + tracked follow-up）— 捕获与披露职责 → **`mstar-artifacts`** Findings cleanup modes
- iteration entry 共享的 PM invariants / preflight / 进度里程碑 / STOP → **`references/command-shared-invariants.md`**

**Push cadence（HARD）**：逐层 PR 各自适用——本地可提前修，**禁止**在该 PR 的 CI / AI review 波次（含该 PR 最近 commits 的 `mstar-inspector*` check-runs）未结束时 `git push` — 细则 → `mstar-roles/references/project-manager/pr-delivery.md`「Push cadence」。
