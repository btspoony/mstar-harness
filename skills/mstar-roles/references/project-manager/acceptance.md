# PM Acceptance (L4)

Extension of `references/project-manager.md`. Read before acceptance or plan `Done`, for every feature size, bug fix, UI change, residual-bearing plan, ops deliverable and report-only route. The primary PM alone owns acceptance and sign-off; specialists supply evidence, never a second acceptance authority. L1 implementation, L2 task review and independent L3 QC remain separate.

## Evidence-first procedure

1. Confirm Prepare/Execute prerequisites and the registered completion route. Keep required L3 review and any selected L2 task review; report-only work may skip plan QC only when no implementation/test/config artifacts were committed, with an explicit reason.
2. Verify `plan_id`, `Review cwd` / `Worktree path`, `Working branch` and `Review range / Diff basis` against the locked QC scope and actual checkout. Use text-identical scope fields for the same change. Do not switch to another track to collect missing changes; integrate through the authorized coordinator flow or correct the scope first.
3. Read L1 Completion Reports, SDD verification evidence, relevant CI and prior acceptance/QA reports. QC reports supply findings and review verdicts, not runtime-test logs. A QC approval, a green review, a positive rating or any score never satisfies an AC or promotes a missing, failed, partial or stale required observation.
4. Map every required AC per goal item using the report table below, as the chain goal item → AC → task(s) → evidence record: a supported criterion set never stands in for a goal item no evidence reached, and each row records the applicable revisions plus the independent review coverage that judged it — its state and reason, never inferred from a verdict (§ Independent product evidence owns the reviewer limit and its out-of-band family record). Reuse relevant evidence with its original input identity and applicability reason. Non-executable docs/policy may use `scoped-check` (`mstar-sdd/references/file-handoffs.md`), not a fabricated test run. A later HEAD or fix invalidates only affected evidence, not the whole evidence set; recheck only the invalidated claim and route that gap to its owning session. A plan declaring `verification_surface: visual` with `verification_cadence: final` maps its final task's scenario blocks (`mstar-sdd/references/file-handoffs.md` § Verification evidence) against the accepted head and build: each block's recorded `Criterion`, `Contract revision`, `Prototype revision`, `Contract result`, `Prototype result`, head, build, outcome, before-state handling, coverage statement and retained local artifact are what acceptance reads — the two results against the revisions the plan declares and each other, judged separately — and no published URL is required at this gate — publishing that evidence on the PR and verifying its links belong to the publisher before merge-ready; `behavioral` maps deterministic probe/test evidence, and `none` maps the plan's non-surface evidence; neither owes a scenario block or a capture, and a `screenshot`/`video` criterion under either surface is a plan defect rather than acceptance evidence. Declaration semantics → **`mstar-phase-gates/references/verification.md`**. A verified checkpoint observation tagged for its CP scope is reusable L4 evidence under the same rule, invalidated only when a later commit touches that scope (`mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints). Before plan `Done` and workflow close, refuse L4 sign-off while any Steering Memo for the workflow lacks a recorded PM disposition (`fixed-and-reverified` | `plan-reopened` | `owner-waived`) with explicit recovery (`mstar-verification/references/shared/async-sidecar.md` § Steering and PM disposition gate).
5. Fill only named gaps under the execution exception below, or return a bounded evidence-producing task to the owning dispatched session (PR feedback routing and unavailable-owner recovery → `mstar-dispatch-gates` § PR feedback ownership (PM only)). For first-time evidence requiring another specialty, assign the appropriate dev/ops specialist under the boundaries below without transferring PR repair ownership. Preserve every observed failure and mark unsupported ACs unverified; neither missing evidence nor a clean checked subset is a whole-scope pass.
6. Apply findings cleanup and issue disposition rules from `mstar-artifacts/references/status-and-residuals.md`. `Approve with residuals` and open issues do not select another acceptance route: disclose each issue, severity, tracking location, owner/target and blocker-defer status. Close only with verified disposition evidence; waivers retain PM + user/architect alignment. QC reviewers do not close issues or mark Done.
7. Land the report, preserve its compact AC mapping in the main plan's `## PM Acceptance Summary`, then use the ordinary primary-coordinator completion operation with independent QC and declared-route proof. Row Done does not discharge workflow delivery obligations.

## Independent product evidence

When using a blind `verifier`, start a fresh session with no contribution to this design, implementation or advisory review. Supply only the required dispatch envelope and three neutral inputs: the confirmed Goal Contract with its revision; the applicable confirmed prototype revision or `N/A`; and a per-criterion evidence package that lists each locked criterion once with its goal item, definition, evidence type, revision and actual evidence or explicit `missing`. Include redacted user-visible inputs/outputs with stable artifact references. Exclude source, diffs, identities, any plan narrative, task report, self-assessment or solution narrative, previous verdicts or scores, and any operator rating or `mstar-feedback` export; an inclusion is contamination, not evidence. Missing observations stay missing. The async sidecar's shadow-diff packet grows this to four inputs — frozen Goal Contract revision, applicable confirmed prototype revision or `N/A`, Base Observation Bundle, and CP-k Observation Bundle plus In-slice claims and Deferred exclusions — with three comparisons (`CP vs. Base`, `CP vs. Goal`, `CP vs. Prototype`) and four return states; pointer → `mstar-verification/references/shared/async-sidecar.md` § Blind diff verification and `mstar-roles/references/verifier-methods.md` § Blind packet.

Record reviewer eligibility out of band, never inside the packet: the reviewer model family's identity or the reason it is unavailable, any `cross-family` limitation with its reason, session independence and any truncation. If a cross-family reviewer is unavailable, prior involvement exists, the packet is contaminated or truncated, or family or session independence is unobservable, record the reason and uncovered claims; never treat the pass as blind.

Build the packet and judge missingness through the loaded `references/verifier-methods.md` § Blind packet; dimensional ratings, when requested, follow `mstar-verification/references/evaluation/scoring-rubric.md`. Keep the returned observations separate from the author's evidence. Reconcile each disputed claim against the same revisions and original artifacts in the existing AC mapping. Self-assessment or operator feedback cannot replace that evidence, and a blind report never changes the existing QC selection or acceptance route. Resolve a real product mismatch or missing required proof before passing that criterion. The report and any score it returns inform judgment; they never supply missing execution evidence, substitute for an evidence record, or replace QC or PM sign-off.

## Narrow acceptance-execution exception

PM may directly perform a short, bounded acceptance check for a named AC/evidence gap. Before execution, name the AC, exact command or static/manual procedure, selector, checkout/environment, expected observable result and stopping bound; record the actual outcome and provenance afterward. Reuse covered evidence instead of re-running it. This exception does not permit product-code edits, test authoring, implementation, long-running suites, unrestricted verification, deployment or specialist environment work. Delegate those actions to the owning dispatched session, or to a first-time specialist evidence assignment where step 5 allows one; PM still accepts the result. Local full-suite permission remains user-owned and execution belongs to a separately assigned implementer/ops action, never this exception.

Scope/authorization authority → `mstar-harness-core` § 定向执行与验证边界. Devices, deployed environments, live providers, named/authenticated accounts and installed artifacts require an explicitly authorized independent `mstar-e2e` workflow with ops execution; a plan's owner-confirmed `verification_surface: visual` with `verification_cadence: final` instead authorizes its final deterministic local build/serve click-through. Development ACs demanding live APIs/provider receipts, named/authenticated hosts/accounts, installed plugins/artifacts or real-environment proof must be corrected during Prepare to isolated fixtures, relevant unit/component/integration checks or locally built CLI/MCP evidence. Record unverified real-environment behavior honestly; do not restore a development gate for it.

## Retained evidence and historical provenance

The command and observed result in the task report are evidence; retaining output is optional. When a log is cited, read it without re-running the command and assess its integrity, outcome, coverage and applicability to the target (`mstar-sdd/references/file-handoffs.md` § Optional retained output). Cite the log and verification round, or the manual report/CI citation with its provenance.

- Preserve the original command, scope and outcome. A pre-fix failure remains failed and needs separate passing proof for the affected AC.
- Record the reason for reuse; unchanged tested behavior or docs-only changes may permit it, while changed runtime, configuration, fixtures or dependencies identify only affected gaps. Failed, incomplete or unknown-scope evidence remains unverified.
- Coverage is reviewer judgment, not an automatic log verdict. Inspect logs and code where skips or behavior coverage matter; assumptions about environment or dependencies are not completeness proofs.

- Preserve prior QA report authorship, completion actors, timestamps and stored records. Historical evidence may support current acceptance with an explicit applicability judgment; it is never relabeled as PM-executed verification.

## Coverage and stopping

Keep acceptance scoped to the required ACs and directly affected interfaces. Evidence a task's declared scope never owed, such as optional host usage or cost counters, is absent scope rather than a gap; a required observation nobody produced is one. A bounded check stops at its declared bound. Record `Truncated coverage: <actual bound; unchecked ACs/interfaces>` in `## Scope` only when coverage was actually cut; omit the line entirely otherwise. Never invent file counts or elapsed time. A bound stop preserves witnessed failures and supported outcomes and is not an `Unconfirmed` evidence-channel failure.

| Readback | Acceptance consequence / recovery |
| --- | --- |
| Every required AC has relevant supported passing evidence | Acceptance may pass after QC, cleanup and declared-route prerequisites hold |
| Optional host usage or cost counters unavailable, or outside the task's declared scope | Absent scope, not a gap: the record may support its ACs, but no savings, efficiency or adoption claim |
| Required AC unsupported, evidence channel unavailable, or alignment unverified | `Blocked`; identify the AC, exact gap and bounded remaining check or corrected checkout/scope |
| A record attributes its result to the wrong task, goal item or revision, or its format and structure checks passed while the attribution did not | Correction required before it maps to a criterion; a passing format check never repairs attribution |
| A named `visual` + `final` scenario block is missing, failed, blocked, captured from another build/head, records neither a before state nor the reason one is unavailable, states no coverage, or has no local artifact retained at its recorded path | `Blocked`; repair or recapture the named scenario and reconsider only invalidated evidence |
| A `visual` + `sync-checkpoint` or `visual` + `async-sidecar` criterion lacks its Verification Checkpoint packet or paired Base/CP sidecar evidence | Finding on the affected criterion per that cadence's evidence contract; never demand a final local-capture task or PR publication for a non-final cadence |
| A scenario block matches one baseline but reports mismatch or `missing` against the other, names a revision the plan does not declare, or carries a comparison a later prototype change staled | Finding on the affected criterion: keep the observed result, repair or recapture that comparison, and never read a one-sided match as a pass |
| Witnessed AC failure | Retain failed outcome and finding; assign the affected fix/check, then reconsider only invalidated evidence |
| Independent product review `missing`, `truncated` or `cross-family-unavailable`, contaminated or of unobservable independence | Unresolved coverage: record that state and its reason in the mapping together with the criteria it left uncovered; the review gap is never read as a blind pass, and a criterion whose own evidence is `missing` stays unmet |
| `abstained` dimension, with or without a human rating on the same evidence | Without a human rating it stays unresolved coverage; a human rating on exactly that evidence records `human-rated` with a reference to that rating and covers the dimension — never a blind conclusion or a criterion's proof, so a criterion whose evidence is `missing` stays unmet |
| Clean checked subset, including `findings: []`, with required ACs unverified | Not a full pass and never Done; finish the named uncovered scope |

## Report landing and durable summary

Write `{SDD_DIR}/review/pm-acceptance.md` by default, or an explicitly chosen same-directory basename. The report is named after its gate, not a reviewing seat: acceptance is the primary project-manager's duty. No named output path is not an exemption: acceptance is never conversation-only. Retain the raw report while the gate is active. Before Done, preserve per-AC evidence/result, applicability, coverage/gaps, reused versus new checks, issue dispositions and the exact report pointer in the main plan's `## PM Acceptance Summary` (`mstar-artifacts/references/plan-files-and-reports.md`). Reuse that summary, not a second archive or manifest.

The report opens with its front matter, and `mstar lint <report> --type acceptance --profile mstar` validates those four keys against the `pm-acceptance` document schema before the report is cited as evidence.

```markdown
---
plan_id: <plan-id>
gate: pm-acceptance
verdict: <Approve | Approve with residuals | Request Changes | Needs Discussion>
generated_at: <ISO-8601 date-time, e.g. 2026-11-26T08:00:00Z>
---

# PM Acceptance Report

## Scope
- Acceptance owner: project-manager
- Acceptance gate: pm-acceptance
- plan_id: <plan-id>
- Review range / Diff basis: <locked scope>
- Working branch (verified): <branch>
- Review cwd (verified): <actual checkout root>

## Acceptance Criteria (AC → evidence → result)
| AC | goal items | task(s) | declared evidence type | evidence record | result | applicability and gaps |
| --- | --- | --- | --- | --- | --- | --- |

## QC and issue dispositions
## Reused evidence / newly executed checks
## Findings
## Not tested / verification gaps
## Acceptance decision
```

Map every required AC honestly: take `goal items` and the declared `evidence type` from the criterion's plan row, `task(s)` from the tasks whose `Satisfies:` line names the criterion, the `evidence record` that actually carries the result (command and observed outcome, retained log, report part or CI citation, with its provenance), and `result` from what that record shows, never from a re-reading of prose. The `applicability and gaps` cell names the revisions the record covers, the review-coverage state and its reason, any out-of-band reviewer limit and the remaining gaps. A contract or prototype comparison belongs to the evidence record that produces it; where that record carries one, acceptance reads both results against the plan-declared revisions, and a comparison is never asked for ahead of its producer — a criterion whose declared evidence type is `trace` or `manual checklist` is judged on its own record, not on a capture it never owed. `report-only` is a delivery kind, not an acceptance mode: PM accepts the scoped specialist report against its criteria and registered completion policy. An advisory filename alone confers no pass or Done authority.

## Public completion and recovery

Completion records the `acceptance: {gate: "pm-acceptance", decision: "pass", report: "<real report path>"}` carrier. A completion stored before the rename carries `qa` in the same position and reads through one read-side acknowledgement; writes emit only `acceptance`, and there is no alias. Missing report or non-pass evidence cannot complete; supply the real passing report after closing the named evidence gap, then retry the same completion entry. The retired `acceptanceGate` / `--acceptance-gate` prepare option is gone; acceptance is always fixed to `pm-acceptance`, never an owner selector, and no separate acceptance mode is used.

New/default prepare uses PM Acceptance. Retired `mandatory` submissions must retry with `pm-acceptance`. For an existing active row still configured as `mandatory`, use ordinary `mstar plan prepare --workflow <workflow-id> --plan <plan-id>` (which records `pm-acceptance`), then resubmit PM acceptance evidence through ordinary completion. Prepare preserves progress, issues, source metadata and unrelated rows; never repair SQL or rewrite completed history. Completed historical QA reports/configurations remain truthful readable evidence, not a live alternative route.

An exact retry of an already committed historical `mandatory` completion may replay its original receipt with the same operation ID and payload; it creates no new acceptance and does not change the report's authorship. New `mandatory` completions remain refused.
