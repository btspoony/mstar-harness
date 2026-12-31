# Phase 3: iteration-close（收口迭代）
> Loaded by `mstar-iteration` on **close**. Read `mstar-harness-core` first。
全部 plan `Done` 后，PM 在 detached delivery checkout 执行，HEAD 与当前 landed predecessor 对齐。Close 产物随非空 close-delta layer PR 合入 target；无 delta 不建空提交、不开 PR。
**Close Done 定义**：§3.1→§3.5 完成；compass 写 `status: completed` + `end_date`；新增 specs/ADR 已 tracked 落盘。
## 3.0 Phase boundary（HARD）
- Phase 3 是 iteration 级收口，不是 plan 子任务；final plan 结论仅作输入。
- 打印 checklist 并写入产物才算执行 gate。仅有 specs/ADR 摘要或「全部 plan 完成」不算 Phase 3。
## 3.0.5 Compass shape normalization
进入 §3.1 前最小补齐 frontmatter、`## Decisions`、`## Open Questions`、`## Roadmap Position`、`## Quality Gate Summary`、`## Corpus Promotion Summary`、`## Iteration Retrospective (minimal)`、`## PR stack`。按真实 refs/PR 重建记录，不改无关内容。
## 3.1 Close entry checklist（HARD GATE）
硬阻断仅：安全/合并/存储完整性、盲包污染、显式未处置 Steering Memo。文档/compound 缺口如实披露并修正，不伪造完成。
- [ ] 所有登记 plan 均为 `Done`，compass `## Plans` 已同步
- [ ] 每个 track 已有 `mstar run land` 的 landed evidence；pending publication 已对账
- [ ] open findings 已捕获为 plan-linked issues；`allow-residual` 保留已披露非阻断项，`zero-residual` 仅 blocker-defer + tracked follow-up
- [ ] 每个 plan 的 compound disposition 已记入 `## Review Gate Summary`
- [ ] 迭代 `## Acceptance Criteria` 已达成或显式豁免（附原因）
- [ ] compass shape 完整；§3.2–§3.4 产物已准备
## 3.2 Corpus promotion（specs / ADR）
- 在 delivery checkout 写 tracked `{SPECS_DIR}/` 与 `{ADR_DIR}/`；不提交到主 checkout。
- specs：满足准入的已审 package specs 结构化重写，补 `Promoted to:`，更新 plan `primary_spec`/`spec_refs` 与 compass 引用。
- ADR：按 `mstar-doc-corpus/references/adr.md` 判断；漏记补到 `{ADR_DIR}/implemented/<class>/`，无则 `N/A`。
- knowledge capture 已在各 plan `Done` 后完成；close 不重复盘点。
## 3.3 Roadmap and planboard
1. 更新 compass `## Roadmap Position` 的 next iteration 内容、触发条件与 owner。
2. `mstar planboard show` 后编辑 `{HARNESS_DIR}/planboard.md`：清 stale/missing；overdue 先捕获 issue 或删除；候选转捕获时在 `## Captured` 记 id 与排序理由。
3. `{DECISIONS_DIR}` 存在时运行只读 `mstar audit health` 与 `mstar audit drift --include-decisions`，将可执行的健康度/覆盖建议按需经 `mstar planboard add "<text>" --evidence <token>` 提报；重大架构决策或子系统目标变化时更新对应文件并 bump `sync_commit`（`mstar lint --type decisions` 校验）。
4. 读取每个受影响 app 的 `.agents/skills/verify-<app>/SKILL.md` 与 `features/README.md`；covered paths 变化时更新旅程/fixture 并 bump `sync_commit`，运行 `mstar verify doctor --app <app>`。将 `ADR:` / Spec / Knowledge / doctor 结果写入 close-delta PR 的 `## Close-out (OD-004)`。
## 3.4 标记迭代完成
1. compass frontmatter 写 `status: completed` 与 `end_date: YYYY-MM-DD`。
2. 填 `## Quality Gate Summary`：每个 plan 的验证结论、激活时的 PM Acceptance、residual issue id/severity/owner/blocker-defer；无则 `N/A — none open`。
3. 填 `## Corpus Promotion Summary` 与 `## Iteration Retrospective (minimal)`；README 保持散文，不维护登记表。
## 3.5 Close exit checklist + commit
**Precondition**：§3.1 已打印且硬边界通过，§3.4 已写。提交前核对：
- [ ] delivery checkout detached、干净、HEAD 等于当前 landed predecessor
- [ ] target 与 ledger/compass 一致；`mstar worktree verify --run <id> --entry` 通过
- [ ] §3.2 specs/ADR 提升与 compound disposition 已记录
- [ ] roadmap/planboard 已更新
- [ ] frontmatter `completed` + `end_date`，摘要与 residual 披露完整
在 delivery checkout 用已配置 Git 身份提交；缺失即 Blocked。`git add` 只包含本迭代 package、README、specs/ADR 与实际更新的决策语料（若有）。
- **有 tracked delta**：按 owner group 分组提交；每组按 `references/pr-stack.md`「Sizing」「Opening」量测、build/final-tree 检查并写 `PR stack`，再开 close-delta layer PR。首个 close PR 以 target 为 base，后续以 live predecessor 为 base；只允许 docs/specs/knowledge/ADR 等 close 产物，产品/测试变化即 STOP。
- **无 tracked delta**：封存 checklist；不建 successor、不 push、不开 PR。
- close-delta 仍须逐 PR 过 merge-ready、thread gate 与 merge authorization；merge 后执行 `mstar run land --run <id> --track <close-track>`。
整链证明 → `references/pr-stack.md`「Whole-chain proof and close」。全部证明通过后进入 Run Close Out：按 `mstar-artifacts/references/plan-files-and-reports.md` § Run Close Out 运行 `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>`，对齐 roadmap/milestone 记录并交接清理。
