# Git 跟踪策略（进程 vs 结果）

> **Load when:** editing root `.gitignore`, deciding what under `{HARNESS_DIR}` is tracked vs ignored, validating the canonical snippet, or explaining multi-worktree visibility of process vs result paths.

**原则**：进程留在本地；结果与团队共享。

**默认 tracked（bootstrap 布局）**：

- `.mstarc`（仓库根；布局声明——`knowledge_dir` / `specs_dir` / `adr_dir` / `decisions_dir` / `design_system_check` 与子目录键（含 `runs_dir`）随分支共享；`harness_dir` 声明后解析结果忽略；gitignore 的 harness 根声明只以 `.mstar` 规则判定）
- `.agents/AGENTS.md`（harness 规则文件；scaffold 写在仓库根下）
- `{KNOWLEDGE_DIR}/**`、`{SPECS_DIR}/**`、`{ADR_DIR}/**`、`{DECISIONS_DIR}/**` — 默认即 `.agents/knowledge|specs|adr|decisions`（`.mstarc` 声明时以声明为准；这四层不位于 `{HARNESS_DIR}` 下）；`{ADR_DIR}` 另含 `README.md`、模板与桶目录

**默认 gitignored**：`{HARNESS_DIR}` **整体**（默认 `.mstar/`）——`archived/`、`iterations/`、`plans/`、`sdd/`、`reviews/`（review 运行目录树）、`notes/`（`{NOTES_DIR}`，本地 dated notes，无 DB/schema/gate）、`runs/`（`{RUNS_DIR}`，文件原生 run ledger 的 `ledger.json` / `ledger.md` 与短时 `merge.lock`）、`evidence/`（验证观测、截图、packet 与 report）、`planboard.md`（短期指针板）。`collaboration.db` 不在 `{HARNESS_DIR}` 内：它位于 user-level `~/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`，同样不进 Git；remote 模式下 issues/milestones 归 bound provider。

Legacy `.agents/` harness 不被采纳为 `{HARNESS_DIR}`：它只作为 tracked 语料默认位置存在；仓库若只有 `.agents/` 而没有 `.mstar/`，解析不到 harness 根（不报错、不采纳），需要时用 `mstar harness init` 建固定根。`mstar harness paths --check` 按 Git 实况判定、**目录名不作准**：被忽略的文件只能留在 **control checkout**，可提交的文件属于**调用方自己的 checkout**；结果目录被忽略只是 warning（`path.result-ignored`，exit `0`），位置越界才是 finding（exit `1`）。

**`mstar harness init` 产物**：`.mstarc` 仅在仓库内找不到可解析 `.mstarc` 时写入——不写 `harness_dir`，只写与默认不同的 corpus / 子目录键；已有 `.mstarc` 不覆盖既有键；`harness init --decisions` 可在缺少时补 `decisions_dir`。`{HARNESS_DIR}` 下预建 `plans/`、`iterations/`、`sdd/`、`reviews/` 与 `{NOTES_DIR}`（默认 `notes/`）；`runs/` 与 `evidence/` 由 run / verify 动词按需创建，同样落在被整体忽略的 `.mstar/` 下。tracked 语料按解析后的 `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}` / `{DECISIONS_DIR}` 建目录，`.agents/AGENTS.md` 写在工作区根。重跑幂等。

**运行时子目录的 gitignore 说明（canonical snippet 零改动）**：`runs/`、`evidence/`、`reviews/` 与 `{NOTES_DIR}`（默认 `notes/`）都位于已被 `.mstar/` 默认忽略的 `{HARNESS_DIR}` 之下，**不需要**在仓库根 `.gitignore` 单独加条目，也不新增 re-include 条目。`{NOTES_DIR}` 由 `mstar harness init` 建目录；`notes_dir` 声明到 harness 之外时须自行在 `.gitignore` 忽略该路径，`mstar harness paths --check` 会检查并给出 recovery。`review_dir` 声明在 `{HARNESS_DIR}` 之外（例如 `review_dir=process/reviews`）时同样需自行声明忽略规则。

**多 worktree**：默认 gitignored 的进程产物**不会**随 `git worktree add` 进入新检出。进程 SSOT 固定在 **control root = 主 checkout（main worktree）**，读写经 control 绝对路径；run 的轨道工作树、分支与落地状态记在 `{RUNS_DIR}/<id>/ledger.json`（`tracks[].worktree` / `tracks[].branch`），落地由 `mstar run land` 在对应 checkout 校验。tracked-results 层（`.mstarc` / `.agents/AGENTS.md` / `{KNOWLEDGE_DIR}` / `{SPECS_DIR}` / `{ADR_DIR}` / `{DECISIONS_DIR}`）随 Git 分支走，对采纳 canonical snippet 的仓库中所有 worktree **可见**。三写域模型与反模式 SSOT → **`mstar-branch-worktree`**。

**control root 的发现路径（two-step）**：`git -C <cwd> worktree list --porcelain` 首条记录即主 worktree 根；`mstar harness paths` 报告 `controlRoot` / `controlHarnessDir` / `linkedWorktree` 与 `runsDir`。进程文档一律从 `controlHarnessDir` 读写；linked checkout 里没有 `.mstar/` 不是未初始化 harness，只说明它不持有进程 SSOT。

**`.gitignore` 作者所有（author-owned）**：文件已含 `.mstar` 根声明规则（含前导 `/`、`!` 否定与部分声明如 `.mstar/plans/`）即为作者所有；`.agents/` 规则不构成根声明。scaffold、fence 写路径与 `doctor` 读路径共用 engine `hasHarnessRootDeclaration` 谓词：命中即不做任何改动，未命中才 bootstrap canonical snippet。

**Canonical `.gitignore` snippet**（skills 与 CLI `init` 对齐）：

```gitignore
# Morning Star harness: the process root stays local.
# Tracked results live under .agents/ and .mstarc declares the layout.
.mstar/
```

> **Engine check:** engine `emitGitignoreSnippet` / `validateGitignore` to emit or validate the canonical snippet above — a declared file validates as author-owned (`gitignore.author-declared`) with no rewrite, while a missing file still fails as `gitignore.missing`. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.
