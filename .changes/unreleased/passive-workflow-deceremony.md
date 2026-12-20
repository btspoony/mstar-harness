---
category: Changed
packages: root, engine, commands
---

- Made workflow startup and progress **passive and low-ceremony**: `plan run` and `iteration run` automatically bind the caller's session and safely auto-prepare derivable feature checkouts, `workflow resume --reason` works on a fresh running bind, `plan progress` defaults omitted `evidence_paths` to `[]`, `plan done` completes directly from `Todo`, `InProgress`, or `InReview` with optional `--file`, and `roles.direct` supports inline `--role` and `--request-kind` without a temporary Assignment file (while `--assignment` stays authoritative).
- Applied a **Red/Yellow gate split** at plan admission and completion: `lint.plan-quality.*` findings and absent or imperfect QC, PM Acceptance, and earlier-layer publication records soft-land as truthful `recovery.warnings[]` (`completion.qc-advisory`, `completion.acceptance-advisory`, `completion.layer-advisory`), while safety boundaries (`coordination.steering-unresolved`, path containment, atomic write locks, store integrity, and authorization identity) remain hard refusals.
- Made completed `workflow close` **squash-safe**: when local Git proof cannot match a squashed or post-completion landing on a resolvable target branch, the close succeeds with a `delivery.merge-unverified-locally` warning naming the target branch and observed HEAD SHA, and stale iteration `merge` payload recovery text is removed while valid snapshot-repair text remains gated by engine support flags.
- Added **passive read-only derived signals** to `plan status` (`derived.git`, `derived.evidence`, `derived.sdd`) and `workflow status` (`derived.git`, `derived.evidence`, `derived.sdd_plan_ids`) with zero store or file writes and `null`/empty results when absent or unreadable.

<!-- CN -->
- 将工作流启动与推进调整为**低仪式被动账本**：`plan run` 与 `iteration run` 自动绑定当前会话并在可安全推导时自动准备特性工作区；`workflow resume --reason` 可直接用于首次绑定运行中的工作流；`plan progress` 在省略 `evidence_paths` 时默认为空数组 `[]`；`plan done` 支持从 `Todo`、`InProgress` 或 `InReview` 直接完成且 `--file` 可选；`roles.direct` 支持内联 `--role` 与 `--request-kind`，无需创建临时 Assignment 文件（`--assignment` 仍保持权威）。
- 在计划准入与完成阶段实施**红/黄门禁分层**：`lint.plan-quality.*` 与缺失或不完美的 QC、PM 验收及前序层发布记录改为返回真实 `recovery.warnings[]`（`completion.qc-advisory`、`completion.acceptance-advisory`、`completion.layer-advisory`），而安全红线（`coordination.steering-unresolved`、路径包含约束、原子写锁、存储完整性与授权身份）继续保持硬拒绝。
- 使已完成关闭 `workflow close` **兼容 squash 合并**：当本地 Git 证明无法匹配已解析目标分支上的 squash 或完成后合入时，关闭改为成功并返回包含目标分支与观测 HEAD SHA 的 `delivery.merge-unverified-locally` 警告，同时移除过时的迭代 `merge` 载荷恢复文案，仅在引擎支持标志为真时保留快照修复提示。
- 为 `plan status`（`derived.git`、`derived.evidence`、`derived.sdd`）与 `workflow status`（`derived.git`、`derived.evidence`、`derived.sdd_plan_ids`）新增**只读被动派生信号**，零存储/文件写入，缺失或不可读时返回 `null`/空集合。
