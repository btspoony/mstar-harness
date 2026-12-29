# Severity and findings cleanup

> **Load order:** Read **`mstar-harness-core`** (SKILL.md) first on a `lead` startup; on conflict it wins. Open findings live in the repository issue store (`collaboration.db`, or the bound provider under `remote`). Capture duty and closure authority → **`mstar-collaboration`「Issue capture」** (sole authority; this file only maps severity, cleanup policy, and artifact usage).

## Residual findings: `severity` (SSOT, machine field)
### 1. Allowed values and total order
Only these five lowercase strings: `critical`, `high`, `medium`, `low`, `nit`, ordered `critical` > `high` > `medium` > `low` > `nit`. Report section titles like `warning` or `Major` are refused as enum values.
### 2. Meaning and gate relationship

| `severity` | Meaning |
| ---------- | ------- |
| `critical` | **Unsafe to ship, reachable on the normal path in this change/merge** — correctness bug, security hole, data loss, or broken public contract; merge-blocking. |
| `high` | Off normal path or already mitigated — a **concrete** unsafe-to-ship defect with narrow reach, **or significant tech debt** (never theoretical/rare-edge). Fix, escalate, or track with PM follow-up. |
| `medium` | Substantive non-blocking normal-path issue; address this or next milestone; may ship as open residual. |
| `low` | Small impact, cheap fix; may ship as open residual. |
| `nit` | Informational, non-blocking polish (naming, wording, citations). |

Unresolved **`critical`** usually means `Request Changes` and always blocks `Approve`; **`high`** means fix or explicit decision before merge; **`medium` / `low` / `nit`** may ship with tracked residuals under `allow-residual`.
### 3. Review report section → issue `severity`
Grade by **what would happen if the finding is true**, never by confidence or report heading. Reportability comes first: `mstar-audit/references/finding-format.md` § What disqualifies a finding excludes theoretical/rare-edge candidates before banding. Docs/naming/test polish stay `low`/`nit` unless the defect itself drives an unsafe outcome.

| Report Findings section | `severity` |
| ----------------------- | ---------- |
| **Critical** | Default `critical`; `high` only when the unsafe outcome is off the normal path (narrow reach or already mitigated), with reasoning stated. |
| **Warning** | `medium` for ordinary substantive items; `high` (off normal path) or `critical` (on normal path) for concrete security/correctness/data defects. |
| **Suggestion** | `low` for substantive improvement; `nit` for purely informational. |

### 4. Cross-chain vocabulary (one axis, five severity values)
Map by **axis band**, never by label shape; translation never promotes or demotes the judgement. This is the cross-chain vocabulary table referenced by review roles.

| Blocking judgement (axis) | issue `severity` | PR-review merge class | Unified review section | L2 task review |
| ------------------------- | ---------------- | --------------------- | ---------------------- | -------------- |
| Blocking — unsafe on normal path | `critical` | `must-fix` (impl) · `may-fix` (tests/docs) | **Critical** | `Critical` |
| High impact, off normal path / mitigated, or significant tech debt | `high` | `should-fix` (impl) · `may-fix` (tests/docs) | **Warning** | `Important` |
| Substantive, non-blocking normal path | `medium` | `should-fix` (impl) · `may-fix` (tests/docs) | **Warning** | `Important` |
| Small and cheap | `low` | `may-fix` (impl/tests) · `nit` (docs) | **Suggestion** | `Minor` |
| Style / naming / wording | `nit` | `nit` (any surface) | **Suggestion** | `Minor` |

`may-fix` is PR-review's surface-capped class only: a doc finding at the blocking band still captures at `severity: critical`.

## Findings cleanup modes
Default is **`allow-residual`**; **`zero-residual`** is an explicit opt-in set by PM and mirrored into leaf Assignments for evidence duties only.
- **`allow-residual` (default):** unresolved `critical` blocks `Approve`; below `critical` items may ship with `Approve with residuals`. **Capture before InReview exit** every remaining finding as an issue with machine `severity` and plan provenance.
- **`allow-residual` disclosure:** every review decision, Completion Report, close summary and PR body lists open issue ids + `severity` + tracking location (+ blocker-defer flag on close surfaces), or `N/A — none open`. Silence is a gate violation; disclosure never closes an issue.
- **`zero-residual` (clean-session):** default to **fix-now + targeted re-review**, not `Approve with residuals`. Fix low-impact items in-session or drop pure style items uncaptured. Remaining open items at `Done` must be **true blocker-defers** only (external dependency, later-iteration scope decision, or explicit current-turn user defer) with a tracked follow-up (milestone or linked issue + gate note).
- **`zero-residual` non-deferrables:** `critical` is never left open — fix now, or explicitly accept risk and **close** it. `waived` / risk-accepted items require PM + user/architect alignment and close via `mstar issue waive`.

> **Engine check:** run `mstar issue tech-debt` to inspect the read-only open-issue rollup. On refusal, never treat it as zero open issues — fix the lane and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Issue capture, link and lifecycle mapping
Canonical contract and seat authorization → **`mstar-collaboration`「Issue capture」**（不复述契约原文）：

| Action | Public verb |
| ------ | ----------- |
| Capture confirmed finding | `mstar issue add --actor <role> --payload '<CaptureInput JSON>'`（或 `--file <abs.json>`；`mstar schema --command issue.add` 查字段；role ∈ `pm`/`mgr`/`orche`） |
| Recurrence of known finding | `mstar issue occurrence --id <issue-id> --actor <role> --payload '<OccurrenceInput JSON>'`（追加 occurrence，不新开 issue） |
| Link provenance | `mstar issue link --id <issue-id> --actor <role> --expect <rev> --payload '{"kind":"plan","target":"<plan-id>"}'`（`kind` ∈ `plan`/`iteration`/`pr`/`report`；run-plan 关联用 `mstar run init --plan <plan-id>`） |
| Inspect / list open | `mstar issue list` / `mstar issue show --id <id>` |
| Terminal disposition | `mstar issue close` / `waive` / `duplicate` / `supersede`（`--id <id> --actor <role> --expect <rev> --payload '<ClosureEvidence JSON>'`）；已终态重开用 `mstar issue reopen` |

- **谁捕获 / 谁关闭**：拥有确认结论的 PM/mgr/orche 或 PR-review main agent 捕获；叶审查席位与 `drt` 只回证据不写 issue。捕获 ≠ 处置，关闭只由契约 §4 关闭权威执行（waiver 需 PM + user/architect 对齐）。
- **CAS 与 fail-loud**：`--expect` 是 issue row revision 守卫（不符报 `issue.revision-conflict`，先 `mstar issue show` 再重试）；malformed payload 在边界拒绝（exit 1，零写入）。禁止只在 chat/plan 写「已修复」而不调用 issue 动词。

## `mstar issue tech-debt` (read-only rollup)
`mstar issue tech-debt` prints aggregate `total_open` and `by_severity` over open issues in the collaboration lane. It **never writes**, never replaces per-issue `mstar issue show`, and **refuses** (exit 1) on a missing/corrupt lane rather than printing an empty rollup. Cross-clone durable rationale belongs in tracked `{KNOWLEDGE_DIR}/` or `{SPECS_DIR}/`.
