---
name: mstar-artifacts
description: "Plan artifacts: main plans, durable review summaries, portable artifact bundles, file-native run ledgers, issue capture links, residual severity and findings cleanup. Read when authoring or mapping them."
---

## Load order
Read `mstar-harness-core` first on a `lead` startup or a `standard`-preset load; a `direct` unit takes Mode/Authority/Evidence from `drt` § Direct protocol. Paths → `mstar-conventions`; Git/worktree/checkout → `mstar-branch-worktree`.

## Scope (plan directory artifacts)

| Topic | See |
|-------|-----|
| Main plan 命名、review bundle、edit attribution、durable summary、residual 索引、任务勾选、Done 标记与 `Run Close Out` | `references/plan-files-and-reports.md`（模板说明：`templates/README.md`） |
| Plan Quality Bar：自包含上下文、AC trace、验证门禁、STOP 条件、任务切分与 run 生命周期归属 | `references/plan-quality-bar.md` |
| Plan template（Goal Contract、Global Constraints、AC 表、Verification cadence、任务 Steps） | `templates/plan.main.md` |
| 过程产物边界（`{ITERATION_DIR}`、`{NOTES_DIR}`、review bundle 与 gate summary） | `references/knowledge-and-designs.md`；四层语料契约 → **`mstar-doc-corpus`** |
| severity 5 级枚举与映射、跨链词汇表、`allow-residual`/`zero-residual`、issue 捕获/关闭映射、`mstar issue tech-debt` | `references/severity-and-findings.md`（捕获权威 → **`mstar-collaboration`「Issue capture」**） |

**Out of scope:** branch/worktree alignment 与物理清理 → **`mstar-branch-worktree`**；unified static review → **`mstar-audit`**；`{HARNESS_DIR}` 发现与初始化 → **`mstar-conventions`**（bootstrap 用 `mstar harness init`）。

## File-native run ledger 与便携包
- **Run ledger**：`mstar run init --id <id> [--plan <plan-id>]` 创建 `{RUNS_DIR}/<run-id>/`（`{RUNS_DIR}` 默认 `{HARNESS_DIR}/runs/`，`.mstarc` `runs_dir` 可覆盖）；权威文件 `ledger.json`，`ledger.md` 为同步渲染视图，`merge.lock` 为排他合并锁，禁止手改 ledger 或抢占活跃锁。
- **Run 动词**：`mstar run track`（登记 worktree/branch/owned paths，重叠拒绝 `run.ownership-conflict`）→ `mstar run land`（证明合并落地并记录 SHA）→ `mstar run archive`（终态收口；存在未处置 Steering Memo 时 `run land` / `run archive` 拒绝 `coordination.steering-unresolved`）；读取用 `mstar run status --run <id>`（聚合 ledger、Git、open Steering Memo 与待决决策）或 `mstar status snapshot`（只读摘要，无 CAS token）。单轨道 Direct Contract 任务无需 run ledger。
- **便携包**：`mstar artifact pack --out <dir|file.tar.gz> --role <owner-full|blind-verifier> [--anchor <dir>] [--evidence <dir>]... [--decisions <file>]... [--tamper-lock <file>]...` 打包 `anchor`/`evidence`/`decisions`/`tamperLock` 四 section，生成带 SHA-256 与大小清单的 `bundle-manifest.json`（`mstar-artifact/1`），文本自动脱敏（`redacted: true`）；`blind-verifier` 机械剔除 diff、源码与审查报告并记入 `strippedEntries`。输出已有非空内容时拒绝（`out-exists`）。
- **校验与解包**：`mstar artifact verify <bundle>` fail-closed 校验清单 schema、哈希/大小、未列出文件、符号链接、路径逃逸与 blind 污染；`mstar artifact unpack <bundle> --out <dir>` 先 verify 再解包到全新目录（拒 tar-slip/逃逸写入，不覆盖已有文件）。纯本地操作，不触碰协作库或网络。

## Workflow
用 `mstar harness paths` 解析符号后在 `{PLAN_DIR}` 写主 plan → 多轨道/跨会话工作按需 `mstar run init` / `track` 建 run → 实施与定向验证留下 bundle / task 报告 → 主 plan 写 durable summary 与 front matter `status` → 确认 findings 经 `mstar issue add` 捕获（复发 `mstar issue occurrence`）→ 合并后按 `references/plan-files-and-reports.md` § Run Close Out 执行 `mstar run archive` 收口。

## Decision Rules
- `severity` 只用 `critical | high | medium | low | nit`；未解决 `critical` 阻止 `Approve`；cleanup 默认 `allow-residual`，`zero-residual` 需显式 opt-in → **`references/severity-and-findings.md`**。
- **文件与公共动词是权威**：plan `status` 只写 front matter，run 状态只经 `mstar run` 写入 `ledger.json`；issue 捕获/关闭只走 `mstar issue` 动词，叶席位与 `drt` 只回证据不写 issue。

> **Engine check:** `mstar status snapshot`（只读 run 摘要）；`mstar issue tech-debt`（只读 open-issue rollup）；`mstar worktree verify --entry --run <id>`（或 `<plan-id> --run <id>`；`--l2 --tracks <json>` 为独立模式，不与 `--run`/`--plan` 组合）；`mstar run status --run <id>`。任一 `fail`/`refused` 不得继续，先修复再重跑。Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Evidence
正确结果 = 可复核产物链：`{PLAN_DIR}` 主 plan（front matter `status` + durable gate summary）+ 审查 bundle 落盘（`{SDD_DIR}/review/`，临时证据）+ 可选 `{RUNS_DIR}/<id>/ledger.{json,md}`（`mstar run status` 可读）+ issue 生命周期（`mstar issue list` / `mstar issue tech-debt` 可复核）。拒绝「仅对话声称」。

## References
- `references/plan-files-and-reports.md` — 命名 plan / review bundle、写 durable summary、勾选任务、标 Done 或执行 `Run Close Out`（`mstar run archive` → 投影对齐 → 清理交接）时打开
- `references/severity-and-findings.md` — 判 severity、映射报告段落/跨链标签、选 findings cleanup 模式、捕获/关联/关闭 issue 或读 tech-debt rollup 时打开
- `references/knowledge-and-designs.md` — 落盘/定位过程产物、判断过程产物与四层语料边界时打开
- `references/plan-quality-bar.md` — 锁 plan 前核查自包含上下文、AC trace、验证门禁、STOP 条件、任务切分与 run 生命周期归属时打开
- `templates/plan.main.md` — 起草主 plan 时复制（索引见 `templates/README.md`）
