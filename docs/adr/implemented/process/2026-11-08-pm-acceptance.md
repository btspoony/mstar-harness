# ADR: PM owns evidence-backed acceptance without a QA role

Status: implemented — PM Acceptance is the sole acceptance responsibility; independent QC is unchanged.
Date: 2026-11-08
Scope: Runtime roles, acceptance policy and completion evidence

## Problem

A separate acceptance-only QA seat reconstructs context already held by the primary PM and adds a serial dispatch/report handoff. That handoff is not independent code review and does not itself add runtime proof. Removing the seat without retaining its evidence duties would instead make QC approval or an implementer's summary appear sufficient for acceptance.

## Decision

The primary PM owns L4 acceptance for every delivery scope. Each required AC maps to relevant reproducible evidence, original input identity, an honest result and target-applicability reasoning. L1 implementation evidence, a selected fresh L2 task review and independent L3 QC retain their distinct duties. QC verdicts are review evidence, not test logs. Residual cleanup, risk acceptance and separately authorized real-environment/E2E work keep their existing authority boundaries.

PM reuses applicable evidence and may fill a named gap with a short bounded acceptance check. This exception does not authorize implementation, test authoring, long suites or specialist ops; existing dev/ops roles supply that evidence while PM retains sign-off. Procedures and the report template have one owner: `skills/mstar-roles/references/project-manager/acceptance.md`.

The existing `qa: {gate, decision, report}` completion carrier remains, restricted for new submissions to `pm-acceptance`, `pass` and a real report. Optional `qaGate` is a checked fixed value, not another route. Completed QA evidence retains its actual authorship and timestamps. Active retired-gate configurations transition through ordinary prepare and completion retry, preserving progress, issues, source metadata and unrelated rows rather than repairing storage manually.

## Alternatives considered

- **Keep risk-tiered QA dispatch:** preserves the context reconstruction and alternate acceptance owner precisely for medium/bugfix/UI/residual work, contrary to the single-owner decision.
- **Rename QA or have QC accept:** changes the label or collapses independent review into acceptance without adding evidence. Neither solves the handoff or provenance problem.
- **Let PM execute all verification:** avoids dispatch but absorbs specialist implementation/environment authority and long-running work. A bounded gap-check exception is sufficient instead.
- **Rename the complete evidence transport:** creates broad API/storage churn unrelated to acceptance ownership. Keeping a historical carrier spelling does not keep a live role or dispatch alias.

## Consequences

PM bears explicit acceptance accountability and must not pass missing, failed or partially covered criteria. Specialist reports remain evidence inputs, never a replacement acceptance authority. Removing a separate seat reduces context transfer, not evidence requirements; model compliance still needs evaluation and cannot be established by static policy searches. Historical reports remain readable without falsely claiming PM executed them. Future changes must not reintroduce risk-triggered QA dispatch or reinterpret QC approval as runtime proof.

## Addendum (2026-12-31)

PM ownership of evidence-backed L4 acceptance and the rejection of a separate acceptance-only QA seat remain the standing rule (`skills/pm/SKILL.md`, `skills/mstar-roles/references/code-reviewer.md` distinguishing L2 code review from PM Acceptance). Specific v5/v6 carriers and procedure paths above have drifted:

- **Procedure home moved.** `skills/mstar-roles/references/project-manager/acceptance.md` is deleted; the PM Acceptance procedure and report template live in `skills/pm/references/acceptance.md`, and plan-level summaries live in `## PM Acceptance Summary` (`skills/mstar-artifacts/references/plan-files-and-reports.md`). `mstar lint <report> --type acceptance --profile mstar` (`acceptance` in `LintType` in `packages/commands/src/families/validation.impl.ts`) remains a live report check.
- **Retired store carrier and flags.** The `store.db` completion rows (`qa` column renamed to `acceptance`), optional `qaGate` and `acceptanceGate` / `--acceptance-gate` flags and "prepare and completion retry" over execution-store rows are retired with the execution store; `skills/pm/references/acceptance.md` explicitly notes `acceptanceGate` / `--acceptance-gate` and the store mandatory-row recovery are retired. L3 independent QC tri mentioned in Decision is superseded by Strict Review-Once (`2026-12-28-contract-verify-review-once.md`); review bots and bounded review seats supply review evidence, never acceptance sign-off. Open Steering Memos remain a hard refusal (`coordination.steering-unresolved`) on run landing and PR merge rather than soft-landable gaps.
