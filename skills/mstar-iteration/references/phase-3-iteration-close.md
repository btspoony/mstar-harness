# Phase 3: iteration-close（收口迭代）

> Loaded by `mstar-iteration` SKILL.md when entering Phase 3. **Read `mstar-harness-core` first.** Phase 2 全部 plan `Done` 后按 **Phase transition gates** 进入本 Phase。

PM 在迭代内全部 plan Done 后执行。**本 Phase 在 delivery worktree（路径取 ACTIVE workflow 执行行的 `delivery_worktree_path`，detached，HEAD 为 `delivery.head_ref`）中运行**，产出物 commit 到 delivery 线（新建或推进 `iteration-stack/<workflow-id>/sNN`），随 close-delta layer PR 合入 workflow `branch.target`。入口：Phase 2 全部 plan `Done` 后按 **Phase transition gates** 进入。

**Close Done 定义**：§3.1→§3.5 完成；compass frontmatter `status: completed` + `end_date`；新增 specs/ADR 以 tracked 文件落盘（身份由路径与 frontmatter 决定，无登记步骤）。per-plan knowledge compound 已在各 plan `Done` 后完成，不替代 iteration-close。

## 3.0 Phase boundary（HARD）

- Phase 3 是 iteration 级收口，不是任一 plan 的子任务。
- final plan closure、plan notes、plan compaction 可作为输入，但不能替代 §3.1→§3.5。
- 读过 `mstar-iteration` / `mstar-doc-corpus` 不等于执行 gate；必须打印 checklist 并写入产物。

## 3.0.5 Compass shape normalization（legacy 漂移修复）

进入 §3.1 前，先确认 compass 具有 close 可写入的结构。若缺失，PM 在本 thread 做最小规范化，不委派、不重写无关内容。

| 检查 | 缺则补齐 |
|------|----------|
| YAML frontmatter：`iteration_id`, `start_date`, `status` | 从文件名 / 正文提取；收口前 `status` 保持 `active` 或 `locked` |
| `## Decisions` / `## Open Questions`（模板中紧跟 `## Scope`） | 从 general context / 正文迁移为本节，无内容则按模板补节；行处置 → `phase-1-prepare.md` §1.3 |
| `## Roadmap Position` | 从 general context 迁移为本节 |
| `## Quality Gate Summary` | 按模板补占位，§3.4 填写 |
| `## Corpus Promotion Summary` | 按模板补占位，§3.4 填写 |
| `## Iteration Retrospective (minimal)` | 按模板补占位，§3.4 填写 |
| `## PR stack`（迭代交付必备；模板 → `iteration-compass-template.md`） | 按模板补节；已发布 layer 的行按实际 refs 与既有 PR 重建，不以标题或最新 PR 推断（`pr-stack.md`「Records」）；行内容由 primary coordinator 写入 |

正文 completion status 只能作为历史注释；最终状态必须写入 frontmatter `status: completed` + `end_date`。

## 3.1 Close entry checklist（HARD GATE）

**STOP**: 打印下方 checklist，且全部为 `[x]` 后，才可进入 §3.2 Corpus promotion。

- [ ] compass 登记的全部 plan 在 ACTIVE `execution_plans` 均为 `Done`（经 `mstar status validate` / `mstar plan status`）
- [ ] 各 plan 经 `mstar status findings-cleanup <plan-id>` 对 store linked open issues 按 Assignment mode 收口；`allow-residual` 下已捕获且披露的非阻断 issue 可保持 open，`zero-residual` 仅允许 blocker-defer + Durable Roadmap Gate；关闭经 `mstar issue close|waive|duplicate|supersede`，不改退役 project register；unresolved `critical` 阻断（规则 → `mstar-artifacts` Findings cleanup modes）
- [ ] compass `## Plans` 表状态与当前权威执行行同步
- [ ] 每个 plan 的 compound disposition（`created` / `updated` / reasoned `skipped`）已记录在该 plan 的 `## Review Gate Summary`（`Compound disposition`）
- [ ] 迭代 `## Acceptance Criteria` 已达成或显式豁免（compass 或对话记录原因）
- [ ] compass shape 已满足（frontmatter + `## Roadmap Position` + `## PR stack` + close 占位节）

PM **必须**在对话中打印本 checklist；不得默认同过。

## 3.2 Corpus promotion（specs / ADR）—— 迭代级核心收口

**本节只做非 knowledge 语料提升。** Knowledge capture 已在每个 plan `Done` 后完成（→ **`mstar-knowledge`**），此处不重复盘点 knowledge。执行契约 → **`mstar-doc-corpus`**（specs 骨架/准入、ADR 记录契约）。**调用面（cwd / 写入面 / 记录面）属本 Phase**：

- **cwd / 写入面**：在本 Phase 的 delivery worktree（`delivery_worktree_path`，detached，HEAD 为 `delivery.head_ref`）直写 tracked 的 `{SPECS_DIR}/` 与 `{ADR_DIR}/`；主 checkout（control root）只承载 gitignored 进程产物。这些写入随 §3.5 的 close commit 进入 close-delta layer（**禁止**在主 checkout commit，见 §3.5）。
- **specs 提升**：满足 `{SPECS_DIR}` 准入（已锁定、跨迭代成立、`primary_spec` / `spec_refs` 权威 —— `iteration-artifact-boundaries.md`「`{SPECS_DIR}/` 准入」）的已审 package specs，由 PM **结构化重写**（**非**整文件复制）写入上述 delivery worktree 的 tracked `{SPECS_DIR}/`；同时完成 `Promoted to:` 标注、受影响 plan `primary_spec` / `spec_refs` 与 compass 引用改指权威路径，以及正文来源引用（被提升的 package 路径）。
- **ADR 提升**：判据是 `mstar-doc-corpus/references/adr.md` § When a record is required，不以「是否跨迭代」收窄；各 plan 已在 `ADR:` 行记录（durable summary）的不重复写，只核对 freshness 与 supersession（`Supersedes:` / `Superseded-by:`），未记录的在此补写到 `{ADR_DIR}/implemented/<class>/`（tracked 文件即身份）。无则记 `N/A`。
- **记录面**：§3.4 填充 compass `## Corpus Promotion Summary`（specs/ADR 篇数、跳过及原因、各 plan compound disposition 指针）；每篇新 doc 以 tracked 文件落盘。**若无提升，仍须写明 `无 spec/ADR 提升` 及原因**，不得静默。

## 3.3 记录 next iteration 投影候选

1. 更新 compass **`## Roadmap Position`**（§3.0.5 已确保本节存在）：记录匹配 milestone 的状态候选及其关联 issue 证据，与 next iteration 即将开始的内容、触发条件和 owner；**不**在此写 `delivered`。compass 是执行叙事，不是项目目标权威。
2. **planboard 编辑取代旧的 roadmap 投影候选**：先 `mstar planboard check` 取漂移报告，再直接读 `{HARNESS_DIR}/planboard.md` 本身，然后按报告与正文编辑：
   - 删除全部 `stale` / `missing` 行；
   - **每一个** `overdue` 候选必须显式处置后才能重写 `review_after`：用 `mstar issue add` 捕获成 issue，或判定不再推进并删除该行。把 overdue 行原样留下、只把 `review_after` 往后推，等于把未处置的漂移藏到新期限之后，属未完成收口；
   - 捕获成功后的改写：**删除**原候选行（`## Candidates` 不接受 issue 行）；要保留指针就在 `## Captured` 下**新增**一行 `- <id> — <ordering reason>`，id 按 `.mstarc` 的 `mode` 取 `I-xxxxxx`（`local` / `mirror`）或 `mstar:issue:<uuid>`（`remote`）。详见 Phase 1 §1.1；
   - 本迭代未开工、仍需下一轮推进的候选写成 `- ? <candidate> — <evidence>` 行（evidence 是路径、ADR 名或 issue 指针）；
   - 最后重写 `review_after`。

   planboard 只存指针，不承载状态；next iteration 的内容、触发条件与 owner 仍写在 compass `## Roadmap Position`，不重复进 planboard。
3. **交付投影只在整链证明之后写一次**：`delivered` 标记与 milestone 状态汇总经 **`mstar-project-governance`** 的唯一读写/校验规则写入，执行点是 **Workflow Close Out** 的「Projection reconciliation」（`mstar-roles/references/project-manager/workflow-close.md`）——先用 `mstar milestone list` 读项目目标、按 built verb help 把匹配 milestone 的 ID 传给 `mstar milestone status` 读关联 issue 证据，再用 `mstar milestone update` 按观察到的 store revision 显式更新，交付前提与「绝不隐式关闭 issue」→ governance 规则。整链证明之前 milestone 保持其 pre-delivery 状态。
4. deferred-feature tracker 等历史文件若需保留只能是历史记录；不作为这轮 close 的项目内容读写面。若 `STRATEGY.md` 存在，重大架构决策可更新其 `## Decision Log`。

At close, review the local ignored per-edit attribution record for this iteration against delivered edits and plan-QC references (`mstar-artifacts/references/plan-files-and-reports.md` § Edit attribution). Record actual correction time for a missed row and disclose the unobserved prior edit; unknown model remains `unknown`. Do not paste real runtime provenance into tracked artifacts or turn this review into a machine completeness check.

## 3.4 标记迭代完成

1. compass **YAML frontmatter**：`status: completed`，`end_date: YYYY-MM-DD`（必须；见 §3.0.5）
2. `{ITERATION_DIR}/README.md` 仅散文，不维护迭代状态登记行；compass metadata 直接写 frontmatter
3. 填充 compass `## Quality Gate Summary`、`## Corpus Promotion Summary` 与 `## Iteration Retrospective (minimal)`（见模板）；`## Quality Gate Summary` 须含 residual 披露 —— 每个 plan 的 open R# 清单（id + severity + 跟踪位置 + blocker-defer 标记；无 open 时写 `N/A — none open`；unresolved `critical` 仍阻断完成）

## 3.5 Close exit checklist + commit

**Precondition**: §3.1 checklist `[x]`；§3.4 frontmatter `completed` + `end_date` 已写。

PM 打印 **iteration-close exit checklist**；全部为 `[x]` 后方可 `git commit`。close commit 之后按三种情形处理：**有 tracked 变更** → 在全部 code layer PR 已 MERGED on `branch.target` 并 `git fetch origin <target>` 后，按下方建 layer ref 与 close-delta layer PR，并走 `mstar-roles/references/project-manager/pr-delivery.md`「Publish the PR」→「Merge-ready checklist」→「Merge authorization」与 `mstar-iteration/references/pr-stack.md`「Landing」，直到整链合并；**无 tracked 变更但需记录同树 close successor** → 可独立于落地记录：创建一个不同于 accepted tip 的同树 successor commit（如 `git commit --allow-empty`）、建 successor layer ref 并记录 `delivery_close`（记录门槛只有 equal-base、ref、predecessor 与 containment，不看是否已落地），**不 push、不开 PR**，且不参与非空 publish sizing 与 build probe；终端 close 只认四条路线：(a) tip 是 target 的 ancestor（无树/fork 要求）；(b) target first-parent 上 fork 之后（含 fork 提交）有非 merge 提交携带 tip 的精确树；(c) tip 树等于当前 target 且 target 是 tip 的 ancestor；(d) target 严格包含 accepted 快照且 tip 携带该快照（普通 merge 落地，无需同树 successor）——b/c/d 还要求从 pinned `delivery.base_sha`（否则解析 `branch.base`；pin 不可解析或移动 ref 已被落地吞掉时直接拒绝）到 accepted 的范围每个变更路径在 target tip 上同 blob/mode、删除路径缺失，仅在未声明 pin 且 `branch.base` 无法解析时才回退 delivery fork 再 `accepted^..accepted`，无关 target 变更允许，否则拒绝；**既无 tracked 变更也无需记录 successor** → 不建 ref、不开 PR，封存预期清单。随后整链证明 → `mstar-iteration/references/pr-stack.md`「Whole-chain proof and close」（链未合并完则按该节回到「Landing」，不进入 close-out），最后 Workflow Close Out → `mstar-roles/references/project-manager/workflow-close.md`：

- [ ] §3.1 前置 gate 已打印并满足
- [ ] §3.2 specs/ADR promotion 完成；package specs 已盘点（提升 / 保留 / 跳过已记入 Summary）；新增 specs/ADR 均以 tracked 文件落盘（或记明无提升原因）；各 plan compound disposition 已记录
- [ ] §3.3 `## Roadmap Position` 已记录投影候选与 next iteration；STRATEGY 已按需更新；**未**写 `delivered`、**未**更新 milestone 汇总 —— 交付投影（`delivered`、milestone 汇总）留到整链证明之后的 **Workflow Close Out**「Projection reconciliation」（`mstar-roles/references/project-manager/workflow-close.md`）
- [ ] §3.4 frontmatter `status: completed` + `end_date`；Quality Gate Summary（含 open R# 披露：id + severity + 跟踪位置 + blocker-defer 标记；无 open 时 `N/A — none open`；unresolved `critical` 仍阻断）+ Corpus Promotion Summary + Retrospective 已填
- [ ] close 在记录的 delivery head ref 上执行：delivery worktree 的 HEAD 等于 `delivery.head_ref`（尚无 accepted layer 时为 `delivery.base_sha`，再无则为注册 base 的 commit），不另起分支
- [ ] 整链的 target 是记录在案的 `branch.target`（ACTIVE：执行行；与 compass 一致），不是未记录的 `main`

**Commit 前提（HARD — detached-delivery-anchored，防递交到主 checkout 驻留分支）**：§3.5 的 close commit **在 delivery worktree（`delivery_worktree_path`）中执行，**绝不**在主 checkout（control root）或任一 feature worktree 上执行**——`git commit` 落在该检出的 detached HEAD 上，随后由它创建或推进 layer ref。当该检出不在记录的 delivery head（或注册 base）上时，未经下述核对直接执行本配方，specs/ADR promotion 会把 tracked 的 `{SPECS_DIR}/`、`{ADR_DIR}/` 递交到一个与交付线无关的提交上，close 内容永远进不了该链的 PR。因此 **任何 `git add` 之前**必须先验 HEAD；mismatch → **STOP**（不得 commit、不得 push、不得「先提交后挪」），先把 delivery worktree 对齐到记录的 commit，再重做（见下）。

1. 解析 `<delivery-head-commit>`（提交 SHA）：`delivery.head_ref` 存在时先用 `git -C <delivery-worktree-path> rev-parse '<delivery.head_ref>^{commit}'` 解析为提交；否则取 `delivery.base_sha`（首次 `mstar worktree register` 从 checkout HEAD pin 下）；再无则用同一命令解析注册 `branch.base` 的提交。仍缺 → STOP 按受守卫入口补齐，不默认 `main`。
2. **先验后提交**（在执行 commit 的检出处，SHA 对 SHA）：`git -C <delivery-worktree-path> rev-parse HEAD` === `<delivery-head-commit>`。§3.2–§3.4 产生的 tracked close 产物本就应处于未提交状态等待本 commit，**不要求**此处工作树干净。engine 可用 → 在 add/commit **前**运行 `mstar iteration next --workflow <id> --compass <delivery-compass.md> --delivery-head <delivery.head_ref> --target <target_branch>` 并确认 exit 无 `EXIT_DELIVERY_HEAD_MISMATCH` / `EXIT_PR_BASE_MISMATCH`（Phase-3 窗口预期的其它 exit-1 除外，见 Phase transition gates 注）。
3. **mismatch 时**：不产生任何提交。tracked 子树（`{SPECS_DIR}/`、`{ADR_DIR}/`、迭代 package 中 tracked 部分）的写入本就落在 **delivery worktree**（§3.2 直写）；mismatch 时先在该 clean checkout 中 `git checkout --detach '<delivery-head-commit>'` 对齐，再重做这些写入，然后重跑本 checklist（进程产物 plans/iterations/status/sdd 为 gitignored 本地工件，经 control root 绝对路径读写，不受影响）。

**在 delivery worktree（`delivery_worktree_path`，detached 于 `<delivery-head-commit>`）中执行 —— never the primary checkout**。Close commit 仅用已配置身份；身份缺失或失败则 **Blocked**，不得编造或用 `-c` 覆盖身份 → `mstar-roles/references/_shared/leaf-executor-core.md`「Git NEVER (repo writes)」。

```bash
git rev-parse HEAD   # must print <delivery-head-commit> — mismatch → STOP, see above
git add {ITERATION_DIR}/<id>/ {ITERATION_DIR}/README.md {SPECS_DIR}/ {ADR_DIR}/
git add STRATEGY.md   # only if updated in §3.3 (tracked root file); skip line otherwise
# ONE outcome: A tracked delta → tracked commit only · B no tracked delta + same-tree successor to record → empty commit only · C nothing to record → neither commit.
git commit -m "chore(iteration): close <iteration-id> — specs/ADR promotion"   # A only
git status --porcelain   # B guard: must print nothing
git commit --allow-empty -m "chore(iteration): close <iteration-id> — same-tree close successor"   # B only
```

Staging 说明：`{SPECS_DIR}` 与 `{ADR_DIR}` 为解析后的实际语料目录（候选链见 `mstar-conventions`）；本轮更新过才加入。per-plan knowledge compound 的 tracked 写入已在各 plan `Done` 后提交到 delivery 线（各 plan 的 layer ref），本 commit 不重复提交。Milestone 与 issue 变更是 store 权威，不以 `git add` Markdown 文件代替。**Promoted corpus 过大时按 owner group 构建**：按 owner group 分组 stage 推广语料，每组各 commit 一次（上文 commit 步骤按组重复），使每组成为其 commit 上的独立 layer ref；其尺寸由下文单一 per-range sizing 步骤处理。close commit 之后只经 layer ref push 交付该内容（无独立 upstream 同步；push 门禁 → `mstar-roles/references/project-manager/pr-delivery.md`「Push cadence」）。

**逐 range sizing、证据与发布门禁（在任何 close layer push 与封存预期清单之前）**：按 `mstar-iteration/references/pr-stack.md`「Sizing」对全部 close range 做一次量测（size 档处置、评估记录与 owner 书面例外以该节为准）；非空 close-delta range 是 layer candidate，**先**按同节与「Opening」通过双门 —— close-commit 的最终 PR 树 install/build/test 检查（`mstar worktree verify --delivery-check <json>`）与 build probe —— 通过后才写 `Build: pass (<build command>)`、按「Layer」确定 accountable scope，并在 accepted head ref 之外创建一个**新的 successor** layer ref（`git branch iteration-stack/<workflow-id>/sNN <result>`，close delta 从不推进 accepted head ref）。**不产生非空发布 range、仅需记录同树 close successor 时不是 layer candidate**：不进行上述 sizing、双门与 build probe，只创建其 successor layer ref 并记录 `delivery_close`（不 push、不开 PR），**随后在发布之前**把该 delta 记为交付证据：delivery worktree 保持 detached 且 clean、HEAD 等于该 result，写一个绝对路径 JSON 文件（`{"delivery_close":{"base_sha":"<accepted head ref 的当前 tip>","result_sha":"<result>","layer_ref":"iteration-stack/<workflow-id>/sNN"}}`）并运行 `mstar workflow evidence --workflow <id> --file <absolute-json>`；多个 close layer 时逐个按顺序记录 successor 后再各自发布，使记录的 `delivery.head_ref` 始终指向最新 accepted close layer；range 为空时仍可发一个不同于 accepted tip、树相同的 successor commit 并按同一 `delivery_close` 形状记录（记录独立于落地，它不开 PR），终端 close 仍独立证明整链落地（(a) ancestor tip、无树/fork 要求；(b) target first-parent 上 fork 之后（含 fork 提交）的非 merge 提交携带 tip 精确树；(c) tip 树等于当前 target 且 target 是其 ancestor；(d) target 严格包含 accepted 快照且 tip 携带该快照——普通 merge-commit 落地即走 d，无需 squash 或同树 successor；b/c/d 要求从 pinned `delivery.base_sha`（否则解析 `branch.base`）到 accepted 的范围每个变更路径在 target tip 上同 blob/mode、删除路径缺失——已声明 pin 不可解析、或移动 ref 已含 accepted 时直接拒绝；仅在未声明 pin 且 `branch.base` 无法解析时才回退 delivery fork 再 `accepted^..accepted`）；pending 或 red boundary 与 build 失败同样阻断，不因 close 是收口而豁免。

记录之后按每个 close commit 对应的 successor layer ref 发布（只 push 与开 PR）：close 层见「Layer」的范围与拆分构造，由它的单一 pusher push 该 layer ref，并在 `pr-stack.md`「Whole-chain proof and close」的串行门禁满足后，按拆分开 PR：仅首个 close-delta layer 以更新后的 `branch.target` 为 base，其余后续 close-delta layer 以 live predecessor close layer 为 base（layer ref 是唯一的 PR head；开 PR 前断言 diff 零产品 / 测试文件），随后按 `mstar-roles/references/project-manager/pr-delivery.md`「Publish the PR」→「Merge-ready checklist」→「Merge authorization」与 `pr-stack.md`「Landing」推进到整链合并；whole-chain proof 在发布/landing 之后运行（`pr-stack.md`「Whole-chain proof and close」）。仅在完全没有 successor 需要记录（无 tracked 变更、也无同树 close successor）时不建 ref、不开 PR；需要记录同树 close successor 时仍须创建其 successor layer ref 并完成 `delivery_close` 记录（它不开 PR，也不参与非空 publish sizing 与 build probe），封存预期清单供整链证明使用。其余 layer 的 base 是它的 live predecessor，只有首个 open layer 才是当前权威 workflow `branch.target`（首个 close-delta 层在其串行门禁满足后即 merged prefix 后的首个 open layer；后续拆分层以 live predecessor close layer 为 base）；target 缺失时停止并按受守卫入口处理，不默认 `main`。
