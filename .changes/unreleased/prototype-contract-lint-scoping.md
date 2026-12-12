---
category: Fixed
packages: engine, commands, cli, omp
---

- **Blank prototype baselines refuse:** a plan that explicitly declares `prototype_revision` with an empty, whitespace-only or quoted-empty value now reports `document.frontmatter.invalid` (and `lint.plan.frontmatter.invalid` through the plan quality bar) instead of passing schema validation or reading as an omission.
- **Scenario records are visual evidence:** report lint without `--plan` keeps the structural `Scenario:` check. With `--plan`, a visual-e2e plan validates the block and compares its revisions with the declared baselines; a unit-lint or N/A plan may carry a prototype design baseline without turning incidental Scenario prose into six-field records.

<!-- CN -->
- **空白原型基线被拒绝：** 计划显式声明 `prototype_revision` 但值为空、仅空白或引号空串时，现报 `document.frontmatter.invalid`（经计划质量门为 `lint.plan.frontmatter.invalid`），不再通过 schema 校验或被当作未声明。
- **Scenario 记录属于视觉证据：** 未提供 `--plan` 时，报告 lint 保留对 `Scenario:` 块的结构校验；提供 `--plan` 时，visual-e2e 计划校验记录并与声明的基线对比 revision，而 unit-lint 或 N/A 计划可保留原型设计基线，不会把偶然出现的 Scenario 叙述当作六字段记录。
