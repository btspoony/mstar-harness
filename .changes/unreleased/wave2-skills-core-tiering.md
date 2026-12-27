---
category: Changed
packages: root, cli, omp, opencode-v2, engine
---

- Added **core/full skill tiers**: default `core` exposes the nine core `mstar` entry/high-signal skills plus all nine curated companion skills, while `--level full` exposes every `mstar-*` topic skill. Full-only skills remain package-local and readable by path.
- Protected all nine companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`) in both tiers; no companion skill is deleted, renamed, or removed from distribution.
- Defaulted bounded single-issue and single-module low-risk fixes to **lightweight `mstar-core` verification** (Goal Contract, locked failing contract test, and fast read-only independent verifier); multi-task, cross-domain, high-risk, and security-sensitive plans retain full QC via `mstar review seats` (one integrated `qc-specialist` seat by default; seat-2 risk lenses only for declared risks or `--dual`; PR-bot-aware 0 seats).
- Fixed `mstar lint --type plan` unknown-frontmatter-field diagnostics to list the exact accepted plan fields and provide an executable recovery action.

<!-- CN -->
- 新增 **core/full 技能分层**：默认 `core` 暴露九个核心 `mstar` 入口/高信号技能及全部九个精选伴随技能，`--level full` 暴露全部 `mstar-*` 主题技能；仅 full 提供的技能仍保留在包内，可按路径读取。
- 保护全部九个伴随技能（`bro`、`grill-me`、`ketchup`、`reframe`、`sharpen`、`teach`、`technical-writing`、`unslop`、`why`），两个层级均保留；不删除、不重命名、不从分发中移除任何伴随技能。
- 有界单问题及单模块低风险修复默认采用 **轻量 `mstar-core` 验证**（Goal Contract、锁定的失败契约测试、快速的只读独立 verifier）；多任务、跨域、高风险及安全敏感计划保留完整 QC（`mstar review seats`：默认单席集成 `qc-specialist`，仅声明风险或 `--dual` 时追加 seat-2 risk lens，PR-bot 感知下 0 席）。
- 修复 `mstar lint --type plan` 的未知 frontmatter 字段诊断：列出准确的可用计划字段，并给出可执行的恢复操作。
