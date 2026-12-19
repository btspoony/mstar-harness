# Execute gates: plan(locked) → tasks → implement

- **`plan(locked)`** — 冻结基线；新约束**先回写 plan 再继续**。开发目标/设计/判据失效时，暂停受影响工作，按 `mstar-prepare` § Decision Rules 补齐并重新过门；正常恢复不重跑准备。`verification_cadence: sync-checkpoint` 的 plan（`## Verification Checkpoints`）：切片集成/被门控 plan 落到 `delivery.head_ref` 时，生产方运行 Verification Checkpoint Probe 并在既有报告记录观察，PM 将干净盲包交只读 `verifier` 脉冲并按 `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints 路由——`on-track` 自动继续、零人工中断；观察按该范围作可复用 L4 证据（后续提交触及时失效）；`impl-drift` 仅停门控依赖方，派所属 implementer 修复并重跑受影响探针；`goal-or-assumption-break` 暂停下游并按上述路径与 `mstar-prepare` 带反例重开（仅五个 owner 确认字段变更或 `Blocked` 升级人工）；`evidence-missing` 停依赖范围，生产方重跑或修复探针；无关工作保持并行，PM Acceptance 仍是唯一 L4 权威；`verifier` 只读。
- **Async shadow sidecar（`verification_cadence: async-sidecar`）** — shadow-verification 编排/派发仅归 `mgr` 中层 Lead（经 `mgr/references/async-shadow-verification.md` 加载）：派发 bounded `drt` Collector 与全新只读 `drt` Verifier、自持 detached validation worktrees（仅持 coordinator seat 时用 `mstar worktree register --purpose validation`，否则 session-held 如 `final-tree` 记入 `manifest.json`；非 Primary PM 登记）、维护 manifest/`diff-index.md`/Owner digest；drift 时发 Steering Memo、goal-or-assumption-break 时发 Owner Escalation Card，teardown 后无孤儿残留；Primary PM 不承担 shadow 编排、Base/CP 捕获、Collector/Verifier 派发或 sidecar worktree 登记；Steering Memo 须记 PM disposition（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）与 recovery；任一 memo 缺 disposition 时 PM Acceptance 拒绝 L4 sign-off；契约 → **`mstar-verification/references/shared/async-sidecar.md`** § Steering and PM disposition gate。
- **`tasks`** — 含依赖顺序、并行标记、完成判据；每任务可追踪到 plan、批次与验收标准。每任务须满足单轮容量判据（声明 Effort band、单轮闭合 Files 与验证门、写明 split point）→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7（Task shape / session fit）。
  - **并行标签**：≥2 条实现轨同时分派 → Assignment front matter 的 `worktree_path` / `working_branch` 写 flat string list（每轨一项；`working_branch` 可单值共用）——≥2 条 `worktree_path` 即 gate 读取的并行声明，无 marker key。同仓可写并发须 worktree 隔离，清单与 L2 自检 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**。
- **`implement`** — 按 tasks 顺序执行；多 task plan **默认** `Execution mode: sdd`（`mstar-sdd`），hotfix 可 `inline`。完成进入 `InReview`；实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）遵循 **`mstar-coding-behavior`**。
  - **Tamper-Lock 保护**：非平凡行为/功能任务在实现期受 `MSTAR_LOCKED_PATHS` / `.mstar/locked-paths.json`（`hooks/src/mstar-write-gate.ts`）与 `.github/CODEOWNERS` 保护；遇 `write.tamper-lock` 拒绝时应修复实现代码，不在实现回合内改写锁清单（确需变更测试则在实现回合外更新，或由操作者显式设 `MSTAR_WRITE_GATE=off`）。trivial 与 docs-only 任务不强制 test-lock。
  - **Autonomous Stop 校验钩子（Option 3a）**：无人值守/云端/自主 worktree 运行（`CLAUDE_CODE_REMOTE=true`、`MSTAR_AUTONOMOUS_STOP=1` 或存在 `.mstar-autonomous-stop`）启用 `hooks/src/mstar-verify-stop.ts`，在 Stop 时自动运行 `scripts/check.sh`（3 次熔断；失败退出码 2 回注尾部日志驱动自修复；熔断后放行并要求报 `Blocked`；本地交互会话静默 no-op，可用 `MSTAR_AUTONOMOUS_STOP=0` 关闭）。
  - **集成类型检查**：package 代码 plan 在集成分支 plan QC 前跑各受影响包 `typecheck`/`typecheck:src`（无则生成前置后各包内 `bunx tsc --noEmit`；备后 tsc build 等效），记精确命令/结果；非全仓。

### 可验证编辑与上下文纪律

- **读后再改**：修改前以磁盘内容为准重读（`Read`）。
- **小步应用**：Patch 失败**禁止**连试过时锚点；重读、缩小变更或拆步。
- **多文件改动**：核对路径与引用，避免未验证的批量替换。
