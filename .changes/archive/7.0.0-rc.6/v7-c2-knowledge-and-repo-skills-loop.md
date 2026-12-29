---
category: Added
packages: root, engine, commands, cli, dsh, opencode-v2, omp
---

- **Active pre-edit knowledge recall & Direct-Contract Capture/Defer**: upgraded seeded `corpus-discovery` (`scaffold.ts`) to bounded pre-edit pitfall/spec recall (max 2 read-only lookups, zero CLI), added 1-line hooks in `mstar-prepare` and `mstar-coding-behavior` without raising `skill-budgets.manifest.json` ceilings, and removed retired `plan Done` / `store.db` references under `skills/mstar-knowledge/**`.
- **Knowledge staleness advisory & unified `repo-skills` lint**: added non-blocking `compound.knowledge.stale` warnings for optional `sync_commit` + `affected_paths[]` in `mstar lint --type knowledge` / `compound`, extracted the shared `sync_commit` resolution/diff helper from `verification-cockpit.ts` (`mstar verify doctor` unchanged), and added `mstar lint --type repo-skills` checking structure, `sync_commit` drift, broken relative links, budget, non-blocking `retire-advisory`, and non-blocking `agents-index-drift`.
- **Root `AGENTS.md` idempotent sync**: added `mstar harness sync-agents [--project-dir <abs>] [--apply]` (dry-run default) managing only the `<!-- mstar:repo-skills:start/end -->` block in repository-root `AGENTS.md` (distinct from `.agents/AGENTS.md`, symlink-safe, zero plugin skills, never touching `CLAUDE.md`).
- **Managed host project `.agents/skills/` loaders**: verified `omp` native `agents` discovery, added the isolated `mstar-workspace` provider in `dsh` (keeping `mstar` at `includeDefaultRoots: false`), added symlink-safe collision-free workspace skill loading in `opencode-v2`, and updated `docs/specs/architecture/document-corpus.md` with isolated test evidence.

<!-- CN -->
- **编辑前主动知识检索与 Direct-Contract Capture/Defer**：升级播种的 `corpus-discovery`（`scaffold.ts`）为有界编辑前踩坑/规约检索（最多 2 次只读查询、零 CLI），在 `mstar-prepare` 与 `mstar-coding-behavior` 补 1 行轻钩子且保持 `skill-budgets.manifest.json` 上限不变，并清理 `skills/mstar-knowledge/**` 中退役的 `plan Done` / `store.db` 引用。
- **Knowledge 陈旧提示与统一 `repo-skills` 体检**：在 `mstar lint --type knowledge` / `compound` 中支持可选 `sync_commit` + `affected_paths[]` 非阻塞陈旧告警；从 `verification-cockpit.ts` 抽离共享 `sync_commit` 解析/diff helper（保持 `mstar verify doctor` 回归通过）；新增 `mstar lint --type repo-skills` 覆盖结构、`sync_commit`、相对死链、单文件预算、非阻塞 `retire-advisory` 与 `agents-index-drift`。
- **根 `AGENTS.md` 幂等同步**：新增 `mstar harness sync-agents [--project-dir <abs>] [--apply]`（默认 dry-run），仅维护根 `AGENTS.md` 的 `<!-- mstar:repo-skills:start/end -->` 标记块（明确区分于 `.agents/AGENTS.md`，拒绝 symlink，零插件技能，绝不动 `CLAUDE.md`）。
- **受管宿主项目 `.agents/skills/` 加载**：实测确认 `omp` 原生 `agents` 发现能力；在 `dsh` 新增独立 `mstar-workspace` provider（保持 `mstar` `includeDefaultRoots: false` 严格隔离）；在 `opencode-v2` 新增防 symlink、防碰撞的工作区技能加载；并按隔离测试结果诚实更新 `docs/specs/architecture/document-corpus.md`。
