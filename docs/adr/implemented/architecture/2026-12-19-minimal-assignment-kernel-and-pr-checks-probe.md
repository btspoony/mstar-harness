# ADR: Minimal 30-key assignment kernel and pure `pr.checks` settlement probe

Status: implemented — `ASSIGNMENT_SCHEMA` is cut cleanly to a 30-key kernel with role-aware derived `delegation`, and `evaluatePrChecks` / `mstar pr checks` provide a pure, read-only, root-free settlement probe for PR CI and review-bot checks.
Date: 2026-12-19
Scope: `packages/engine/src/kernel/document-schema.ts`, `packages/engine/src/domains/workflow/dispatch.ts`, `packages/engine/src/domains/review-qc/pr-checks.ts`, `packages/commands/src/families/pr.ts`, `packages/commands/src/families/pr.impl.ts`, `packages/commands/src/gate-registry.ts`, `packages/commands/src/tool-profiles.ts`, and `packages/cli/src/mcp/stdio.ts`.

## Problem

Two unrelated frictions slowed every agent-driven workflow:

1. **Bloated Assignment front matter.** `ASSIGNMENT_SCHEMA` had grown to 64 keys, forcing dispatch authors to supply redundant or retired metadata that duplicated role defaults and drifted across templates. Keeping aliases or optional shims for retired keys kept two shapes alive and hid stale producers.
2. **Ad-hoc PR settlement polling.** Leads and operators had no deterministic command to classify whether a PR's required CI checks and attached review bot (`mstar-inspector review`) had settled on the live head SHA. Every caller wrote bespoke `gh` scripts that repeatedly misclassified active reruns lacking `completedAt`, ignored omitted-findings truncation, trusted ambiguous `skipped` summaries containing negation words (such as `not success` or `no failure`), or accepted unverified empty-increment inheritance.

## Decision

Both surfaces are tightened into single, fail-closed contracts with zero compatibility shims:

- **Clean-cut 30-key `ASSIGNMENT_SCHEMA` kernel (`packages/engine/src/kernel/document-schema.ts`, `packages/engine/src/domains/workflow/dispatch.ts`).** `ASSIGNMENT_SCHEMA` carries exactly 30 keys: 5 required (`execute_as`, `task_category`, conditionally required `budget` / `return_shape` for review/audit rounds and `task_budget` otherwise) and 25 optional (`delegation`, `delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`, `review_risks`, `review_handoffs`, `execution_mode`, `sdd_dir`, `skill_presets`, `qc_mode`, `review_package_path`, `review_report_path`, `qc_report_path`, `working_branch`, `branch_policy`, `review_range`, `diff_basis`, `worktree_path`, `write_domain`, `control_write_paths`, `main_worktree_branch`, `plan_path`, `enforcement`, `plan_id`). Retired keys are deleted outright and refused by `document.frontmatter.unknown`. `delegation` is optional and role-aware: omitted values default to `"forbidden"` for non-PM leaf roles, while explicit blank scalars, empty maps, lists, nested maps, or block scalars fail closed (`document.frontmatter.missing` or `document.frontmatter.invalid`).
- **Pure `evaluatePrChecks` classifier (`packages/engine/src/domains/review-qc/pr-checks.ts`).** A side-effect-free function evaluates `requiredChecks`, an ordered `botChecks` list, `checkRuns`, `issueComments`, `lineComments`, and optional `compare` against the live `head` SHA and returns `pushIdle`, `settled`, `requiredCi`, `bots`, `warnings`, and `activeBlockers`. `mstar pr checks --bot-check <name>` accepts repeatable bot names and settles every requested bot in one result. Key fail-closed invariants:
  - Active reruns (`status !== "completed"`) take precedence over older completed runs on the same head so reruns never get shadowed.
  - An explicitly requested bot without a check run blocks aggregate settlement. Only the omitted implicit default probe may treat `not-attached` as non-blocking; omitting `botChecks` preserves that single-probe default.
  - An empty required-check set reports `requiredCi: { status: "none", total: 0 }` plus a diagnostic warning and cannot settle as green.
  - For marker-publishing bots (`DEFAULT_PR_BOT_CHECK = "mstar-inspector review"`, `DEFAULT_INSPECTOR_MARKER_PREFIX = "<!-- mstar-inspector:review:v1"`), `parseBotReviewComment` extracts `sha`, `Verdict: \`...\``, and `(+N more findings omitted)`. Any `omittedFindingsCount > 0`, missing verdict, or verdict other than `"ship it"` (case-insensitive) blocks settlement (`unsettled`).
  - Empty-increment inheritance from an earlier reviewed commit requires `compareMatches` (`baseSha === reviewedHead`, `headSha === head`, `status` is `"identical"` or `"ahead"`, and `filesChanged === 0`), zero omitted findings, a `"ship it"` verdict, and — for `skipped` check conclusions — `carriesInheritedSuccess(summary)` returning `true` while rejecting any failure word (`INHERITED_FAILURE_RE`) or negation word (`INHERITED_NEGATION_RE`, including `no`, `not`, `never`, `without`, `unable`, `cannot`, `can't`, `didn't`, `did not`, `non`, `non-`). A `skipped` summary mentioning `failure` (`carriesInheritedFailure`) classifies as `failed`.
- **Command and MCP registration (`packages/commands/src/families/pr.ts`, `pr.impl.ts`, `gate-registry.ts`, `tool-profiles.ts`, `packages/cli/src/mcp/stdio.ts`).** `pr.checks` (`mstar pr checks --pr <n>`) exposes the probe as a read-only member of the `pr` family (MCP `mstar_pr` with `action: "checks"`). It is registered in `READS` (read risk tier), `RUNTIME_TOOL_PROFILE`, and `ROOT_FREE_COMMANDS` (no execution-store root required), and remains outside coordinator-only seats in `coordinator-seat.ts`. Provider, auth, payload, pagination, and head-movement failures surface as named refusals (`pr.checks.unavailable`, `pr.checks.unreadable`, `pr.checks.head-moved`, `pr.checks.unsupported-provider`, `pr.checks.wrong-target`, `pr.checks.page-cap`).

## Alternatives considered

- **Keep the 64-key `ASSIGNMENT_SCHEMA` with deprecation warnings or compatibility aliases.** Rejected: follows the repository's clean-cut rule; aliases and unused optional fields let stale dispatch templates survive indefinitely and inflate schema validation noise.
- **Accept non-scalar `delegation` or infer missing `delegation` as allowed for leaf roles.** Rejected: leaves must not gain accidental delegation power from a blank, malformed, or omitted field; defaulting to `"forbidden"` on non-PM leaf roles and rejecting non-scalar/blank values fails closed.
- **Compute PR settlement inside shell prompts or add a new MCP tool outside `mstar_pr`.** Rejected: ad-hoc scripts drifted on rerun shadowing, negation phrasing, and empty-increment inheritance; folding `checks` as an action under the existing `pr` family keeps the one-tool-per-family MCP contract intact.
- **Treat any `skipped` bot check run as inherited success.** Rejected: a `skipped` run can signal an inherited failure, a negation like `not success`, missing comparison proof, or an unreviewed commit change; requiring exact `compareMatches` plus negation-free positive summary text prevents premature merge readiness.

## Consequences

- Any Assignment producer emitting a retired key outside the 30-key kernel fails immediately with `document.frontmatter.unknown` and a concrete field removal/replacement hint.
- Dispatch prompts can omit `delegation` for standard leaf roles without losing the `"forbidden"` default.
- Operators, `pm`, `pm-iteration`, and `orche` share one deterministic, read-only, root-free `mstar pr checks` / `mstar_pr` (`action: "checks"`) probe with structured `activeBlockers` instead of re-implementing `gh` polling logic.
- Non-default bots that do not publish an HTML marker comment pass `markerPrefix: ""` (the default when `botCheck !== "mstar-inspector review"`), which settles strictly on a `completed`/`success` check run matching the live head SHA.
