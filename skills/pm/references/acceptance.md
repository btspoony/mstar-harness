# PM Acceptance (L4)

Extends `skills/pm/SKILL.md`; read before acceptance or `Done` on every route. `pm` alone signs off; specialists supply evidence, not authority; L1/L2/L3 stay separate.

## Evidence-first procedure

1. Confirm prerequisites and route: bounded single-issue / single-module low-risk fixes use `mstar-core` → fast read-only independent `verifier` → PM Acceptance, no mandatory blocking dual-seat QC; expanded scope/risk keeps L3/selected L2 review. Tier → `references/routing-and-dev-allocation.md`. Report-only skips plan QC only without committed implementation/test/config artifacts, with reason.
2. Verify `plan_id`, `Review cwd`/`Worktree path`, `Working branch`, `Review range / Diff basis` against locked QC scope and checkout with text-identical fields; fix scope or integrate via coordinator, never switch tracks.
3. Read L1/verifier reports, SDD evidence, CI and prior acceptance/QA reports; verdicts are not runtime logs; scores, green reviews or approval never satisfy an AC or replace missing/failed/stale observations.
4. Map each required AC (goal -> AC -> task -> evidence) with revisions and coverage state/reason, never inferred. Reuse evidence with input identity (`scoped-check` per `mstar-sdd/references/file-handoffs.md`); surfaces/CP per `mstar-phase-gates/references/verification.md`; later HEADs invalidate only affected claims.
5. Fill named gaps only under § Narrow acceptance-execution exception or return a bounded evidence task to its owning session; before `Done`/close run `mstar verify status --workflow <id> [--plan <id>]` and resolve memos via `mstar verify resolve-memo`. Incomplete verification soft-lands as `recovery.warnings` (`verification.incomplete`); preserve failures and mark unsupported ACs unverified.
6. Findings cleanup/disposition → `mstar-artifacts/references/status-and-residuals.md`; `Approve with residuals`/open issues disclose severity, tracking, owner/target and blocker-defer status; close only with verified disposition; waivers keep `pm` + user/architect alignment; QC reviewers never close issues or mark Done.
7. Land the supplied report and keep its compact AC mapping in the plan's `## PM Acceptance Summary`, then run ordinary coordinator completion with QC and declared-route proof; row Done does not discharge delivery.

## Independent evidence
+
+Async verdicts: `on-track`, `impl-drift`, `prototype-drift`, `goal-or-assumption-break`, `evidence-missing`. Blind `verifier` sessions are independent (no design/implementation/advisory contribution). Packet inputs/exclusions/eligibility/missingness → `mstar-verification/references/shared/evidence-contract.md` § Blind packet and `mstar-roles/references/verifier-methods.md` § Blind packet; async shadow-diff → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification.

Supply only the dispatch envelope; record eligibility out of band (family, cross-family limit, session independence, truncation); unobservable independence yields a named gap, never a blind pass. Build via `mstar verify`.

## Narrow acceptance-execution exception

`pm` may run one short bounded check for a named AC/evidence gap: state AC, command, selector, checkout, expected observable and bound before; record outcome/provenance after; reuse covered evidence.

- No product-code edits, test authoring, implementation, long suites, unrestricted verification, deployment or specialist ops — delegate those; full-suite permission stays user-owned. Devices, deployments, live providers, named accounts and installed artifacts need authorized independent `mstar-e2e`; owner-confirmed `visual` + `final` authorizes local build/serve capture; scope → `mstar-harness-core` § 定向执行与验证边界.

## Retained evidence / provenance

Rules → `mstar-sdd/references/file-handoffs.md` § Optional retained output. Preserve original command/scope/outcome; pre-fix failures stay failed; failed/incomplete/unknown-scope evidence stays unverified; coverage is reviewer judgment; preserve prior QA authorship/actors/timestamps; never relabel historical evidence PM-executed.

## Coverage and stopping

Required AC scope only: out-of-scope evidence (e.g. optional usage/counters) is not a gap and supports no savings/efficiency/adoption claim. A bounded check stops at its bound; add `Truncated coverage: <bound; unchecked ACs/interfaces>` to `## Scope` only when cut; bound stops preserve failures.

- Required AC unsupported/unaligned, wrong attribution or format-only pass → `Blocked` or fix attribution; format pass never repairs attribution.
- `visual`+`final` block incomplete/failed/other build/head/one-sided/staled → `Blocked` or finding; repair/recapture, one-sided match is no pass; non-final cadence lacking packet/paired Base/CP → finding, no final capture/PR demanded.
- Witnessed failure, review missing/truncated/cross-family/contaminated/unobservable, or `abstained` without human rating → retain failure/finding; unresolved coverage, never blind pass, `missing` criterion stays unmet; human rating on that evidence reads `human-rated` + reference, covering that dimension only.
- Clean subset (`findings: []`) with required ACs unverified → not pass/Done; finish uncovered scope.

## Report landing and durable summary

Write `{SDD_DIR}/review/pm-acceptance.md` by default or same-directory basename (gate-named, not seat); retain raw report while active; keep per-AC evidence/result, applicability, coverage/gaps, reuse, issue dispositions and report pointer in the plan's `## PM Acceptance Summary` (`mstar-artifacts/references/plan-files-and-reports.md`). `mstar lint <report> --type acceptance --profile mstar` validates front matter (`completion.acceptance-advisory`).

Map honestly: `goal items`/`evidence type` from criterion row, `task(s)` from naming tasks, `evidence record`/`result` from the actual record (never prose); `applicability and gaps` names revisions, coverage state/reason, reviewer limit and gaps; `report-only` accepts the scoped specialist report under its completion policy.

```markdown
---
plan_id: <plan-id>
gate: pm-acceptance
verdict: <Approve | Approve with residuals | Request Changes | Needs Discussion>
generated_at: <ISO-8601 date-time>
---
# PM Acceptance Report
## Scope
- Acceptance owner `pm`; gate `pm-acceptance`; plan_id `<plan-id>`; Review range / Diff basis `<locked scope>`; Working branch `<branch>`; Review cwd `<checkout>` (verified)
## Acceptance Criteria (AC -> evidence -> result)
| AC | goal items | task(s) | declared evidence type | evidence record | result | applicability and gaps |
| --- | --- | --- | --- | --- | --- | --- |
## Findings / gaps
## Acceptance decision
```

## Public completion and recovery

Completion records `acceptance: {gate: "pm-acceptance", decision: "pass", report: "<real report path>"}` only for a passing report/decision. Pre-rename completions carry `qa` through one read-side acknowledgement; writes emit only `acceptance`. Absent/non-pass/imperfect reports soft-land as `recovery.warnings[]` (`completion.qc-advisory`/`completion.acceptance-advisory`); open `coordination.steering-unresolved` and safety guards hard-refuse.

Prepare defaults to `pm-acceptance`; `acceptanceGate`/`--acceptance-gate` are retired; acceptance is never an owner selector. Active `mandatory` rows recover via `mstar plan prepare --workflow <id> --plan <id>` then resubmit, preserving progress/issues/metadata; historical QA records stay readable evidence; exact retry of a committed historical `mandatory` completion may replay its receipt (same operation ID/payload); new `mandatory` completions refuse.
