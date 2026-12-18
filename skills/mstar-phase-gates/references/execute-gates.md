# Execute gates: plan(locked) → tasks → implement

- **`plan(locked)`** — 冻结基线；实现中出现新约束时**先回写 plan 再继续**。若开发目标、设计或判据失效，暂停受影响的工作，按 `mstar-prepare` § Decision Rules 补齐变化部分并重新过门；正常恢复不重跑准备。声明了 `verification_cadence: sync-checkpoint` 的 plan（正文 `## Verification Checkpoints`）：切片集成或被门控 plan 落到 `delivery.head_ref` 时，生产方运行 Verification Checkpoint Probe 并在既有报告记录事实观察，PM 将干净盲包交只读 `verifier` 脉冲并按 `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints 路由——`on-track` 自动继续且零人工中断、观察按 Verification Checkpoint 范围作可复用 L4 证据（仅当后续提交触及该范围时失效）；`impl-drift` 仅停门控依赖方、派所属 implementer 手术式修复并只重跑受影响探针；`goal-or-assumption-break` 暂停受影响下游并按上述重开路径与 `mstar-prepare` 带反例重开（仅五个 owner 确认字段实质变更或 `Blocked` 才升级人工）；`evidence-missing` 停依赖范围并由生产方重跑或修复探针；无关就绪工作保持并行，PM Acceptance 仍是唯一 L4 权威，`verifier` 保持只读。
- **Async shadow sidecar（`verification_cadence: async-sidecar`）** — shadow-verification 编排与派发唯一归 `mgr` 中层 Lead（经 `mgr/references/async-shadow-verification.md` 加载）：派发 bounded `drt` Collector 与全新只读 `drt` Verifier、自持 detached validation worktrees（仅持 coordinator seat 时 `mstar worktree register --purpose validation`，否则 session-held 如 `final-tree` 并记录于 `manifest.json`；不由 Primary PM 登记）、维护 manifest/`diff-index.md`/Owner digest、仅在确认 drift 时发 Steering Memo、在 goal-or-assumption-break 时发 Owner Escalation Card，teardown 后孤儿检查无残留；Primary PM 不承担 shadow 编排、Base/CP 捕获、Collector/Verifier shadow 派发或 sidecar worktree 登记；Steering Memo 须记 PM disposition（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）及明确 recovery，PM Acceptance 在任一 memo 缺 disposition 时拒绝 L4 sign-off；契约 → **`mstar-verification/references/shared/async-sidecar.md`** § Steering and PM disposition gate。
- **`tasks`** — 含依赖顺序、并行标记、完成判据；每任务可追踪到 plan、批次与验收标准。每任务还须满足单轮容量判据（声明 Effort band、单轮闭合其 Files 与验证门、写明 split point）→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7（Task shape / session fit）。
  - **并行标签**：≥2 条实现轨同时分派 → Assignment front matter 的 `worktree_path` / `working_branch` 写 flat string list（每轨一项；`working_branch` 也可单值共用于所有轨）——≥2 条 `worktree_path` 就是 gate 读取的并行声明，没有 marker key。同仓可写并发在此声明之上还须 worktree 隔离，清单与 L2 自检 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**。
- **`implement`** — 按 tasks 顺序执行；多 task plan **默认** `Execution mode: sdd`（`mstar-sdd`）；hotfix 可 `inline`。完成进入 `InReview`；实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）遵循 **`mstar-coding-behavior`**。

### 可验证编辑与上下文纪律

- **读后再改**：修改文件前以磁盘内容为准重读（`Read`/等价工具）。
- **小步应用**：Patch 失败**禁止**在同一过时锚点连试；重读、缩小变更单元或拆步。
- **多文件改动**：逐项核对路径与引用，避免未验证的批量替换。
