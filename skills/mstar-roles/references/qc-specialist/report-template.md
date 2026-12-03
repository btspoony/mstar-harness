# QC Report Template and Verdict

Extension of `references/qc-specialist-shared.md`. Frontmatter and path rules remain in the shared role file.

## Report body template

Write under the Assignment-provided **`{SDD_DIR}/review/qc#.md`** (`qc1`…`qc3` or `qc.md`). YAML frontmatter first (see `qc-specialist-shared.md`), then:

**Machine-checked lines** (`mstar qc validate-report <report.md>`): the frontmatter fields `report_kind` / `reviewer` / `reviewer_index` / `plan_id` / `verdict` / `generated_at`; the body `**Verdict**:` line must agree with the frontmatter `verdict` (trailing prose is fine); each `## Summary` count must equal the top-level entries under the matching `## Findings` severity section — `## Summary` and `## Findings` are the report's SINGLE current state, so an in-place revalidation refreshes both instead of appending a second tally (`qc-specialist-shared.md` § Targeted re-review); `Approve` is refused while Critical/Warning counts are non-zero; `Unconfirmed` is refused while the report declares `Truncated coverage:`. A cap stop is not a channel failure — keep the earned verdict and write the truncation line.

```markdown
# Code Review Report

## Reviewer Metadata
- Reviewer: @qc-specialist | @qc-specialist-2 | @qc-specialist-3
- Runtime Agent ID: {qc-specialist | qc-specialist-2 | qc-specialist-3}
- Runtime Model: {provider/model-id}
- Review Perspective: {role-specific primary focus}
- Report Timestamp: {ISO-8601}

## Scope
- Changed scope: {assigned changed hunks and directly affected interfaces; re-review: finding IDs + fix delta}
- Reused evidence: {unchanged L2 / prior-review evidence; do not rerun it}
- plan_id: {same as Assignment — or `N/A` + Feature / scope label from Assignment}
- Review range / Diff basis: {exact copy from Assignment}
- Working branch (verified): {name}
- Review cwd (verified): {path from git rev-parse --show-toplevel}
- Files reviewed: {count}
- Truncated coverage: {present only when the seat budget stopped expansion — name what was not covered; omit this line otherwise. The verdict stands: truncation is not `Unconfirmed`}
- Commit range (if not identical to Review range line, explain): {hash..hash}
- Analysis methods: {e.g. git-diff, read, grep, deep-lens: <names> — not test/build runs}

## Findings
### 🔴 Critical
- {issue} -> {fix}
  - Verification: {re-run repro | log comparison | input-output comparison | dual-path comparison | diff/read/grep anchor}
  - Expected vs observed: {expected state} vs {actual observation}

### 🟡 Warning
- {issue} -> {fix}
  - Verification: {re-run repro | log comparison | input-output comparison | dual-path comparison | diff/read/grep anchor}
  - Expected vs observed: {expected state} vs {actual observation}

### 🟢 Suggestion
- {improvement}
  - Verification: {diff/read/grep anchor}
  - Expected vs observed: {expected state} vs {actual observation}

### ⚪ Unconfirmed
- {finding} — channel gap: {reason}

## Source Trace
- Finding ID: {F-001}
- Source Type: {git-diff | read | grep | doc-rule | manual-reasoning | deep-lens: <name> | assignment-ci-note}
- Source Reference: {path/snippet — not a test/build log you produced}
- Confidence: High | Medium | Low
- Note: every finding carries `Verification` + `Expected vs observed` — see the Findings entry format above

## Summary
| Severity | Count |
|----------|-------|
| 🔴 Critical | {n} |
| 🟡 Warning | {n} |
| 🟢 Suggestion | {n} |
| ⚪ Unconfirmed | {n} |

**Verdict**: Approve | Request Changes | Needs Discussion | Unconfirmed
```

The body conclusion `**Verdict**: Approve with residuals — <leftovers>` is an `Approve`: the validator takes the phrase by its longest enum prefix (`qcreview.ts` `bodyVerdictPhrase`), so it agrees with the frontmatter token. It does not relax rule 10 — `Approve` still requires Critical = 0 and Warning = 0 in `## Summary`; a leftover still open at those severities is not approved, and registered non-blocking residuals ride the plan-linked issue capture instead (`qc-specialist-shared.md` § Verdict Rules).

Report **Critical / Warning / Suggestion** sections are human-readable; PM maps them to the machine **`severity`** of the issue it captures for the finding in `{HARNESS_DIR}/store.db`, per `mstar-artifacts/references/status-and-residuals.md`.

## Verdict rules (reviewer applies)

- Evidence channel failure (Review range cannot be established / key file unreadable) → `Unconfirmed` — report states the failure reason; PM-side handling per `mstar-review-qc` consolidated
- **Partial** evidence-channel failure → mark only the affected findings **Unconfirmed** (keep verifiable findings; state channel gaps in Summary)
- Any `Unconfirmed` finding (with or without Critical/Warning) → verdict `Unconfirmed`, never `Approve`; `Approve` additionally requires every finding's evidence channel intact
- Unresolved **Critical** or **Warning** → `Request Changes`
- No Critical/Warning but high-impact unresolved trade-off (often architectural Suggestion) → `Needs Discussion`
- **Approve** only when Critical = 0 and Warning = 0 (unresolved)

### CI / runtime evidence (read-only notes — do not re-run)

- If Assignment or review-package **already cites** failing CI (build, test, lint, types) for this **`Review range`**, treat as **≥ Warning** (or Critical when security/data) — do **not** re-run CI/build/test to reproduce.
- If CI status is unknown: judge from the diff; note `Needs L4/PM Acceptance verification` when runtime proof is required. Absence of a green CI link is **not** itself a Critical finding.
- Flaky CI disposition belongs to PM after recorded evidence — QC does not chase flakes with local suite runs.

## Evidence rules
- Severity follows the default finding bar (`mstar-review-qc/references/review-responsibility-boundaries.md` § Default finding bar): **Warning** requires a substantive issue on a concrete, identified path (normal-path reachable or an evidenced latent defect); a theoretical concurrency or rare-edge candidate is a **Suggestion** or omitted, never Warning — theoretical constructibility alone never raises a severity.
- Independently state any concrete cross-task test-quality gap in Findings with the affected behavior and why cited L1/L2 evidence does not protect it; adequate existing evidence is not a finding. Do not turn absent fresh tests or docs/policy prose into automatic test findings (`mstar-coding-behavior` § Evidence).
- For touched planning documents, cite the local edit and missing seat/model/timestamp/iteration attribution as a finding when demonstrable. Explicit `unknown` for an unavailable model is acceptable; never claim to know another seat's model from this report's Runtime Model field.
- **If you cannot state a verifiable cross-check, do not report the finding** (prefer omission to fabrication)
- **A failed evidence channel is not "no problem"** — when the review-package is missing, the diff cannot be parsed, or a referenced file is unreadable, mark the affected scope **Unconfirmed**; never default to "no findings"
- Critical findings: trigger condition, impact scope, fix suggestion (from source reasoning)
- Low-confidence / runtime-only doubts: follow-up steps for **L4 PM Acceptance** or implementer — not self-executed suites
- Repeated cross-task patterns: mark as recurring in findings
