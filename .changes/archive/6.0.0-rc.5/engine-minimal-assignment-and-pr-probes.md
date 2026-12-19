---
category: Changed
packages: root, engine, commands, cli, dsh
---

- Slimmed the **Assignment frontmatter schema** to a 30-key minimal-intent kernel (`2` always-required, `6` conditionally-required, `1` derived-default `delegation`, `21` active optional), retiring 34 zero-consumer ceremony keys (now refused as `document.frontmatter.unknown`) and surfacing derived leaf defaults (`delegation`, `acceptance_gate`, `findings_cleanup`, `who_runs_this_turn`) from `mstar roles dispatch`.
- Added the deterministic read-only **`mstar pr checks`** settlement probe (`pr.checks`, MCP `mstar_pr` `action: "checks"`, engine `evaluatePrChecks`) to bind required CI, review-bot check-runs, marked overall comments, anchored line-comment counts, and optional empty-increment inheritance to the live head SHA.
- Synced `mstar-roles` (`dispatch-and-assignment.md`, `pr-delivery.md`), `mstar-sdd`, `mstar-dispatch-gates`, and `mstar-use-cli` to the minimal Assignment kernel and `mstar pr checks`, and lowered their skill-budget ceilings accordingly.

<!-- CN -->
- 将 **Assignment frontmatter schema** 精简为 30 键最小意图 kernel（2 个始终必填、6 个条件必填、1 个派生默认 `delegation`、21 个活跃可选），移除 34 个零消费冗余 ceremony 键（现拒绝为 `document.frontmatter.unknown`），并由 `mstar roles dispatch` 输出派生默认值（`delegation`、`acceptance_gate`、`findings_cleanup`、`who_runs_this_turn`）。
- 新增确定性只读 **`mstar pr checks`** 结算探针（`pr.checks`、MCP `mstar_pr` `action: "checks"`、引擎 `evaluatePrChecks`），将必过 CI、review bot check-run、带标记总评、锚定行评论数与可选空增量继承统一绑定到当前 head SHA。
- 将 `mstar-roles`（`dispatch-and-assignment.md`、`pr-delivery.md`）、`mstar-sdd`、`mstar-dispatch-gates` 与 `mstar-use-cli` 同步到最小 Assignment kernel 与 `mstar pr checks`，并相应下调 skill 预算上限。
