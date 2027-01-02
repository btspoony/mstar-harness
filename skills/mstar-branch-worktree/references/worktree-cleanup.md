# Worktree / branch cleanup（merge 后回收）

> **Load when:** running or interpreting `mstar worktree verify`, planning Phase-2 same-round or Run Close Out recovery, or deciding landed-track cleanup eligibility while the parent run is still active.

> **Owner:** sole cleanup contract body; `mstar-iteration` call sites only point here.

生命周期末端的物理回收（feature/delivery worktree、本地/远端分支删除）的 ownership 与守卫规则**只在本节**；两条时序车道（Phase-2 同轮 / Run Close Out 收尾）只引用本节，不复制规则。物理回收由 PM/operator 执行普通 Git 删除命令；**默认 dry-run**（只列候选与判定，不 fetch、不 prune、不写任何文件/分支），人工核对 dry-run 计划后才进入 apply 阶段。`mstar worktree verify` 只读校验隔离与控制根洁净，不执行物理删除。

## Run ledger and verification commands

```text
mstar run init --id <run-id> [--base <ref>] [--target <branch>] [--mode single|multi|stack] [--plan <plan-id>]
mstar run track --run <id> --track <track-id> [--worktree <abs>] [--branch <branch>] [--status planned|active|blocked|landed]
mstar run status --run <id>
mstar run land --run <id> --track <track-id> [--merge-commit <sha>] [--target <branch>]
mstar run archive --run <id> --outcome <completed|stopped|failed> --reason <text>
mstar worktree verify --entry --run <id>
mstar worktree verify <plan-id> --run <id>
mstar worktree verify --control-clean
```

所有 run 状态事实来自文件原生 ledger：`{RUNS_DIR}/<run-id>/ledger.json`（人读副本 `ledger.md`；跨进程写互斥 `merge.lock`；`{RUNS_DIR}` 默认 `{HARNESS_DIR}/runs/`，`.mstarc` `runs_dir` 可覆盖）。`--run <id>` 选定当前 run；未 `--harness` 时从调用 checkout 解析控制 harness 根。

## Checkout lifecycle inventory

| Kind | Creator | Ownership record | Lifetime | Recovery / reclaim |
|------|---------|------------------|----------|--------------------|
| **source**（track feature worktree） | PM 在可写派发前 `git worktree add -b <branch> <path>`，随即 `mstar run track` | ledger `tracks[].worktree` + `tracks[].branch` + Assignment | 到该 track 经 `mstar run land` 证成 landed | 时序车道 1 同轮 dry-run → apply；未 landed / checked-out 他分支 / 无 merge 证据一律保留 |
| **host-managed**（isolated linked worktree） | 宿主在自管目录创建（`../<repo>.worktrees/` is the recommended default for self-created worktrees） | 宿主会话归属；Assignment / ledger 如适用 | 到提交完成 merge/landing（the primary checkout `main` remains the sole control-root SSOT） | 仅在提交合并后清理（deleted only after landing）；永不触碰 `main`，未 landing 前禁止永久删除 |
| **review / fix / propagation** | `mstar review prepare` 或 reviewer/fixer/pusher `git worktree add` | PM Task Board、Assignment 或 review report 路径记录 | 报告交付且所属 ref 已推送后 | 干净且未被引用时普通 `git worktree remove`；`mstar review prepare` 检出走 `mstar review cleanup` |
| **final-tree** | `mstar worktree verify --delivery-check <json>`（临时 `mkdtemp` + detached checkout；payload `{repo, head, testCommand, timeoutMs?}`，与其他模式互斥） | **无 ledger 记录**——检查器自持临时 helper | 单次检查结束即由检查器移除 | 失败保留时按 violation 提示 inspect → 移除临时 checkout；不走本节 ownership 删除 |
| **delivery** | Phase 2 入口 `git worktree add --detach <path> <delivery-line>` | run/plan 协调说明 + ledger `target` / `base` | 贯穿合并与收口，直到 run archive 且 merge 证成 | 时序车道 2（Run Close Out）回收；未终结 run 的 delivery checkout 跨所有 track 受保护 |
| **validation**（shadow sidecar） | `mgr` 自持 `git worktree add --detach ../<repo>.worktrees/val-<run-id>-<base 或 cpK> <sha>` | sidecar `manifest.json`（`mgr` 自持，不入 ledger track） | 单次 Base/CP 捕获完成并停服务后 | `mgr` 普通 `git worktree remove`（**永不 force**）；收尾确认 `git worktree list --porcelain` 无 `val-<run-id>-*` → `mstar-verification/references/shared/async-sidecar.md` |
| **close** | **无独立检出**：收口在 delivery worktree 内运行并 commit 到 delivery 线 | 复用 delivery checkout | 同 delivery checkout | `mstar run status --run <id>` 只读汇总 ledger + live Git + open memos + pending decisions；**不**证明 merged，**不**检查物理清理 |

**K/P/R（职责映射，不是分支前缀；不引入 `K/`、`P/`、`R/` ref）**：**K = Keep** —— 主 worktree 与其 `main_worktree_branch`、default/`target` 分支 ref，恒保留；**P = Track** —— ledger `tracks[]` 中的实现 worktree/branch，`landed` 且 merge 证据成立后同轮可回收，非 landed track 跨 active run 受保护；**R = Review layer refs** —— compass `PR stack` 或 run 协调记录中的 layer ref，merge 证据对 ledger `target` 评估，只在 run terminal（`mstar run archive`）且 ref/head 与 PR stack 核对一致后回收。review / fix / propagation / delivery 检出不因名字获得 ref 级豁免。

## Ownership, trust model and guards

- **信任模型**：`--harness <abs>`（传给 `mstar run` / `mstar worktree verify` 时）为 operator 提供且受信的控制 harness 根；全部归属与生命周期事实读自 `{RUNS_DIR}/<run-id>/ledger.json`（`--run <id>` 选定目标 run；**所有** `status: "active"` 且未 `archived` 的 sibling run ledger 共同提供跨 run 保护清单）。ledger 不可解析 → **fail-closed 整次拒绝**，绝不静默丢弃 sibling 保护，也不读任何 retired JSON/snapshot。
- **Ownership (never infer from names)**: use ledger `tracks[].worktree` / `tracks[].branch`, track Assignments, valid landed (`tracks[].landed` from `mstar run land`) or `Done` completion branch/path. Layer refs attribute only from recorded compass/PR-stack or Assignment provenance plus run `target`, never from ref text alone. Paths compare canonically (realpath); missing, ambiguous or foreign claims refuse. `mstar run track` mechanically refuses overlapping worktree/branch/path claims with `run.ownership-conflict`; cleanup never hand-edits `ledger.json`, advances track status or bypasses `merge.lock` to manufacture eligibility. Historical evidence protects resources without authorizing deletion.
- **Merge evidence（本地与远端判定分离）**：本地合并成员资格（`git merge-base --is-ancestor <tip> <base>` / `git branch --merged <base>`）无条件先收集；base 取 ledger `target`（无 run 时用 Assignment 登记的 target/base）。本地分支 squash PR 证明：无 ancestor 且非 open-PR base 的候选，在 GitHub origin 上按 base 做有界探测 `gh pr list --repo <host/owner/name> --state merged --head <branch> --base <base> --limit 100`，仅接受精确 `{branch, tip, base}` + `prMerged: true`；移动/缺失/不匹配/失败/不可解析/达上限 **fail closed**。每个去重 base 的探测结果在本轮规划内只读复用，跨 pass 必重取。远端 `origin/*` 分支删除候选只在 operator 显式要求远端清理时纳入，并同时收集远端 merge 证据。
- **Open-PR-base refusal**：只要 layer ref 进入候选，就用 `gh pr list --repo <origin host/owner/name> --state open`（含 GitHub Enterprise host）列出 open PR 的 base 分支；每个后续 destructive pass 在重规划后重新获取该列表（不缓存跨 pass 结果），探测失败只拒该 pass 的 layer refs。作为其他 open PR base 的分支拒绝删除（`cleanup.refuse.open-pr-base`）；无法核实的 open-PR 状态一律保留候选。
- **Refusals & cleanliness**：checked-out 他分支、foreign/ambiguous ownership、dirty 或 locked checkout、K 类保护锚点、open-PR base、非 landed track 或 active run delivery checkout 均拒绝移除。`git status --porcelain` 中 tracked 修改与非 ignored untracked 文件算 dirty；仅 ignored 内容不阻塞 eligible worktree 移除，但移除时会被一并删除且 Git 不可恢复，owner 执行前须确认。status 探测失败即中止本轮，不得当作 clean；**永不 `--force`**。没有任何名字/年龄/标签豁免能绕过这些守卫。

## Apply order and timing lanes

**顺序（apply 阶段；worktree 移除 ≠ 分支删除）**：dry-run 先打印逐候选计划表（worktree / ref / keep-or-remove / reason），operator 确认后才进入 apply。apply 执行：普通 `git worktree remove`（**永不 force**）移除当前 eligible worktree → **重新探测 + 重新规划** → 删除现已未检出的分支（先 `git branch -d`，**永不 `-D`**；`-d` 失败且持精确 `{branch, tip, base}`+`prMerged: true` 时立即重读 `git worktree list --porcelain`，确认未检出后用 expected-OID `git update-ref -d refs/heads/<branch> <tip>`，ref 移动即保留）→ 远端 expected-OID compare-and-delete（`git push --force-with-lease=refs/heads/<branch>:<observed-oid> origin :refs/heads/<branch>`；ref 已移动即失败保留，**不**用新 OID 自动重试）。证据 base 同名 checkout 的 eligible worktree **推迟**到最后一个分支 wave 后移除（满足 `-d` merged-into-HEAD 判定），移除后再重规划一次，仅执行新出现的 `remove` 项；仍 `keep`/`refuse` 的保留并如实报告。**禁止**全局 `git worktree prune`；Git 调用在 main worktree root 或证据 base 检出处执行，**永不**位于正在移除的候选目录内。

**Cleanup 不释放写互斥，也不改写 ledger 语义**：track 的 landed 状态只由 `mstar run land` 证成后写入；本规则只消费它做物理回收，绝不通过删除分支/worktree 反向改变 run 状态。受保护资源不能靠手改 `ledger.json` 变成 eligible。

**Normal-loop checkpoints**：可写派发前 `mstar run track` 记好 track worktree/branch → `mstar worktree verify --entry --run <id>`、`<plan-id> --run <id>`（L2 另跑 `--l2 --tracks <json>`）与 `--control-clean` 全绿 → review/fix 检出随报告交付释放 → `mstar run land --run <id> --track <track-id>` 证成落地的同一轮做 lane-1 dry-run（默认只本地）→ apply → Run Close Out（全部 track landed、run 已 `mstar run archive` 且交付 merge 证成）先 dry-run 再 apply。任一步 dry-run 对已知受保护目标给出 `remove` → **STOP**，先修守卫/归属认知再执行。

**Retraction / recovery（皆以重跑 dry-run 收尾）**：归属不符 → 在 Git 事实吻合时用 `mstar run track --run <id> --track <id> --worktree <abs> --branch <branch>` 修正 track（重名冲突按 `run.ownership-conflict` 提示处理），或从候选中排除该路径；dirty / locked → 仅在该 checkout 内由 owner 清理或 `git worktree unlock`，不跨 checkout 代删；hold 中的 review/fix checkout 仍在被会话使用时一律保留，待使用方确认结束后再回收；不可读 ledger → 先修复/恢复该 ledger 文件，绝不删目录绕过。

**五条边界**：1) `mstar run track` 只更新本 `--run` ledger 内指定 track，不动 sibling run 保护；2) 所有权确认只作用于对应 worktree，本地/远端分支候选永远重新核对 merge 证据；3) 目录已不存在的分支清理仍需完整 merge/squash 证明；4) ledger `updatedAt` 是最后修改时间，不是 claim 开始时间；5) 受保护目标永不因 dry-run 反复出现而降级为可删。

**两条时序车道（唯一合法时机）**：
1. **Phase-2 同轮（per-track）**：track 经 `mstar run land` 证成 merge 的**同一轮**回收其 feature worktree + 已合并分支（call site → `mstar-iteration/references/phase-2-worktree-lease.md`「Same-round plan cleanup」）。已 merge 的 track **即使父 run 仍在 active 也 eligible**；反之，非 landed track 与未终结 run 的 delivery checkout 跨所有 run 受保护。
2. **Run Close Out 收尾（交付面）**：只在 run terminal write（`mstar run archive`）与 projection 核对完成 + PR/交付 **proved merge** 之后回收 delivery worktree / 分支 / 远端残留（契约与 call site → `mstar-artifacts/references/plan-files-and-reports.md`「Run Close Out」）。`mstar run status --run <id>` 只查本地 ledger/Git 状态，**不**验证 merged、**不**检查物理清理是否完成。

> **Engine check:** 派发与收口提交前的机器检查是 `mstar worktree verify --entry --run <id>`、`<plan-id> --run <id>`、`--l2 --tracks <json>` 与 `--control-clean`（engine `workflowEntryPreDispatchCheck` / `l1PreDispatchCheck` / `l2PreDispatchCheck` / `assertControlClean`）。物理 cleanup 的守卫检查即上述 ledger 归属 + merge/squash 证据 + open-PR-base + cleanliness dry-run 计划：若已知受保护目标（active run delivery checkout、非 landed track、open-PR base、dirty/locked 或主 worktree）被判可删 → STOP，先修判定，**任何 apply 前不得放行**。On failure, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
