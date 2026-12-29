# Worktree / branch cleanup（merge 后回收）

> **Load when:** running or interpreting `mstar worktree verify`, planning Phase-2 same-round or Workflow Close Out recovery, or deciding Done-child eligibility while a parent lifecycle is still active.

> **Owner:** sole cleanup contract body; `mstar-iteration` call sites only point here.

生命周期末端的物理回收（feature/delivery worktree、本地/远端分支删除）的 ownership 与守卫规则**只在本节**；两条时序车道的 call site（Phase-2 同轮 / Workflow Close Out 收尾）只引用本节，不复制规则。命令（**dry-run 默认**；无 fetch / prune / 任何写入）：

```text
mstar worktree verify --workflow <id> [--harness <path>] [--apply] [--remote] [--worktree <path>] [--all-workflows] [--verbose]
```
## Checkout lifecycle inventory
| Kind | Creator | Recorded owner | Phase trigger | Lifetime | Recovery |
|------|---------|----------------|---------------|----------|----------|
| **source**（per-plan feature worktree） | PM 在可写派发前 `git worktree add -b <working_branch> <path>`（L1/L2，见 `SKILL.md`） | 行 `metadata.worktree_path` + `metadata.working_branch` | Phase 2 可写派发 | 到该行 `Done`；同轮由 `mstar worktree verify` 回收（时序车道 1） | 先 dry-run；非 Done 行 / checked-out 分支 / 无 merge 证据都拒绝，属正确行为；归属只来自记录行与源元数据 |
| **review** | `mstar review prepare`（`setupReviewWorktree`）建 linked checkout，再由 `mstar worktree verify --purpose review` 记录 | workflow `operation_checkouts[]`（`purpose: review`） | 流程约定（QC 派发前；engine 只固定 purpose 枚举，不校验登记时点） | `active` 直到 `--status released` | 同 verb 带 `--purpose` 重记录即 reactivate，`--status released --purpose <recorded-purpose> --reason <text>` 释放；active 记录与移动后的 residue 都由 cleanup 保留 |
| **final-tree** | `mstar worktree verify --delivery-check <json>`（engine `deliveryTreeCheck`）：临时目录 `mkdtemp` + `git worktree add --detach <final-head>` | **无记录**——临时 helper | layer 发布门：建/推进 layer ref 前的最终 PR 树 install/build/test | 单次检查，结束即移除 | 探测失败时保留 checkout，violation 给出 inspect → `git worktree remove --force` → 删临时目录；这是该检查自身的恢复口径，不是本节的删除契约 |
| **fix** | `mstar worktree verify --purpose review-fix` | `operation_checkouts[]`（`review-fix`） | 流程约定（修复检出建立时；engine 不校验时点） | 同 review | 同 review |
| **propagation** | `mstar worktree verify --purpose propagation` | `operation_checkouts[]`（`propagation`） | delivery line 更新向上层传播：每个受影响上层恰好一个 pusher，在该 PR 的 push cadence 下用隔离 checkout | 同 review | 同 review |
| **delivery** | Phase 2 入口在记录的 delivery line 上 `git worktree add --detach`，再由 `mstar worktree verify --delivery` 记录 | workflow `delivery_worktree_path`（detached 于 `delivery.head_ref` / `delivery.base_sha` / `branch.base`） | Phase 2 入口 | 贯穿 Phase 2 合并与 Phase 3 收口，直到 terminal close **且** merge 已证明后由 Workflow Close Out 回收（时序车道 2） | 重记录要求仍 detached 于记录的 delivery line；非终结 workflow 的 delivery checkout 跨**所有** lifecycle 受保护，不得靠推进/终结父 lifecycle 绕过 |
| **close** | **无独立检出**：Phase 3 在 delivery worktree 内运行，产物 commit 到 delivery 线 | 复用 delivery 记录 | 全部 plan `Done` 后的 Phase 3 入口 | 同 delivery checkout，直到 terminal close | close-state 只查本地 state：`mstar run status --iteration <id> [--target <branch>] [--delivery-head <ref>]`（不验证 merged、不检查物理清理）；失败按报告修复后重跑 |
| **validation** | `mgr` / sidecar lead 为 async shadow-verification sidecar 自持：`git worktree add --detach ../<repo>.worktrees/val-<workflow-id>-<base 或 cpK> <base_sha 或 cp_sha>`（无 branch ref，不回调 Primary PM 登记） | session-held 如 final-tree，记录于 `manifest.json`（`mgr` 不持 coordinator seat） | shadow 捕获前由 `mgr` 自行建立 | 单次 Base/CP 捕获完成并停止 server/temp state 后由 `mgr` 释放/移除；仅显式 Owner 要求才 keep-live | 停服务后普通 `git worktree remove <path>`（永不 force）；收尾孤儿检查确认 `git worktree list --porcelain` 无 `val-<workflow-id>-*` 且 manifest 状态均为 removed；契约 → `mstar-verification/references/shared/async-sidecar.md` § Shadow worktree and evidence |

`mstar worktree verify` 的 operation purpose 枚举固定为 `review | review-fix | propagation | validation`；`validation` 是调用方自持的校验检出，与 final-tree 检查不是同一件事（后者不落记录）。**K/P/R（职责映射，不是新分支前缀；本仓库没有也不得引入 `K/…`、`P/…`、`R/…` ref）：K = Keep** —— 稳定 control/baseline，主 worktree 与其 `main_worktree_branch`，从不切换、永不回收（main worktree 与 default/`branch.base` ref 恒 keep）；**P = Plan** —— 活跃实现，某 plan 的 source 检出与其 `working_branch`（行 `metadata`），行 `Done` 后同轮回收，非 Done 行跨 lifecycle 受保护；**R = Review** —— 已接受/待接受的 layer ref `iteration-stack/<workflow-id>/sNN`（ref 名自带 owner，无 `planId`），merge 证据对 `branch.target` 评估，只在 terminal close 后并与 compass `PR stack` 行核对过 ref 与 head 才回收。review / fix / propagation / delivery 检出不参与该分类，按 checkout 记录释放与保留，不获得任何 ref 级豁免。

- dry-run 逐候选打印 `verdict | kind | ref | reason` 后结束；`--apply` 只执行当前 `remove` 行——apply 的 `decisions` 串连各 pass 的重规划行，同一 ref 以最后一行为准（被删的 ref 终行必是 `remove`）。Exit：0 = 合法 dry-run / eligible 移除全部成功；1 = 探测/变更失败；2 = usage。失败行**永不扩大范围**；受保护/拒绝行保持可见。
- **候选范围（默认 scoped）**：默认候选只来自**选中 workflow 的记录归属**（ACTIVE：store 执行行元数据；或已验证的 `--worktree` 断言）；`--all-workflows` 恢复**全量扫**（含未记录 ref 与所有 workflow 的候选）。`--worktree <path>` 可重复：既收窄 worktree 候选集，也是**操作者所有权断言**——必须匹配记录的生命周期分支与同仓 checkout 身份，不能认领其他 lifecycle 的 worktree；带 `--worktree` 时本地分支候选进一步收窄到与保留断言 owner 精确同属的分支（无命中的断言 owner ⇒ 无分支候选，**没有**全量回退；missing / 越界的断言路径只产出一条 note，不构造目标）。
- `--remote` 只决定是否纳入 `origin/*` 删除候选；**本地**合并证据（`git branch --merged <base>` 成员资格）**无论是否 `--remote` 都会无条件收集**，**远端** integration 证据仅在使用 `--remote` 时收集。本地分支 squash PR 证明：无 ancestor 且非 open-PR base 的候选，GitHub origin 按 base（iteration `delivery.head_ref`，否则 `branch.target`）探测 `gh pr list --repo <slug> --state merged --head <branch> --base <base> --limit 100`，仅匹配精确 `{branch, tip, base}`+`prMerged: true`；移动/缺失/不匹配/失败/不可解析/达上限 fail closed。证据探测**有界**：base 解析一次、每个去重 base OID 至多一组 membership sweep + pass 内不可变备忘录，`--verbose` 追加逐对 ancestry 诊断（不改变候选与判定）。
- **信任模型**：`--harness <path>` 为操作者提供且受信——dry-run 与 `--apply` 的全部状态事实（lease、行归属元数据、protected 锚点）均读自该目录的 `store.db`。
- **来源选择（ACTIVE 权威）**：状态事实来自**一次**权威读（`readExecutionCleanupState(context, workflowId)`）——它独立于 registry 成员资格寻址被选 workflow（terminal / 已 unregister 后仍可寻址），并返回**完整保护清单**（全部 retained sibling 的 lease / 行归属 / protected 锚点）。retired/缺失的 JSON 不参与、也不被修复；权威损坏（保护行不可解析）**fail-closed 拒绝**整次读，绝不静默丢弃 sibling 保护。

**Ownership (never infer from names):** use retained row `metadata.working_branch`/`metadata.worktree_path`, track Assignments, valid Done completion source branch/path or a verified explicit `--worktree` assertion. **One scoped exception:** the engine-defined namespace `iteration-stack/<workflow-id>/sNN` names its owning workflow inside the ref itself — a layer ref attributes to that workflow alone, carries no `planId`, and evaluates merged evidence against `branch.target`; every other ref is still attributed only from recorded rows and never from its name. Paths compare canonically; missing/ambiguous/foreign claims refuse. Direct complete persists source metadata with Done in the same transaction; cleanup never repairs state, advances rows or requires a deleted transfer state. Historical evidence may protect resources without authorizing deletion.

**Open-PR-base refusal:** while any layer ref is a cleanup candidate, one `gh pr list --repo <origin host/owner/name> --state open` probe lists every open PR against the repository `git remote get-url origin` resolves to — the origin's host included, so a GitHub Enterprise origin never probes github.com. Each destructive pass after a layer candidate re-plans and re-obtains the list — nothing carried, so a failure refuses only that pass's layer refs; layer refs stay candidates until the final wave, and the probe still spawns in passes with none because the post-deferred re-plan reaches freed branches an open PR can base on. A branch candidate that is another open PR's base refuses with `cleanup.refuse.open-pr-base`; an unverifiable, unparsable, unresolvable or capped probe fails closed with the same refusal on the probed layer refs only — an ordinary candidate the probe covers but could not verify still plans by its other evidence. A probe that cannot start because `gh` is missing reports the launch failure as a `probeNotes` diagnostic ("`gh` was not found on PATH … install the GitHub CLI or put it on PATH, then rerun") so a missing tool is not mistaken for an open PR. No layer-ref candidate anywhere in the invocation ⇒ the probe never spawns.

**Refusals:** active workflow delivery merge exclusion remains protected across known workflows; any checked-out branch, foreign/ambiguous ownership, dirty/locked checkout, protected anchors, open-PR bases or nonterminal rows refuse removal. A local branch without ancestor membership or exact `{branch, tip, base}`+`prMerged: true` proof refuses as unmerged; moved/missing/unverified proof never matches. No names/age/labels bypass these guards.

**Cleanliness（owner 可见的删除后果）**：普通 `git status --porcelain` 将 tracked 修改与非 ignored 的 untracked 文件视作 dirty，仍拒绝移除；仅有 ignored 内容不再阻塞 eligible worktree 移除。`--apply` 移除该 worktree 时其中 ignored 内容也会被删除，Git 不为其提供恢复保障；owner 在执行前须确认该后果。status 探测失败仍使命令中止（exit 1），不得当作 clean；dirty / locked refusal 与**永不 force** 保持不变。

**Done child ≠ active parent**：已 merge 的 Done plan/track 行**即使父迭代仍在运行也 eligible**（时序车道 1）——不存在「父必须终结」的一刀切；反之，非终结的交付 checkout 与非 Done 行跨**所有** lifecycle 受保护。standalone plan 即整个 lifecycle：以 `branch.target` 为证据 base，且**先 terminal close** 才清理。

**顺序（--apply；worktree 移除 ≠ 分支删除）**：普通 `git worktree remove`（**永不 force**）移除 eligible attached worktree → **重新探测 + 重新规划** → 删除**现已**未检出的分支（先 `git branch -d`，**永不 `-D`**；失败且精确 `{branch, tip, base}`+`prMerged: true` 时立即重读 `git worktree list --porcelain`（检出或不可读即拒绝保留），否则 expected-OID `git update-ref -d refs/heads/<branch> <tip>`（ref 移动拒绝））→ 远端 expected-OID compare-and-delete（`git push --force-with-lease=refs/heads/<branch>:<observed-oid> origin :refs/heads/<branch>`；ref 已移动 → 命令以 `worktree.cleanup.refused`（exit 1）失败并保留分支，**不**自动用新 OID 重试）。某分支删除证据 base（`branch.target` 同名 checkout）的 eligible worktree **推迟**到最后一个分支 wave 后移除（`-d` merged-into-HEAD 所需）；其移除后再**一次**重新探测 + 重新规划，仅执行新 `remove` 行——deferred worktree 的分支此前因 checked-out 被拒，新规划仍非 `remove`（open PR base / unmerged / foreign 等）即保留并以终行如实报告，**绝不**绕过规划器试删。dry-run 打印 worktree `remove` + 其分支 `refuse(checked-out)` 合法。**禁止**全局 `git worktree prune`；Git 调用默认在 main worktree root，`git branch -d` 在该分支证据 base 的检出处执行——任何 Git 调用**永不位于移除候选内**。

**Cleanup/close never releases write exclusion:** ordinary direct complete releases applicable exclusion with verified Done; retained row source metadata/track Assignments preserve ownership afterward. A protected resource is not made eligible through state edits or takeover.

## Public calls（记录 / 释放 / 保留 / 回收）
记录与释放的唯一公开 verb 是 `mstar worktree verify`：它只读命名 checkout 的 Git facts（从不 `git worktree add`、从不删除），`--delivery` 与 `--purpose <review|review-fix|propagation|validation>` 恰选其一——**每次调用都是**，含 release 与 reactivate（`--purpose` 每次都必填：没有按记录推断 purpose 的捷径），`--status <active|released>` 只属于 operation 模式：

```text
mstar worktree verify --workflow <id> --path <path> --reason <text> (--delivery | --purpose <purpose> [--status <active|released>])
mstar worktree verify --workflow <id> --path <path> --purpose <purpose> --status released --reason <text>
mstar run init --workflow <id> --plan <id> (--protect-worktree-path | --unprotect-worktree-path) <absolute-path>
```

同一 path 重记录是刷新（reactivate）、不复制；释放同样要标 `--purpose`，与记录时同一个 purpose。keep-claim 的两个 flag 只由 `plan prepare` 消费，且各自单独成一次 prepare 调用，不与 `--worktree-path` / `--working-branch` / `--findings-cleanup` 同调；回收仍是本节开头的 `mstar worktree verify`（dry-run 默认）。

**Recorded-checkout retention（rule 4）**：path 的**当前** operation 记录决定保留——可修订的 row protection（`metadata.cleanup_protective_worktree_paths`，仅其所属 workflow 仍可修订时）优先，其次任一 `active` 记录，再次「released 但 checkout 已移动」；三者各自先于 ownership 判定，码分别为 `cleanup.refuse.protective-path` / `cleanup.refuse.operation-active` / `cleanup.refuse.operation-changed`。只有全部 active 记录或 `recorded_at` 最大的 released 队列（同时间戳算一个队列）参与；更老的 released 记录是被取代的历史，既不拥有也不保留该 checkout。

**Normal-loop checkpoints**：source 首次可写派发前 `plan prepare --worktree-path/--working-branch` 记上行元数据 → 建立 review / fix / propagation 检出后即 `worktree register --purpose …`（登记时点是流程约定，engine 不校验） → Phase 2 入口 `worktree register --delivery` → delivery merge 成功且行 Done 的同一轮 dry-run cleanup（lane 1，默认不带 `--remote`）→ terminal close + 证成 merge 后 Close Out 先 dry-run 再 `--apply`（lane 2）。任一步 dry-run 对已知受保护目标出现 `remove` → STOP。

**Retraction / resume（按码取恢复，皆以重跑 cleanup 收尾）**：`protective-path` → `plan prepare --unprotect-worktree-path`（重复即已满足）；`operation-active` → 以同一 verb `--purpose <recorded-purpose> --status released --reason <text>` 释放，holder 为 `stopped`/`failed` 时先 `workflow resume --workflow <id> --reason <text>`，`completed` 永不重开（其 terminal 行 discard 只是清理，不是回收手段）；`operation-changed` → 同一 verb 先 `--purpose <recorded-purpose> --status active` 再 `--purpose <recorded-purpose> --status released`；若 reactivate 被未完成 plan 的分支 claim 拒绝，就把 checkout 恢复到记录的 branch 与 tip（`git -C <path> checkout <branch>`，claim 只在 live branch 与 tip 同时匹配时清除；记录为 detached head 的用 `checkout --detach <head>` 还原），不做 lifecycle 写入。

**Five limits**：释放只清除**自己 workflow** 的 non-terminal 障碍，不动任何 sibling、行级或 delivery claim；独立 protective path 永远优先，释放不清除它；released 豁免只作用于 **worktree** 候选——本地/远端分支候选从不读 operation 记录，不获得任何豁免；目录已不存在的 release 是对已记录 head/branch 的**断言**，不是新的身份证明；`recorded_at` 是**最后一次变更**时间，不是 claim 开始时间。

**两条时序车道（唯一合法时机）**：

1. **Phase-2 同轮**（per-plan）：delivery merge 成功的**同一轮**回收该 Done plan/track 的 feature worktree + 已合并分支（call site → `mstar-iteration` `mstar-iteration/references/phase-2-worktree-lease.md`「Same-round plan cleanup」）。
2. **Workflow Close Out 收尾**（交付面）：只在 valid terminal close（`mstar-artifacts/references/workflow-close.md`「Terminal write」→「Unregister」→「Projection reconciliation」完成）+ PR **proved merge** 之后回收 delivery worktree / 分支 / 远端残留（call site →「Cleanup handoff」）。close-state probe 只查本地 state，**不**验证 merged、**不**检查物理清理是否完成。

> **Engine check:** dry-run 即机器检查 —— `mstar worktree verify --workflow <id>`（engine `planWorktreeCleanup`）对当前 facts 输出 remove/keep/refuse 计划，每行带稳定 `cleanup.*` 码。若已知受保护目标（active lease / 非 Done / 非终结 owner）出现 `remove` → STOP：守卫有错，**任何 `--apply` 前先修**。On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
