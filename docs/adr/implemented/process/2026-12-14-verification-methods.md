# ADR: Separate evidence collection from independent product judgment in one verification skill

Status: implemented — both methods, role routing and the old-path cutover ship together; behavioral scenarios supplement structural checks, while live surface execution and model calibration remain bounded evidence.
Date: 2026-12-14
Scope: `mstar-verification`, evidence producers, `verifier`, and their handoff to PM Acceptance.

## Problem

A screenshot of a successful retry cannot distinguish one booking from two. Asking the same author for a confidence score does not fix the observation. Asking an independent reviewer to run the booking again changes the state and destroys the separation between producing evidence and judging it.

Before this decision, a producer found browser capture advice inside a phase gate, which said nothing about desktop or terminal observation. The verifier's functional method lived in a role file, its visual method in a design skill, and its five reporting dimensions had no common scale. Moving all of this into the verifier would give the wrong reader the operating instructions; copying it into each role would create several versions of the same rule.

## Decision

`mstar-verification` is one skill with two independently loaded methods. The dispatching workflow decides **who may act and where**; the skill supplies **how to obtain an observation** or **how to judge it**. Loading it grants no authority. It introduces no role, mandatory review round, command, service, store field or new report format.

### Existing roles own execution and judgment

| Work | Accountable actor | Limit |
|---|---|---|
| Local implementation evidence | The assigned `frontend-dev` for UI, or `fullstack-dev` / `fullstack-dev-2` for assigned behavior | Use the checks the task owes. PM names one producer per scenario. |
| Final local visual capture task (`visual` + `final`) | The existing implementation seat named by PM, normally `frontend-dev` | Only confirmed scenarios on the accepted source head. `behavioral` and `none` add no capture; non-final visual cadences use their own checkpoint or sidecar evidence contract; publication remains a delivery step. |
| Separately requested browser, device, provider, account, installed artifact or deployed environment | `ops-engineer` through `mstar-e2e` | Only the authorized target, scenarios and side effects. A missing local observation never authorizes this route. |
| Product judgment | `verifier` | Read supplied observations only; no product execution, captures, edits, delegation, QC or sign-off. |
| Acceptance and recovery | `project-manager` | Check each criterion and route evidence gaps, failures and design conflicts to their owners. |

`mstar-verification/SKILL.md` selects execution or evaluation from the assigned action. `references/execution/` owns scenario design, tool selection and surface practices; `references/evaluation/` owns functional and visual judgment, blind review and the rubric. Both use `references/shared/evidence-contract.md`. A verifier never loads execution to fill a gap, and an ordinary unit test does not load the skill.

### Execution selects a discriminating observation

The producer starts with the goal and criterion, names the smallest plausible wrong result, and selects evidence kind before tooling. It binds the authorized environment, build, revisions and data; prefers a reusable project driver; probes the chosen helper on a disposable target; and observes before state, driven steps and reached result. Persistence and transfer claims require an independent durable or receiving-side observation.

The surface practices cover browser stills and independent Playwright flow recording, native desktop and Electron through CUA Driver plus authorized CDP, TUI through a PTY, and CLI/API/plugin through invocation and durable state readback. External helpers remain optional and outside the `mstar-*` load order. Repair or `blocked` preserves the declared evidence kind; a still never substitutes for a flow video, and a fixture never substitutes for an installed product.

### Handoff preserves one observation with two views

The shared contract maps existing report fields rather than adding an evidence file. Producers retain scenario and criterion identity, revisions, declared kind, build/head, environment and tool version, inputs, before state, steps, expected and observed results, outcome, artifact references, coverage and exclusions. Owed, reached and compared states are counted separately. Reuse retains original provenance and invalidates only affected observations.

The full SDD report keeps `Contract result` and `Prototype result`; the E2E report keeps its scenario statuses. Neither is the blind packet. PM projects observations into the confirmed Goal Contract, applicable confirmed prototype, and one evidence entry per locked criterion. Source, identities, producer verdicts, prior scores and human labels stay out; reviewer eligibility is recorded separately. Contamination or unverifiable independence produces a gap or clean reassignment, not a blind result.

### Evaluation establishes facts before optional ratings

The verifier reconstructs or reads the promise, states falsifying observations, and checks each criterion against its declared evidence type. Functional judgment uses preconditions, postconditions, invariants and shortest breaking sequences. Visual judgment inspects goal fit before fidelity and challenges coverage, circular expectations and incomparable states. Goal and prototype results remain independent `match | mismatch | missing` observations.

When scoring is requested, the five existing dimensions use observable 0–4 anchors with no total. The lowest supported material case limits each dimension; insufficient evidence yields `abstained`, and non-applicable fidelity yields `N/A` with a reason. Human ratings are compared out of band, with agreement reported per dimension. Unmeasured agreement is `uncalibrated`; absent judge identity supports no cross-model claim. No score decides acceptance, priority or merge.

### Ownership and routing cutover

- `mstar-phase-gates/references/verification.md` keeps the orthogonal verification declaration, capture obligations, retention, head reconciliation, publication and recovery gates; tool selection moved to `mstar-verification`.
- `mstar-design-system` keeps prototype handoff, baseline convergence, parity and triage; its former visual-judgment reference is deleted, and `mstar-design-md` points judgment to the new skill.
- `verifier.md` keeps mission, independence, prohibitions and return duties. Its identity-owned `references/verifier-methods.md` carries the complete functional, claim-row and blind-packet procedure under every preset; `mstar-verification` supplies visual and scoring detail without a `mstar-design-system` dependency.
- Producers select `mstar-verification` § Execution and the role-owned `references/evidence-collection.md` only on the `evidence-collection` fact. A dispatched collection round, including E2E, declares `task_category: evidence-collection`; the `e2e` fact also implies collection. PM Acceptance loads the same role-owned blind-packet chapter.
- The engine capability inventory, generated declaration asset, role presets, `drt`, core index, routing evaluations and skill budgets describe the same cutover.

This decision supplies methods for the rejected [goal-driven delivery proposal](../../rejected/process/2026-12-11-goal-driven-delivery.md) (superseded by the historical [RC7 light-ceremony convergence](../../archived/process/2026-12-21-rc7-light-ceremony-convergence.md), now archived), especially §§4–5, without enacting that proposal's offline calibration gate. The [owner-confirmed frontend mode](../../archived/process/2026-12-06-frontend-verification-mode.md) is historical after the unified verification model; [PM Acceptance](2026-11-08-pm-acceptance.md) retains its authority.

## Alternatives considered

- **Extend the existing gate and role in place.** Lowest migration cost, but a desktop producer must still discover a frontend gate and a verifier still has to load convergence rules to judge an image.
- **Create a dedicated runner or two independently governed skills.** A runner duplicates existing execution authority. Separate skills can drift on evidence identity and missingness. Two selectively loaded methods provide separation without either cost.
- **Use one weighted percentage.** Easy to rank, but a faithful screen can offset a duplicate booking. Independent dimensions and criterion findings preserve the distinction.

## Consequences

- The skill corpus gains one topic and two small role-owned method entries, while one visual-judgment file and the embedded capture playbook are retired. Canonical sources and generated host bundles remain the only supported distribution.
- Role count, QC selection, plan modes, report syntax, E2E authorization, PM Acceptance and merge authority do not change. Collection and judgment are separated by both role permission and loaded method.
- Structural tests cover collection/evaluation selection, `none`, read-only verifier refusal, E2E implication and exact closures. The routing corpus includes browser persistence, desktop postcondition readback and retry-evidence scenarios; these fixtures do not establish live tool execution or general model compliance.
- Tool drift is handled by use-time capability probes and same-kind fallbacks. Private data is excluded at capture; redaction that removes the decisive fact leaves a named evidence gap.
- More routing is contained by short entries and chapter selection. False precision is contained by limiting observations, scope, omissions and calibration labels. Neither a green comparator nor a high score can supply missing evidence.
