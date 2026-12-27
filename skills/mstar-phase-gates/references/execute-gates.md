# Execute gates: plan(locked) → tasks → implement

- **`plan(locked)`** — 冻结基线；新约束**先回写 plan 再继续**。开发目标/设计/判据失效时暂停受影响工作，按 `mstar-prepare` 补齐并重新过门；正常恢复不重跑准备。`sync-checkpoint`（`## Verification Checkpoints`）：切片集成到 `delivery.head_ref` 时运行 probe 并在既有报告记录观察，PM 将干净盲包交只读 `verifier` 脉冲并按 `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints 路由——`on-track` 自动继续；`impl-drift` 仅停门控依赖方并修复；`goal-or-assumption-break` 暂停下游并重开 Prepare；`evidence-missing` 重跑探针；未登记 CP 或缺失 `manifest.json` 在 `plan done` 软着陆（`verification.incomplete`）。
- **Async shadow sidecar（`verification_cadence: async-sidecar`）** — 编排与派发仅归 `mgr`（经 `mgr/references/async-shadow-verification.md`）：bounded `drt` Collector 与全新只读 `drt` Verifier、detached validation worktrees、manifest/`diff-index.md`/Owner digest；drift 发 Steering Memo、break 发 Owner Escalation Card，teardown 后无孤儿残留；Primary PM 不承担 shadow 编排与 sidecar worktree 登记。Steering Memo 须记 PM disposition（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）与 recovery；**已显式打开且未处置的 memo 是 Red 硬停止**（`coordination.steering-unresolved`），其余 sidecar 不完整仅作 Yellow 警告；契约 → **`mstar-verification/references/shared/async-sidecar.md`** § Steering and PM disposition gate。
- **`tasks`** — 含依赖顺序、并行标记、完成判据，可追踪到 plan、批次与验收标准；每任务满足单轮容量判据（Effort band、闭合 Files 与验证门、split point）→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7。≥2 条实现轨并行时，Assignment front matter 的 `worktree_path` / `working_branch` 写 flat string list（≥2 条 `worktree_path` 即并行声明）；同仓可写并发须 worktree 隔离 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**。
+- **`implement`** — bounded low-risk single-issue/module fix 默认 `mstar-core` → fast read-only independent `verifier` → PM Acceptance，无强制阻断 dual-seat QC；expanded plan 保留 full dual-seat QC → **`skills/pm/references/routing-and-dev-allocation.md`** § Verification Tier。多 task `sdd` / hotfix `inline`。
  - **Tamper-Lock（现行 opt-in）**：非平凡行为变更通过 `.mstar/locked-paths.json` 或 `MSTAR_LOCKED_PATHS` 锁定（`hooks/mstar-write-gate.mjs`，source `hooks/src/mstar-write-gate.ts`；未配置时 inactive）。遇 `write.tamper-lock` 修复实现代码；确需改锁在回合外清空环境变量或更新 `.mstar/locked-paths.json`（`mstar verify lock-tests` / `unlock-tests --reason` 与无 hook 宿主对称 CI diff-gate 为后续规划项）。trivial 与 docs-only 豁免；`MSTAR_WRITE_GATE=off` 会关闭整个 write gate。
  - **Autonomous Stop**：无人值守/云端/自主 worktree 启用 `hooks/mstar-verify-stop.mjs`（`CLAUDE_CODE_REMOTE=true`、`MSTAR_AUTONOMOUS_STOP=1` 或 `.mstar-autonomous-stop`）；Stop 跑 `scripts/check.sh`（3 次熔断，失败退出码 2 回注日志；本地交互 no-op，可用 `MSTAR_AUTONOMOUS_STOP=0|off` 关闭）；未挂载宿主依赖 PR CI。
  - **集成类型检查**：package 代码 plan 在集成分支 plan QC 前跑受影响包 `typecheck`/`typecheck:src`（否则 `bunx tsc --noEmit`），记精确命令/结果；非全仓。

### 可验证编辑与上下文纪律

- **读后再改**：修改前以磁盘内容为准重读（`Read`）。
- **小步应用**：Patch 失败**禁止**连试过时锚点；重读、缩小变更或拆步。
- **多文件改动**：核对路径与引用，避免未验证的批量替换。
