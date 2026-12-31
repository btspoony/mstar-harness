# PM Acceptance (L4)

Extends `skills/pm/SKILL.md`; read before acceptance/`Done`. `pm` signs off; specialists give evidence.

## Evidence-first procedure

1. Direct Contract is the default: Goal Contract + Pre-impl Falsifiers + Locked Failing Black-Box Tests → Implement → one bounded read-only `verifier` (default model) → `Review-Once`; no run registration, SDD workspace or acceptance report is needed; this report covers activated lifecycles only. Strict Review-Once: PR-bot repos have zero local static seats after writing and no local static re-review of bot-fix deltas after PR open; no-bot/offline repos may run one unified `code-reviewer`. High-risk designs may take one pre-write challenge.
2. Verify `plan_id`, `Review cwd`/`Worktree path`, `Working branch`, `Review range / Diff basis` against locked review scope and checkout with text-identical fields; fix scope or integrate via coordinator, never switch tracks. Check the plan's `## Review Gate Summary` line `ADR: <path|none>`: a named implemented record exists in the delivery branch, or the line is `none`.
3. Read L1/verifier reports, SDD evidence, CI and prior acceptance/QA reports; verdicts are not runtime logs; scores or approval never satisfy an AC or replace missing/failed/stale observations.
4. Map each required AC (goal -> AC -> task -> evidence) with revisions and coverage state/reason, never inferred. Reuse evidence only with matching input identity (`scoped-check`); surfaces/CP per `mstar-phase-gates/references/verification.md`; later HEADs invalidate only affected claims.
5. Fill named gaps only under § Narrow acceptance-execution exception or return a bounded evidence task to its owning session; before `Done`/close run `mstar verify status --run <id>` and resolve memos via `mstar verify resolve-memo --run <id>` (coordinator seat only; `fixed-and-reverified` needs the latest post-failure `on-track` attempt for the CP, `owner-waived` non-empty `--reason` + active Owner receipt, `plan-reopened` does not waive). Incomplete verification soft-lands as `recovery.warnings`; preserve failures and mark unsupported ACs unverified.
6. Findings cleanup/disposition → `mstar-artifacts/references/severity-and-findings.md`; `Approve with residuals`/open issues disclose severity, tracking, owner/target and blocker-defer status; close only with verified disposition; waivers keep `pm` + user/architect alignment; reviewers never close issues or mark Done.
7. Land the report and AC mapping in the plan's `## PM Acceptance Summary`, then run completion with review and route proof; Done does not discharge delivery.

## Independent evidence

Async verdicts: `on-track`, `impl-drift`, `prototype-drift`, `goal-or-assumption-break`, `evidence-missing`. Blind `verifier` sessions are independent (no design/implementation/advisory contribution). Packet inputs/exclusions/eligibility/missingness → `mstar-verification/references/shared/evidence-contract.md` § Blind packet and `mstar-roles/references/verifier-methods.md` § Blind packet; async shadow-diff → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification.

Supply only the dispatch envelope; record eligibility out of band (family, cross-family limit, session independence, truncation); unobservable independence yields a named gap, never a blind pass. Build via `mstar verify`.

## Narrow acceptance-execution exception

`pm` may run one short bounded check for a named AC/evidence gap: state AC, command, selector, checkout, expected observable and bound before; record outcome/provenance after; reuse covered evidence.

- No product-code edits, test authoring, long suites, unrestricted verification, deployment or specialist ops — delegate those; full-suite permission stays user-owned. Devices, deployments, live providers, named accounts and installed artifacts need authorized independent `mstar-e2e`; owner-confirmed `visual` + `final` authorizes local build/serve capture; scope → `mstar-harness-core` § 定向执行与验证边界.

## Retained evidence / provenance

Retained evidence keeps its original command, scope and outcome. Pre-fix failures stay failed; failed/incomplete/unknown-scope evidence stays unverified; coverage is reviewer judgment; preserve prior QA authorship/actors/timestamps; never relabel historical evidence PM-executed.

## Coverage and stopping

Required AC scope only: out-of-scope evidence (e.g. optional usage/counters) is not a gap and supports no savings/efficiency/adoption claim. A bounded check stops at its bound; add `Truncated coverage: <bound; unchecked ACs/interfaces>` to `## Scope` only when cut; bound stops preserve failures.

- Required AC unsupported/unaligned, wrong attribution or format-only pass → `Blocked` or fix attribution; format never repairs attribution.
- `visual`+`final` block incomplete/failed/other build/head/one-sided/staled → `Blocked` or finding; repair/recapture, one-sided match is no pass; non-final cadence lacking packet/paired Base/CP → finding, no final capture/PR demanded.
- Witnessed failure, review missing/truncated/cross-family/contaminated/unobservable, or `abstained` without human rating → retain failure/finding; unresolved coverage, never blind pass, `missing` stays unmet; human rating reads `human-rated` + reference, covering that dimension only.
- Clean subset (`findings: []`) with required ACs unverified → not pass/Done; finish uncovered scope.

## Report landing and durable summary (activated lifecycle only)

When a lifecycle/ledger is active, write `{SDD_DIR}/review/pm-acceptance.md`; retain raw evidence and per-AC result, applicability, gaps, reuse, issue dispositions and report pointer in the plan's `## PM Acceptance Summary` (`mstar-artifacts/references/plan-files-and-reports.md`). `mstar lint <report> --type acceptance --profile mstar` validates it. Direct Contract records equivalent evidence in its task/PR completion.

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

Completion lands the verdict in the plan's `## PM Acceptance Summary` and sets front matter `status: Done`; closeout (`mstar run archive`) runs only after delivery merge per Run Close Out, never at plan acceptance. Absent/non-pass/imperfect reports soft-land as `recovery.warnings[]`; open `coordination.steering-unresolved` and safety guards hard-refuse.

Acceptance defaults to `pm-acceptance`; `acceptanceGate`/`--acceptance-gate` are retired and acceptance is never an owner selector. The execution-state mandatory-row recovery mode is retired: recover through the run ledger and `mstar run track --run <id>`, preserve readable historical QA evidence, and never recreate store-backed completion rows or aliases.
