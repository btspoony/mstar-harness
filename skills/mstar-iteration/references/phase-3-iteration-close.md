# Phase 3: iteration-close（收口迭代）

> Loaded by `mstar-iteration` SKILL.md when entering Phase 3. **Read `mstar-harness-core` first.**

PM 在全部 plan `Done` 后于 **delivery worktree**（`delivery_worktree_path`，detached，HEAD 等于 `delivery.head_ref`）执行；产出提交到 delivery 线（新建/推进 `iteration-stack/<workflow-id>/sNN`）并随 close-delta layer PR 合入 `branch.target`。

**Close Done 定义**：§3.1→§3.5 完成；compass frontmatter 标 `status: completed` + `end_date`；新增 specs/ADR 以 tracked 落盘。

## 3.0 Phase boundary（HARD）

- Phase 3 是 iteration 级收口，不是 plan 子任务；final plan 结论仅作输入，不替代 §3.1→§3.5。
- 打印 checklist 并写入产物，才算执行 gate。

## 3.0.5 Compass shape normalization

进入 §3.1 前补齐缺失结构（PM 最小规范化，不改无关内容）：YAML frontmatter（`iteration_id`/`start_date`/`status`）、`## Decisions`/`## Open Questions`、`## Roadmap Position`、`## Quality Gate Summary`、`## Corpus Promotion Summary`、`## Iteration Retrospective (minimal)`、`## PR stack`（按实际 refs/PR 重建 → `pr-stack.md`「Records」；表头容忍 `Plan` 与 `Accountable plan`）。最终只写 frontmatter `status: completed` + `end_date`。

## 3.1 Close entry checklist（HARD GATE）

仅三类 Red 硬阻断：安全/合并/存储完整性、明确盲包污染、显式打开未处置 Steering Memo；文档/compound 完整性未满足记 `recovery.warnings[]` 软着陆；打印后进入 §3.2：

- [ ] 全部登记 plan 在 ACTIVE `execution_plans` 为 `Done`（`mstar status validate` / `mstar plan status`）
- [ ] 各 plan 经 `mstar plan findings-cleanup <plan-id>` 按 mode 收口 store open issues（`allow-residual` 可保留已捕获非阻断；`zero-residual` 仅允 blocker-defer + Tracked Follow-up Gate；`mstar issue close|waive|duplicate|supersede`）
- [ ] compass `## Plans` 与当前权威执行行同步
- [ ] 每个 plan 的 compound disposition 已记在 `## Review Gate Summary`
- [ ] 迭代 `## Acceptance Criteria` 已达成或显式豁免（附原因）
- [ ] compass shape 已满足（frontmatter + `## Roadmap Position` + `## PR stack` + close 节）

## 3.2 Corpus promotion（specs / ADR）

本节做非 knowledge 语料提升（knowledge capture 已在各 plan `Done` 后由 `mstar-knowledge` 完成；契约 → `mstar-doc-corpus`）。

- **cwd / 写入面**：在 delivery worktree（detached，HEAD = `delivery.head_ref`）直写 tracked `{SPECS_DIR}/` 与 `{ADR_DIR}/`；不提交到主 checkout。
- **specs 提升**：满足 `{SPECS_DIR}` 准入的已审 package specs 由 PM 结构化重写落盘，补 `Promoted to:`、更新 plan `primary_spec`/`spec_refs` 与 compass 引用。
- **ADR 提升**：按 `mstar-doc-corpus/references/adr.md` § When a record is required；已有 `ADR:` 行的核对 freshness/supersession，漏记的补写到 `{ADR_DIR}/implemented/<class>/`；无则记 `N/A`。
- **记录面**：§3.4 填写 `## Corpus Promotion Summary`（篇数、跳过原因与各 plan compound disposition 指针；无提升也明写原因）。

## 3.3 记录 next iteration 投影候选

1. 更新 compass `## Roadmap Position`：记 milestone 状态候选、issue 证据及 next iteration 内容/触发条件/owner（此处不写 `delivered`）。
2. 编辑 `{HARNESS_DIR}/planboard.md`：先跑 `mstar iteration planboard` 取漂移报告，再读正文删 `stale`/`missing` 行；每个 `overdue` 先 `mstar issue add` 捕获或删除再更新 `review_after`；候选转捕获时在 `## Captured` 记 `- <id> — <ordering reason>`（id 形态按 `.mstarc` `mode`）；未开工候选写 `- ? <candidate> — <evidence>`。
3. 交付投影（`delivered` 与 milestone 汇总）仅在整链证明后的 **Workflow Close Out**「Projection reconciliation」（`workflow-close.md`）写入，用 `mstar milestone list`/`status`/`update`（按 store revision）。
4. 若 `STRATEGY.md` 存在，重大架构决策可更新 `## Decision Log`。

收口时核对本地 gitignored per-edit attribution record 与已交付编辑/QC 引用（`mstar-artifacts/references/plan-files-and-reports.md` § Edit attribution）；漏记补修正时间并标注此前未观测，unknown 保持 `unknown`。

## 3.4 标记迭代完成

1. compass frontmatter 写 `status: completed` 与 `end_date: YYYY-MM-DD`。
2. `{ITERATION_DIR}/README.md` 保持纯散文，不维护登记行。
3. 填充 `## Quality Gate Summary`（含每个 plan open R#：id + severity + 跟踪位置 + blocker-defer；无则写 `N/A — none open`；unresolved `critical` 披露）、`## Corpus Promotion Summary` 与 `## Iteration Retrospective (minimal)`。

## 3.5 Close exit checklist + commit

**Precondition**：§3.1 Red 边界通过且清单已打印，§3.4 frontmatter 已写。打印清单后方可 `git commit`。close commit 后按三类分支处置：
- **A. 有 tracked 变更**：全部 code layer PR MERGED on `branch.target` 并 fetch 后，建 successor layer ref 与 close-delta PR，走 `pr-delivery.md` 与 `pr-stack.md`「Landing」至整链合并。
- **B. 无 tracked 变更但需记同树 close successor**：新建同树 successor commit（`git commit --allow-empty`）与 layer ref，按下方记录 `delivery_close`（不 push、不开 PR，不做 sizing/build probe）。
- **C. 两者皆无**：不建 ref、不开 PR，封存预期清单。

- **终端 close 证明路线**：(a) tip 为 target ancestor；(b) target first-parent 上 fork 之后有非 merge 提交携带 tip 精确树；(c) tip 树等于当前 target 且 target 为 tip ancestor；(d) target 严格包含 accepted 快照且 tip 携带该快照。b/c/d 同时要求 `delivery.base_sha`（或 `branch.base`）至 accepted 的路径在 target tip 上 blob/mode 一致、删除路径缺失。
- **Squash-friendly `workflow close`**：PR 以 squash 或 post-`plan done` fix commit 落地导致本地 layer ref 证明不匹配时，不因 `PHASE6_DELIVERY_MERGE_UNPROVEN` 硬拒绝——记录 `recovery.warnings[]`（`code: "delivery.merge-unverified-locally"`，点名目标分支与观察到的 HEAD SHA）后软着陆；本地证明成功时正常记录。未处置 open Steering Memo 仍是 Red 硬停止。
- 整链证明 → `pr-stack.md`「Whole-chain proof and close」；收尾 → `workflow-close.md`。

- [ ] §3.1 清单已打印，Red 边界已满足
- [ ] §3.2 specs/ADR 提升与盘点完成，compound disposition 已记录
- [ ] §3.3 `## Roadmap Position` 与 planboard 已更新；未提前写 `delivered` 或更新 milestone 汇总
- [ ] §3.4 frontmatter `completed` + `end_date`，三大 Summary（含 open R# 披露）已填
- [ ] delivery worktree HEAD 等于 `<delivery-head-commit>`（`delivery.head_ref` / `delivery.base_sha` / 注册 `branch.base`）
- [ ] 整链 target 等于已记录的 `branch.target`（非默认 `main`）

### Detached-delivery HEAD 校验与恢复（提交前）

在主 checkout 提交会让 promoted specs/ADR 脱离交付线 PR。`git add` 前先在 `delivery_worktree_path` 核验：

1. 解析 `<delivery-head-commit>`：`delivery.head_ref^{commit}` → `delivery.base_sha` → 注册 `branch.base` commit（仍缺则 STOP 按受守卫入口补齐）。声明了 `delivery.base_sha` 时它为权威 pinned base：不可解析则失败，不静默回退到移动后的 `branch.base`。
2. 核对 `git -C <delivery-worktree-path> rev-parse HEAD === <delivery-head-commit>`（工作树此时预期含 §3.2–§3.4 未提交改动）。engine 可用时先跑 `mstar iteration next --iteration <id> --delivery-head <delivery.head_ref> --target <target_branch>`，确认无 `EXIT_DELIVERY_HEAD_MISMATCH` / `EXIT_PR_BASE_MISMATCH`。
3. mismatch 时不提交：先在 clean checkout `git checkout --detach '<delivery-head-commit>'` 对齐，再重做写入并重跑 checklist。

在 `delivery_worktree_path` 用已配置 git 身份提交（缺失则 Blocked，不编造或覆盖 → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes)）：

```bash
git rev-parse HEAD   # must equal <delivery-head-commit>
git add {ITERATION_DIR}/<id>/ {ITERATION_DIR}/README.md {SPECS_DIR}/ {ADR_DIR}/
git add STRATEGY.md   # only if updated in §3.3
# ONE outcome: A tracked delta · B empty close successor · C neither.
git commit -m "chore(iteration): close <iteration-id> — specs/ADR promotion"   # A only
git status --porcelain   # B guard: must be empty
git commit --allow-empty -m "chore(iteration): close <iteration-id> — same-tree close successor"   # B only
```

per-plan knowledge compound 随各 plan layer ref 提交，不重复。promoted 语料过大时按 owner group 分组 commit。

### Sizing、证据与发布门禁

- **非空 close-delta（A）**：按 `pr-stack.md`「Sizing」「Opening」量测过双门（`mstar worktree verify --delivery-check <json>` 与 build probe），写 `Build: pass (<command>)`，新建 successor layer ref（`git branch iteration-stack/<workflow-id>/sNN <result>`；不推进 accepted head）。
- **记录 `delivery_close`（A/B）**：发布前保持 detached clean、HEAD = `<result>`，写绝对路径 JSON `{"delivery_close":{"base_sha":"<accepted head tip>","result_sha":"<result>","layer_ref":"iteration-stack/<workflow-id>/sNN"}}`，运行 `mstar workflow evidence --workflow <id> --file <absolute-json>`。
- **发布 close-delta layer PR（A）**：首个 close-delta layer 以更新后的 `branch.target` 为 base，后续以 live predecessor 为 base；PR 前断言 diff 零产品/测试文件；随后走 `pr-delivery.md` → `pr-stack.md`「Landing」→「Whole-chain proof and close」。pending/red 或 build 失败阻断发布。
- **B** 不 push、不开 PR；**C** 不建 ref、不开 PR，封存清单供整链证明。
