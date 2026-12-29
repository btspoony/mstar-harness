# Execute gates: plan(locked) → tasks → implement

- **`plan(locked)`** — 冻结基线；新约束**先写 plan**。目标/设计/判据失效时暂停工作，按 `mstar-prepare` 补齐重过门；恢复不重跑。`sync-checkpoint`（`## Verification Checkpoints`）：切片集成到 `delivery.head_ref` 时跑 probe 并记录；PM 将干净盲包交只读 `verifier`，按 `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints 路由——`on-track` 继续；`impl-drift` 仅停门控依赖方并修复；`goal-or-assumption-break` 暂停下游并重开 Prepare；`evidence-missing` 重跑探针；未登记 CP / 缺失 `manifest.json` 在 plan 收口时软着陆（`verification.incomplete`）。
- **Async shadow sidecar（`verification_cadence: async-sidecar`）** — 编排/派发仅归 `mgr`（经 `mgr/references/async-shadow-verification.md`）：bounded Collector + 只读 `drt` Verifier、detached worktree、manifest/`diff-index.md`/digest；drift 发 Memo、break 发 Owner Escalation Card，teardown 后无孤儿；Primary PM 不承担 shadow 编排/登记。Memo 须记 PM disposition（`fixed-and-reverified` | `plan-reopened` | `owner-waived`）与 recovery；**已显式打开且未处置的 memo 是 Red 硬停止**（`coordination.steering-unresolved`），其余 Yellow；契约 → **`mstar-verification/references/shared/async-sidecar.md`** § Steering and PM disposition gate。
- **`tasks`** — 含依赖、并行、完成判据，追踪 plan/验收；每任务满足单轮容量（Effort band、闭合 Files 与验证门、split point）→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7。≥2 轨并行，Assignment 的 `worktree_path` / `working_branch` 写 flat string list（≥2 `worktree_path` 即并行声明）；同仓可写并发须 worktree 隔离 → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**。
 - **`implement`** — Direct Contract: Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → Strict `Review-Once`. PR-bot: zero local static seats after writing; no local re-review of bot-fix deltas. No-bot/offline: one unified `code-reviewer` is optional. Ledger: `N >= 2` writers, stacked iterations, or recovery only.
  - **Tamper-Lock（现行 opt-in）**：非平凡变更由 `.mstar/locked-paths.json` 或 `MSTAR_LOCKED_PATHS` 锁定（`hooks/mstar-write-gate.mjs`，source `hooks/src/mstar-write-gate.ts`；未配置 inactive）。遇 `write.tamper-lock` 修实现；确需改锁在回合外清空环境变量或更新 `.mstar/locked-paths.json`（`mstar verify lock-tests --paths <p1>` 锁定、`mstar verify unlock-tests --paths <p1> --reason "<why>"` 解锁；无 hook 宿主靠 CI diff-gate）。trivial/docs 豁免；`MSTAR_WRITE_GATE=off` 关闭 write gate。
  - **Autonomous Stop**：无人值守/云端/自主 worktree 启用 `hooks/mstar-verify-stop.mjs`（`CLAUDE_CODE_REMOTE=true`、`MSTAR_AUTONOMOUS_STOP=1` 或 `.mstar-autonomous-stop`）；Stop 跑 `scripts/check.sh`（3 次熔断，失败码 2；本地 no-op，`MSTAR_AUTONOMOUS_STOP=0|off` 关闭）；未挂宿主则依赖 PR CI。
  - **集成类型检查**：package plan 在集成分支验证前跑受影响包 `typecheck`/`typecheck:src`（否则 `bunx tsc --noEmit`），记结果；非全仓。

### 可验证编辑与上下文纪律

- **读后再改**：修改前重读磁盘。
- **小步应用**：Patch 失败**禁止**连试过时锚点；重读、缩小或拆步。
- **多文件改动**：核对路径/引用，避免未验证替换。
