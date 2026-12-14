# ADR: Separate evidence collection from independent product judgment in one verification skill

Status: proposed — the owner chose a shared skill with two methods and no new role; adoption requires migrating the existing rules and demonstrating both methods.
Date: 2026-12-14
Scope: `mstar-verification`, evidence producers, `verifier`, and their handoff to PM Acceptance.

## Problem

A screenshot of a successful retry cannot distinguish one booking from two. Asking the same author for a confidence score does not fix the observation. Asking an independent reviewer to run the booking again changes the state and destroys the separation between producing evidence and judging it.

Today a producer has to find browser capture advice inside a phase gate. That advice does not tell a desktop or terminal operator what to observe. The verifier's functional method lives in a role file, its visual method in a design skill, and its five reporting dimensions lack a common scale. Moving all of this into the verifier would give the wrong reader the operating instructions. Copying it into each role would create several versions of the same rule.

## Proposal

Adopt **one skill with two independently loaded methods**. The dispatching workflow decides **who may act and where**. The skill teaches **how to obtain an observation** or **how to judge it**. Loading it grants no authority. The skill introduces no role, mandatory review round, command, service, store field or new report format.

This decision supplies methods for the [goal-driven delivery proposal](2026-12-11-goal-driven-delivery.md), especially §§4–5. It does not enact that proposal's review cadence. It preserves the [owner-confirmed frontend mode](../../implemented/process/2026-12-06-frontend-verification-mode.md) and [PM Acceptance](../../implemented/process/2026-11-08-pm-acceptance.md). This PR records the design, not a change to those policies or to installed skills.

### Assign the work before selecting tools

| Work | Accountable actor | Limit |
|---|---|---|
| Local implementation evidence | The assigned `frontend-dev` for UI, or `fullstack-dev` / `fullstack-dev-2` for their assigned behavior | Use the checks the task owes. For a mixed task, PM names one producer per scenario, not a committee. |
| Final local `visual-e2e` task | PM names the existing implementation seat responsible for capture, normally `frontend-dev` | Only the confirmed scenarios on the accepted source head. `unit-lint` and `N/A` add no capture. Publication remains a later delivery step. |
| Separately requested real browser, device, live provider, account, installed artifact or deployed environment | `ops-engineer`, dispatched or directly invoked through `mstar-e2e` | Only the authorized target, scenarios and side effects. A missing local observation never authorizes this route. |
| Product judgment | `verifier` | Read supplied observations only. No running the product, new captures, edits, delegation, QC or sign-off. |
| Acceptance and recovery | `project-manager` | Check each criterion. Send an evidence gap to its producer, a failure to the implementer and a design conflict to the design owner. PM alone decides acceptance. |

`SKILL.md` will select one method by the assigned action, not by the presence of a UI or an installed helper. Under `references/`, `execution/` will hold scenario design, tool selection and surface-specific practices; `evaluation/` will hold functional and visual judgment, blind review and the rubric. Both use `shared/evidence-contract.md`. Load only the relevant surface or judgment reference. A verifier never loads the execution playbook to fill a gap. An ordinary unit test does not load the whole skill.

### Execution: choose an observation that could disprove the claim

1. Start with the goal item and criterion, not the tool. Name the actor, initial state, operation, expected observable change, forbidden side effects and the smallest plausible wrong result. Reuse a decisive existing check. Add a boundary, invalid input, retry, cancellation or reordered operation only where it distinguishes that result.
2. Bind the scenario to its authorized environment, build, revisions and evidence kind **before** acting. Prefer a reusable project driver that can deliver that kind within scope. Check actual host capability and permissions on a disposable target first. Never install a helper, open an account or broaden the target as a fallback.
3. Observe the before state, drive the named steps, then read the result from the surface or an independent durable observation. Record what was reached, not just what was attempted. Preserve failures. Exclude secrets and personal data at capture; if redaction hides the decisive fact, report the gap.
4. Keep the declared kind. Repair a failed capture or report the exact missing capability and bounded recovery using the owning workflow's status. A screenshot is not a flow video, a successful click is not a saved change, and a test double is not an installed product.

| Surface and claim | Preferred practice | Decisive evidence or limit |
|---|---|---|
| Web display or form | `ego-browser` for interaction and stills; `agent-browser` or headless Chromium only as still fallbacks | Pair like viewport, theme, data and step. A still can show clipping, not keyboard order. |
| Web flow requiring video | Independent Playwright Chromium context drives and records from the first action | No pre-driving in another browser, attaching to Ego or substituting stills. Without recording, repair or block. Recordly remains optional manual editing, not an automated fallback. |
| Native desktop or cross-app handoff | CUA Driver (`cua-driver`) on the authorized windows; prefer accessibility elements and native menus, fresh pixels only for unexposed controls | Check the resulting window, dialog or receiving application from fresh state. A focus change alone does not prove transfer. |
| Electron | Use an authorized CDP driver for renderer content and CUA Driver for native menus, dialogs or windows | Correlate both sides of a handoff with the same input and session. A DOM trace alone cannot prove a native save. |
| TUI or CLI | Drive a PTY at a stated size for terminal interaction; use direct invocation for a noninteractive command | Capture keys and resulting screen/focus for TUI; arguments, exit status, streams and relevant durable effects for CLI. |
| API or plugin | Use isolated requests and state readback, or the authorized host's actual load and invocation path | Compare identities and counts across retries. A local fixture cannot establish installation or live-provider behavior. |

These are selection rules, not bundled dependencies. A sandbox can isolate an authorized run; it cannot silently replace a named target. Keep version-specific probes and fallback limits in the relevant practice, not in the role or in copied vendor manuals.

### Handoff: one observation, two views

The shared contract will map existing records, not require another evidence file. A producer retains scenario and criterion IDs, goal item, contract and applicable prototype revisions, declared kind, build/head, environment and tool version, input and before state (or why unavailable), steps, expected and observed results, outcome, stable artifact references, coverage and exclusions. Count owed, reached and compared states separately. Reuse evidence only with its original provenance and a reason it still applies; recapture affected cases rather than relabeling an old run.

The full SDD report keeps its required `Contract result` and `Prototype result`, even when an independent review follows. The E2E report keeps its own scenario statuses. **Neither report is the blind packet.** PM projects the observations into the three inputs below, with no producer verdicts:

- The confirmed Goal Contract and revision, including confirmed corrections.
- The applicable confirmed prototype revision or `N/A`.
- Each locked criterion exactly once, with its definition, goal item, declared evidence type, revision and redacted user-visible evidence or explicit `missing`. Preserve the inputs and transitions needed to reproduce the judgment.

Keep identities, source, diffs, plan narrative, task reports, self-assessments, QC opinions, prior scores, human labels and `mstar-feedback` exports out. PM records fresh-session independence, model-family eligibility and truncation separately. Contamination or unverifiable independence means no blind result: request a clean reassignment or disclose uncovered claims. Do not discard the original producer record.

### Evaluation: establish facts before assigning ratings

The verifier first states what would falsify the goal. For advisory work, reconstruct it from the original request and corrections; for blind review use the confirmed contract in the packet. Judge each locked criterion against its declared expectation and evidence kind. Judge fidelity separately against the confirmed prototype at comparable states. Use the design contract for token interpretation where applicable; a convention or personal preference cannot override confirmed intent. Report conflicts rather than silently choosing a new requirement.

For behavior, examine preconditions, postconditions, invariants, progress and the shortest breaking sequence. For UI, inspect hierarchy, consequences, keyboard reachability, errors and recovery before comparing structure, appearance and interaction. Challenge empty probes, circular expectations, masks and overly broad tolerances. A missing transition does not prove a defect.

Return one row per claim, including goals without criteria: expectation, observation and pointer, goal result, prototype result, concrete consequence or counterexample, and the smallest missing check with its owner. Keep `match`, `mismatch` and `missing` independent for each comparison; `N/A` applies only when no prototype applies. Freeze observations before seeing other judgments. A rating never changes these results.

#### Optional rubric

Use the existing five dimensions, **not a weighted total**. When scoring is requested, identify the rubric revision and applicable cases before seeing results. Report the lowest supported anchor among material cases for each dimension, citing the limiting case and affected scope. A decisive observed failure stands even if other cases are missing; if missing evidence could change the rating, abstain and name what is needed. No extrapolation from the checked subset.

| Dimension | 4 | 3 | 2 | 1 | 0 |
|---|---|---|---|---|---|
| Requirement understanding | Right actor, starting state, change and exclusions | Minor wording ambiguity, same choices | One intended context misread | Only a proxy task addressed | Wrong actor or opposite outcome |
| Prototype fidelity | Relevant states and transitions conform | Cosmetic deviation only | Changed cue requires extra effort | Key interaction replaced or hidden | Confirmed journey absent or reversed |
| Behavior coverage | All applicable behaviors demonstrated | Minor noncritical deviation | One material branch fails | Only the simplest path works | No required path works |
| Goal attainment | Success signal holds without forbidden effects | Success with minor friction | Success requires a workaround | Only part of the outcome achieved | Goal defeated or prohibited effect observed |
| Over-design (higher means less excess) | All visible work serves a goal | Harmless extra detail | Unrequested choice adds effort | Extra step obstructs the task | Unrequested behavior forces a harmful outcome |

Distinguish observed unsupported behavior from **untested** behavior. Report coverage counts even when not scoring. Use `abstained` for insufficient evidence, not zero; omit a non-applicable fidelity rating with `N/A` and a reason. A missing required artifact stays `missing` irrespective of scores. PM may record `human-rated` with a reference on the exact same evidence after abstention; it covers that dimension only, never the criterion or blind judgment.

Keep human-rated examples and anchor explanations separate from blind inputs. Compare frozen ratings with held-out human labels by dimension, reporting exact agreements over comparable pairs, abstentions and exclusions separately. Record rubric and example revisions and observed judge identity out of band. Without measured agreement label the result `uncalibrated`; without observed identity make no cross-model claim. No score, average or threshold decides acceptance, priority or merge.

**Worked case.** A flow promises one booking after a timeout and retry. The confirmed prototype shows a success banner. A matching banner still can establish that visual state, not persistence: the booking criterion is `missing` and goal attainment is `abstained`. Ask the producer for a readback keyed to the same request before and after replay. Two distinct durable bookings then establish goal `mismatch` and attainment `0`, even if the visible sequence matches the prototype. A separate valid request must still be able to create a booking.

### Migration and retirement

Move each rule with its callers in the same change. Paths below are relative to `skills/` unless otherwise noted. No forwarding documents, duplicate rubrics or retired-path aliases.

| Existing owner | Move or retire | Keep with the existing owner |
|---|---|---|
| `mstar-phase-gates/references/ui-verification-mode.md` | Move `Capture tooling` probes, selection and fallbacks into `execution/`; remove the embedded playbook. Redirect its boundary text and `mstar-e2e`'s section link. | Mode confirmation, evidence-kind obligation, final task, retention, head reconciliation, publication and recovery gates. |
| `mstar-design-system` | Move the judgment method to `evaluation/visual.md`; delete `references/visual-verification.md` and remove the judgment route from the entry and description. Update `mstar-design-md`'s handoff/judgment pointer. | Prototype handoff, baseline convergence, parity measurements and triage. Evaluation references those methods; `mstar-design-md` retains design authority. |
| `mstar-roles/references/verifier.md` | Extract `Functional method`, counterexample techniques and rating guidance into `evaluation/`; replace detailed procedures with required method references. | Mission, read-only prohibitions, independence, checkpoint duties and return obligations, including no total. Functional judgment remains role-owned even under `Skill presets: none`. |
| `mstar-roles/references/project-manager/` | Update `routing-and-dev-allocation.md` and `dispatch-and-assignment.md` to name the producer and route by action. Link `acceptance.md` to the shared projection and rubric instead of duplicating their procedure. | Eligibility, dispatch, contamination handling, uncovered claims, remediation and the criterion-level acceptance decision. |
| `mstar-sdd/references/file-handoffs.md`, `mstar-e2e` | Point producers to the shared evidence mapping and applicable execution practice. Retire duplicate tool recipes, not the report fields. | SDD scenario syntax and validators; independent E2E authorization, orchestration, report template and statuses. |

**Routing cutover.** Update `mstar-roles/SKILL.md`, producer presets, `drt`, the core topic index and the engine role capability inventory and packs together. Keep `goal-verification` read-only and `e2e` with ops. Route visual judgment to evaluation rather than the verifier's `design-system` selection; keep `design-system` for actual handoff and convergence and `ui` for design tokens. Select execution only for an assigned evidence action. Declare the mandatory verifier method as role-owned, not a preset that disappears under `none`.

Regenerate `mstar-roles/references/capability-declarations.json` from the engine via `scripts/export-role-capabilities.ts`. Replace the removed file's entry in `scripts/skill-budgets.manifest.json` with budgets for the actual new files. Update affected routing tests, skill evaluations, current specs, links and the live frontend-mode ADR's tooling pointer in the implementing change. Verify bundled host discovery from canonical sources; never patch installed copies. Promote this record only when both methods and the cutover ship. Do not promote the broader goal-driven proposal by implication.

## Alternatives considered

- **Extend the existing gate and role in place.** Lowest migration cost, but a desktop producer must still discover a frontend gate and a verifier still has to load convergence rules to judge an image.
- **Create a dedicated runner or two independently governed skills.** A runner can centralize operations but duplicates existing execution authority. Separate skills can drift on evidence identity and missingness. Two selectively loaded methods provide separation without either cost.
- **Use one weighted percentage.** It is easy to rank, but a faithful screen can offset a duplicate booking. Keep the independent dimensions and criterion findings instead.

## Acceptance criteria

These are adoption criteria, not claims that a documentation PR has exercised the product.

1. Role-resolution tests cover direct and dispatched collection, blind and advisory judgment, `none`, and unrelated work. The verifier cannot run a scenario; a tool recommendation cannot authorize E2E. Role count and QC selection do not change.
2. Matched before/after exercises show a producer picking a desktop state readback, an authorized web still fallback and an independent flow recording. Missing recording capability blocks that scenario; `unit-lint` prompts no capture. Record the actual model and host, and disclose unavailable surfaces.
3. A mixed evidence example retains both SDD results but exposes neither in the blind packet. Tests or reviewed traces distinguish a missing artifact, a stale revision, a leaked verdict and an ineligible reviewer from a product failure.
4. Held-out cases include the retry example, faithful but harmful UI, a useful prototype deviation and a nonvisual CLI. Reviewers cite observable anchors, abstain where required, report agreement or its absence and produce no total. A human rating cannot satisfy a missing criterion.
5. Role validation, generated declarations, drift and affected host checks resolve the new methods without retired references. Existing mode, report, acceptance and merge checks preserve their outcomes. Paired evidence shows improved tool selection or discrimination on a previously missed case without widening execution rights.

## Risks

- **More routing and reading.** Keep the entry short, measure the selected references, and reject a change that loads both playbooks by default.
- **False precision or cherry-picking.** Publish the limiting observation, scope, omissions and calibration, not a free-floating score. Revisit anchors when human disagreement is concentrated on a dimension.
- **Tool drift or private data leakage.** Probe the authorized helper at use time, minimize captured data and keep redacted observations separate from private operational records. If no safe observation remains, identify the gap rather than widening access.
