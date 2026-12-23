# PM Acceptance (L4)

Extension of `skills/pm/SKILL.md`; read before acceptance or plan `Done` on every route (report-only included). Primary `pm` alone owns acceptance/sign-off; specialists supply evidence, never a second authority; L1/L2/L3 stay separate.

## Evidence-first procedure

1. Confirm Prepare/Execute prerequisites and registered completion route, keeping required L3/selected L2 review; report-only skips plan QC only without committed implementation/test/config artifacts and a stated reason.
2. Verify `plan_id`, `Review cwd`/`Worktree path`, `Working branch`, `Review range / Diff basis` against locked QC scope and actual checkout with text-identical fields; fix scope or integrate via coordinator, never switch tracks.
3. Read L1 reports, SDD evidence, CI and prior acceptance/QA reports; QC verdicts are not runtime logs; scores, green reviews or QC approval never satisfy an AC or replace missing/failed/stale observations.
4. Map every required AC per goal item (goal -> AC -> task -> evidence) with revisions and review-coverage state/reason (never inferred from a verdict; § Independent evidence).
   - Reuse evidence with input identity (`scoped-check` per `mstar-sdd/references/file-handoffs.md`); map surfaces/CP reuse per `mstar-phase-gates/references/verification.md`; later HEADs invalidate only affected claims.
5. Fill named gaps only under § Narrow acceptance-execution exception or return a bounded evidence task to its owning session; before `Done`/close run `mstar verify status --workflow <id> [--plan <id>]` and resolve memos via `mstar verify resolve-memo`.
   - Incomplete verification soft-lands as `recovery.warnings` (`verification.incomplete`); only `coordination.steering-unresolved` hard-refuses; preserve failures, mark unsupported ACs unverified, and never pass whole scope from a checked subset.
6. Apply findings cleanup/issue disposition per `mstar-artifacts/references/status-and-residuals.md`; `Approve with residuals`/open issues disclose severity, tracking, owner/target and blocker-defer status; close only with verified disposition; waivers keep `pm` + user/architect alignment; QC reviewers never close issues or mark Done.
7. Land the report when supplied and keep its compact AC mapping in the plan's `## PM Acceptance Summary`, then run ordinary coordinator completion with QC and declared-route proof.
   - At `plan done`, absent/imperfect local reports soft-land as `recovery.warnings[]`; only open undisposed Steering Memos and safety/lock/containment guards hard-stop; row Done does not discharge delivery.

## Independent evidence

Blind `verifier` sessions are independent (no design/implementation/advisory contribution). Packet inputs/exclusions/eligibility/missingness belong to `mstar-verification/references/shared/evidence-contract.md` § Blind packet and `mstar-roles/references/verifier-methods.md` § Blind packet; async shadow-diff → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification; async states: `on-track`, `impl-drift`, `prototype-drift`, `goal-or-assumption-break`, `evidence-missing`.

- Supply only the dispatch envelope; record eligibility out of band (model family, cross-family limit, session independence, truncation); unobservable independence yields a named gap, never a blind pass. Build via `mstar verify`.

## Narrow acceptance-execution exception

`pm` may run one short bounded check for a named AC/evidence gap: state AC, command, selector, checkout, expected observable and stopping bound before; record outcome/provenance after; reuse covered evidence.

- No product-code edits, test authoring, implementation, long suites, unrestricted verification, deployment or specialist environment work — delegate those while `pm` accepts; full-suite permission stays user-owned. Devices, deployed environments, live providers, named accounts and installed artifacts need authorized independent `mstar-e2e`; owner-confirmed `verification_surface: visual` + `verification_cadence: final` authorizes local build/serve click-through; scope → `mstar-harness-core` § 定向执行与验证边界.

## Retained evidence / provenance

Log/reuse/provenance rules → `mstar-sdd/references/file-handoffs.md` § Optional retained output. Preserve original command/scope/outcome; pre-fix failures stay failed; failed/incomplete/unknown-scope evidence stays unverified; coverage is reviewer judgment; preserve prior QA authorship/actors/timestamps and never relabel historical evidence PM-executed.

## Coverage and stopping

Required AC scope only: out-of-scope evidence (e.g. optional usage/counters) is not a gap and makes no savings/efficiency/adoption claim. A bounded check stops at its bound; add `Truncated coverage: <bound; unchecked ACs/interfaces>` to `## Scope` only when cut; bound stops preserve witnessed failures.

- Required AC unsupported/unaligned, wrong attribution or format-only pass → `Blocked` or fix attribution; a format pass never repairs attribution.
- `visual`+`final` block incomplete/failed/other build/head/one-sided/staled → `Blocked` or finding; repair/recapture, one-sided match is no pass; non-final cadence lacking packet/paired Base/CP → finding, no final capture/PR demanded.
- Witnessed failure, review missing/truncated/cross-family/contaminated/unobservable, or `abstained` without human rating → retain failure/finding; unresolved coverage, never blind pass, `missing` criterion stays unmet; human rating on that evidence reads `human-rated` + reference and covers only that dimension.
- Clean subset (`findings: []`) with required ACs unverified → not pass/Done; finish uncovered scope.

## Report landing and durable summary

Write `{SDD_DIR}/review/pm-acceptance.md` by default or same-directory basename, named after gate not seat; retain raw report while active and keep per-AC evidence/result, applicability, coverage/gaps, reuse, issue dispositions and report pointer in the plan's `## PM Acceptance Summary` (`mstar-artifacts/references/plan-files-and-reports.md`). `mstar lint <report> --type acceptance --profile mstar` validates front matter (`completion.acceptance-advisory`).

Map honestly: `goal items`/`evidence type` from criterion row, `task(s)` from tasks naming it, `evidence record`/`result` from the actual record (never prose); `applicability and gaps` names revisions, coverage state/reason, reviewer limit and gaps; `report-only` accepts the scoped specialist report under its completion policy.

```markdown
---
plan_id: <plan-id>
gate: pm-acceptance
verdict: <Approve | Approve with residuals | Request Changes | Needs Discussion>
generated_at: <ISO-8601 date-time>
---
# PM Acceptance Report
## Acceptance Criteria (AC -> evidence -> result)
```

## Public completion and recovery

Completion records `acceptance: {gate: "pm-acceptance", decision: "pass", report: "<real report path>"}` only for a passing report/decision; never record `pass` otherwise. Pre-rename completions carry `qa` through one read-side acknowledgement; writes emit only `acceptance`. Absent/non-pass/lint-imperfect reports soft-land as `recovery.warnings[]` (`completion.qc-advisory`/`completion.acceptance-advisory`); open `coordination.steering-unresolved` and safety guards hard-refuse.

Prepare defaults to `pm-acceptance`; `acceptanceGate`/`--acceptance-gate` are retired and acceptance is never an owner selector. Active `mandatory` rows recover via `mstar plan prepare --workflow <id> --plan <id>` then resubmit completion, preserving progress/issues/metadata; historical QA records stay readable evidence; exact retry of a committed historical `mandatory` completion may replay its receipt (same operation ID/payload); new `mandatory` completions refuse.
