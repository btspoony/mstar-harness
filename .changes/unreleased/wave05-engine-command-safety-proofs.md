---
category: Fixed
packages: root, commands, engine
---

- **`pr.review.post` refuses a moved PR head before submitting:** after the publication plan is formed and before any receipt is written, the command resolves the PR head a second time. A head that advanced past the planned commit refuses with `pr.review.post.head-advanced` (details `pr`, `inspHead`, `currentHead`) and a recovery naming the current head; it sends no POST and leaves no pending receipt, so a rerun on the current head posts cleanly. The 422 fold-retry republishes the verified head without a second resolve, and the replay-head, unknown-outcome and duplicate-prevention behavior is unchanged (I-001471).
- **Concurrency proofs for the audited failure boundaries:** deterministic tests now pin the two-coordinator + leaf bind race (one owner, loser `execution.stale-token`, leaf `coordination.leaf-seat`, one session row and one operation receipt), two concurrent terminal discards (one deletion and one receipt, loser `workflow.discard-unknown`) and two concurrent `review prepare` calls on one target path (one worktree, loser `prreview.setup.worktree-add-failed`, no orphan).
- **Removed the unreachable `workflow.cleanup.discard` requirement metadata** from the workflow command builder; the published `workflow cleanup` definition, its input schema, help and `workflow.cleanup-*` refusals are unchanged (I-001465).

<!-- CN -->
- **`pr.review.post` 在提交前拒绝已移动的 PR head：** 发布计划形成后、任何 receipt 写入前，命令会第二次解析 PR head。若 head 已越过计划中的 commit，则以 `pr.review.post.head-advanced`（details 为 `pr`、`inspHead`、`currentHead`）拒绝并给出指向当前 head 的恢复命令；不发送 POST、不留下 pending receipt，因此按当前 head 重跑可干净发布。422 折叠重试仍重新发布已校验的 head，不做二次解析；replay-head、未知结果与防重复行为保持不变（I-001471）。
- **审计出的失败边界补充并发证明：** 新增确定性测试覆盖双协调者 + leaf 的绑定竞争（仅一个 owner，败者 `execution.stale-token`，leaf `coordination.leaf-seat`，仅一条 session 行与一条 operation receipt）、两个并发终态 discard（仅一次删除与一条 receipt，败者 `workflow.discard-unknown`）以及两个并发 `review prepare` 命中同一目标路径（仅一个 worktree，败者 `prreview.setup.worktree-add-failed`，无孤儿 worktree）。
- **移除 workflow 命令构建器中不可达的 `workflow.cleanup.discard` 需求元数据；** 已发布的 `workflow cleanup` 定义、输入 schema、帮助与 `workflow.cleanup-*` 拒绝码保持不变（I-001465）。
