---
category: Changed
packages: root
---

- Decoupled **`mstar-prepare`** into a Layer 3 pure domain method (`Lifecycle-independent`), separating upstream Anchor Bundle framing (`{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`) from downstream `pm` / `pm-iteration` plan-lock binding.
- Added the optional **`orche` `anchor`** pre-handoff stage (`skills/orche/references/anchor-prepare.md`): adaptive 3-stage `wish -> [anchor/prototype] -> handoff` with heuristic `prototyper` auto-recommendation (UI/multi-track recommends prototyping; pure docs/refactors skip it) and dual orchestration (`orche` -> bounded `drt` `prototyper` into gitignored `{NOTES_DIR}`, or `mgr` for complex multi-screen prototypes with blind `verifier` pre-checks).
- Switched **`pm` / `pm-iteration`** to inherit-or-author consumers: inherit Owner-confirmed upstream Anchor Bundle revisions (`goal_contract_revision`, `prototype_revision`) by reference without re-interviewing the Owner, or run inline `mstar-prepare` when invoked standalone.
- Documented **`mstar verify`** standalone prototype anchor flags (`--prototype-revision`, `--prototype-file`, `prototype_file` in `status`/`digest.md`, `## Prototype Baseline` without raw source, and `verify.manifest-conflict` on plan mismatch) across `mstar-use-cli`, `mstar-verification`, and `docs/runtime-reference.md`; added ADR `docs/adr/implemented/process/2026-12-21-anchor-prepare-and-orche-prototyper.md` and replaced four redundant `pm-iteration` routing-eval cases with four anchor/prepare regression cases.

<!-- CN -->
- 将 **`mstar-prepare`** 解耦为 Layer 3 纯领域方法（`Lifecycle-independent`），将上游 Anchor Bundle 构筑（`{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`）与下游 `pm` / `pm-iteration` 计划锁定绑定分离。
- 新增可选的 **`orche` `anchor`** 交接前阶段（`skills/orche/references/anchor-prepare.md`）：自适应三段式 `wish -> [anchor/prototype] -> handoff`，内置启发式 `prototyper` 自动推荐（UI/多轨体验类推荐原型；纯文档/内部重构跳过）与双层编排（`orche` 直派受限 `drt` `prototyper` 写入 gitignore 的 `{NOTES_DIR}`，或委派 `mgr` 执行复杂多屏原型加盲审 `verifier` 预检）。
- 将 **`pm` / `pm-iteration`** 调整为继承或自建模式：收到 Owner 确认的上游 Anchor Bundle 时直接按引用继承 `goal_contract_revision` 与 `prototype_revision` 而不再重复访谈；无上游 Anchor 时仍内联执行 `mstar-prepare`。
- 在 `mstar-use-cli`、`mstar-verification` 与 `docs/runtime-reference.md` 中同步 **`mstar verify`** 独立原型锚点契约（`--prototype-revision`、`--prototype-file`、`status`/`digest.md` 展示 `prototype_file`、`## Prototype Baseline` 不内联源码、计划冲突拒绝 `verify.manifest-conflict`）；新增 ADR `docs/adr/implemented/process/2026-12-21-anchor-prepare-and-orche-prototyper.md`，并用 4 条 anchor/prepare 回归用例替换 4 条冗余 `pm-iteration` 路由评测用例。
