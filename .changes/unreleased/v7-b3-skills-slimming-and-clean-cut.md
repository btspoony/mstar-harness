---
category: Changed
packages: root
---

- Slimmed and clean-cut 27 runtime skills to the post-V7-B2 surface (`mstar run`, top-level `mstar planboard`, `mstar verify --run`, file-native `{RUNS_DIR}` ledgers, and the three-tier memory architecture of `planboard.md` / `{NOTES_DIR}` / `collaboration.db`). Removed retired `store.db` execution authority, `{WORKFLOW_DIR}`/`workflows/`, `--workflow`, retired command families, `Workflow Close Out` ceremony, and zombie QC references.
- Deep slimmed `mstar-artifacts` (deleted `workflow-close.md`, `plan-management.md`, `plan-workflow-lifecycle-contract.md`; replaced `status-and-residuals.md` with `severity-and-findings.md`; merged close-out into `plan-files-and-reports.md`), `mstar-sdd` (3 files, ~105 lines), and `mstar-iteration` (~56% smaller); rewrote `mstar-use-cli` and `mstar-conventions`; renamed `-qc-` reference files and updated all inbound links.
- Hardened browser verification in `mstar-verification/references/execution/browser.md`: prefer `ego-browser`, and when falling back to `agent-browser` or headless Chromium, explicitly close every session before exit so no orphaned `Google Chrome for Testing` process remains.
- Added Goal-Contract-first review triage to `mstar-delivery/references/pr-delivery.md` and `pm`: evaluate `mstar-inspector` / `Greptile` findings against the locked Goal Contract and Clean Cut policy, fix real bugs, and explicitly decline and resolve threads demanding retired shims, aliases, or `store.db` fallbacks.
- Updated `scripts/skill-budgets.manifest.json` only with removals, renames, and a new-file entry (no ceiling raised), synchronized the Qoder package projection and skill-eval structural assertions, and refreshed routing-eval fixtures.

<!-- CN -->
- 对 27 个运行时技能做瘦身与陈旧 Clean Cut，全面对齐 post-V7-B2 表面（`mstar run`、顶层 `mstar planboard`、`mstar verify --run`、文件原生 `{RUNS_DIR}` ledger，以及 `planboard.md` / `{NOTES_DIR}` / `collaboration.db` 三层记忆架构）；清除退役的 `store.db` 执行权威、`{WORKFLOW_DIR}`/`workflows/`、`--workflow`、退役命令族、`Workflow Close Out` 仪式与僵尸 QC 引用。
- 深度瘦身 `mstar-artifacts`（删除 `workflow-close.md`、`plan-management.md`、`plan-workflow-lifecycle-contract.md`；`status-and-residuals.md` 改为 `severity-and-findings.md`；收口内容并入 `plan-files-and-reports.md`）、`mstar-sdd`（3 文件 / ~105 行）与 `mstar-iteration`（~56% 瘦身）；重写 `mstar-use-cli` 与 `mstar-conventions`；重命名去 `-qc-` 的引用文件并同步全部入站链接。
- 在 `mstar-verification/references/execution/browser.md` 强化浏览器验证卫生：优先 `ego-browser`，回退 `agent-browser` 或 headless Chromium 时退出前必须显式关闭所有 session，禁止遗留孤儿 `Google Chrome for Testing` 进程。
- 在 `mstar-delivery/references/pr-delivery.md` 与 `pm` 加入 Goal-Contract-first review triage：先对照锁定 Goal Contract 与 Clean Cut 策略评估 `mstar-inspector` / `Greptile` 意见，修复真实 Bug，对要求恢复退役 shim、别名或 `store.db` 回退的线程显式回绝并 resolve。
- 更新 `scripts/skill-budgets.manifest.json`（仅删除、改名与新增文件条目，零上调 ceiling），同步 Qoder 打包投影与 skill-eval 结构断言，并刷新 routing-eval 夹具。
