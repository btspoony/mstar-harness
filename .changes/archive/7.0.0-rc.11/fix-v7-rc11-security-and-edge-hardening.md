---
category: Fixed
packages: root, engine, commands, cli, omp, opencode-v2
---

- **`skill-draft promote` symlink boundary:** `assertNoSymlinkAncestors` now anchors on the project root (`rootDir`) and refuses symlinked `.agents`/`.agents/skills` parents with `skill-draft.target-invalid` before any write, while canonicalizing the anchor so OS-level symlinks above the repository (such as macOS `/tmp -> /private/tmp`) no longer false-fail.
- **`lint --type decisions` repo-root symmetry:** passing a repository root resolves `{DECISIONS_DIR}` (honoring `.mstarc decisions_dir`) like `lint --type repo-skills`, explicit decisions directories keep working, and outer-parent symlink aliases pass while in-repo symlinks still refuse `decisions.symlink-refused`.
- **`verify doctor` drift scope:** omitted `coveredPaths` now unions `SKILL.md` frontmatter `covered_paths` with `features/README.md` (deduplicated), matching `lint --type repo-skills`.
- **Local-only `audit drift --include-decisions`:** repos without an `origin` remote (`collaboration.repo-identity-unresolved`) now scan local `owner-decisions.md` overrides and `prFindings` instead of refusing.
- **Skipped decision-block observability:** `scanDecisionOverrides`, `audit drift --include-decisions` (`totals.skippedDecisionBlocks`) and `audit health` (`decisionOverrideSummary.skippedDecisionBlocks`) count unparseable or incomplete fenced YAML blocks without disturbing valid receipts.
- **`omp` `skillTier` schema and `doctor --scope`:** `diagnoseOmpHost` validates the `omp.settings.skillTier` enum schema (`full` default, `full`/`core`, `MSTAR_SKILL_LEVEL`); `doctor --target omp` defaults to `global` scope while explicit `--scope project` still refuses; `packages/omp/README.md` clarifies that `mstar init --target omp` never writes project `.omp/settings.json` and `--level core` sets the user-global `skillTier` setting.
- **Skill level case normalization:** `MSTAR_SKILL_LEVEL` and CLI `--level` now normalize `"CORE"`/`"Full"` case-insensitively across omp, opencode-v2 and the CLI.

<!-- CN -->
- **`skill-draft promote` symlink 边界：** `assertNoSymlinkAncestors` 以项目根（`rootDir`）为锚点，在任何写入前拒绝 symlink 化的 `.agents`/`.agents/skills` 父目录并返回 `skill-draft.target-invalid`；锚点规范化后，仓库之上的 OS 级 symlink（如 macOS `/tmp -> /private/tmp`）不再误拒。
- **`lint --type decisions` 仓库根对称性：** 传入仓库根时按 `lint --type repo-skills` 对称解析 `{DECISIONS_DIR}`（遵循 `.mstarc decisions_dir`），显式 decisions 目录继续可用；外层父目录 symlink 别名可通过，仓内 symlink 仍拒 `decisions.symlink-refused`。
- **`verify doctor` drift scope：** 省略 `coveredPaths` 时合并 `SKILL.md` frontmatter `covered_paths` 与 `features/README.md`（去重），与 `lint --type repo-skills` 对齐。
- **无 `origin` 仓库的 `audit drift --include-decisions`：** `collaboration.repo-identity-unresolved` 不再拒绝，正常扫描本地 `owner-decisions.md` override 与 `prFindings`。
- **跳过决策块可观测性：** `scanDecisionOverrides`、`audit drift --include-decisions`（`totals.skippedDecisionBlocks`）与 `audit health`（`decisionOverrideSummary.skippedDecisionBlocks`）统计无法解析或缺必填字段的 fenced YAML 块，不影响合法 receipt。
- **`omp` `skillTier` schema 与 `doctor --scope`：** `diagnoseOmpHost` 校验 `omp.settings.skillTier` enum schema（默认 `full`、`full`/`core`、`MSTAR_SKILL_LEVEL`）；`doctor --target omp` 默认 `global` 而显式 `--scope project` 仍拒绝；`packages/omp/README.md` 澄清 `mstar init --target omp` 从不写项目 `.omp/settings.json`，`--level core` 通过 `omp plugin config set @mstar-harness/omp skillTier core` 设置用户级 `skillTier`。
- **技能层级大小写归一化：** `MSTAR_SKILL_LEVEL` 与 CLI `--level` 在 omp、opencode-v2 与 CLI 统一大小写不敏感归一化 `"CORE"`/`"Full"`。
