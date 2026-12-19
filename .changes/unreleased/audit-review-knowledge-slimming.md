---
category: Changed
packages: root
---

- Slimmed `mstar-audit/references/pr-review.md` and `mstar-audit/references/security-review.md` to tighten review guidance and align the non-blocking `nit <= 5` cap with `REVIEW.md`, correcting the `Recurrences` wording and the `§9k`/`§11` rate-limit pointer in `security-review.md` §13; lowered their ceilings in `scripts/skill-budgets.manifest.json`.
- Slimmed and de-shouted `mstar-review-qc/SKILL.md` and `mstar-review-qc/references/review-responsibility-boundaries.md`, replacing pressure phrasing with plain rationale, splitting over-long lines under 600 code points, preserving all engine checks (`mstar review seats`, `mstar review validate-qc-report`, `mstar roles dispatch`), protected controls, truncation semantics (`Truncated coverage:` != `Unconfirmed`), and `mstar-collaboration` Issue capture pointers, and lowered their ceilings in `scripts/skill-budgets.manifest.json`.
- Added `mstar-knowledge/references/regression-promotion-loop.md` documenting a read-only 50-PR recurring-bug regression promotion proposal workflow (cluster `>= 2`-occurrence defect classes, pick the strongest carrier via `constraint-ladder.md`, require maintainer confirmation before edits) and linked it from `mstar-knowledge/SKILL.md` § References without widening its budget ceiling.

<!-- CN -->
- 精简 `mstar-audit/references/pr-review.md` 与 `mstar-audit/references/security-review.md`，收紧审查指引并与 `REVIEW.md` 的非阻断 `nit <= 5` 上限对齐，修正 `Recurrences` 拼写与 `security-review.md` §13 的 `§9k`/`§11` 限流指针，并同步下调 `scripts/skill-budgets.manifest.json` 上限。
- 精简并去喊话化 `mstar-review-qc/SKILL.md` 与 `mstar-review-qc/references/review-responsibility-boundaries.md`，以简明原因说明替代施压式表述，将超长行拆分为 600 码点以内；保留全部引擎检查（`mstar review seats`、`mstar review validate-qc-report`、`mstar roles dispatch`）、protected controls、截断语义（`Truncated coverage:` ≠ `Unconfirmed`）与 `mstar-collaboration` Issue capture 指针，并下调 `scripts/skill-budgets.manifest.json` 上限。
- 新增 `mstar-knowledge/references/regression-promotion-loop.md`，定义只读的 50-PR 重复缺陷回归提升提案流程（聚类 `>= 2` 次的缺陷类别、按 `constraint-ladder.md` 选择最强载体、编辑前需维护者确认），并在不放宽上限的前提下自 `mstar-knowledge/SKILL.md` § References 链接。
