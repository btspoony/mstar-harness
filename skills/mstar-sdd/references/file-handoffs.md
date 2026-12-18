# File handoffs (Morning Star SDD)

PM and subagents move artifacts as **files**, not pasted text. Pasted content stays in PM context for every later turn.

## Before implementer dispatch

**PM owns helper execution and shared coordination writes.** Keep one canonical per-plan `{SDD_DIR}` root; only PM writes its `context.json` and `progress.md`. Subdirectories namespace artifacts, not a second SDD root. Scheduling → `mstar-sdd` § Ready-task scheduling.

The primary coordinator runs context-dependent workspace/task-brief/review-package helpers serially for their assigned checkout/branch. Before dispatch, it fixes absolute artifact paths and copies the registered row metadata.worktree_path/metadata.working_branch, or an explicitly assigned isolated L2 track, into the leaf Assignment; verify actual Git checkout facts. Missing/corrected row source facts use ordinary revisable prepare, never a per-row lease or Assignment seal. Context updates for another task never alter dispatched inputs; parallel leaves do not invoke shared-context helpers.

1. `export SDD_DIR=$(mstar sdd workspace <plan-id>)`
   - Iteration L1 (implementer cwd = feature worktree):
     `export MSTAR_CONTROL_ROOT=<main-repo-root>` — the **derived main worktree** root, verified by Git probing before the fail-closed guard
     or `mstar sdd workspace <plan-id> <main-repo-root>`
     so `{SDD_DIR}` lands on the control harness (default-gitignored plans/status/sdd). Do not create a second SDD tree under the feature checkout.
2. PM writes `$SDD_DIR/context.json` for the current helper operation — parallel hosted handoffs pin these values in their Assignment instead of consulting mutable plan context:

   ```json
   {
     "planId": "<plan-id>",
     "controlHarnessRoot": "<absolute control harness root>",
     "featureCwd": "<absolute feature worktree>",
     "workingBranch": "<assigned branch>",
     "planFile": "<absolute plan path under the control harness>",
     "sddDir": "<absolute $SDD_DIR>"
   }
   ```

   All paths absolute; `planFile`/`sddDir` must resolve inside the control harness; `featureCwd` must be the assigned feature worktree on `workingBranch`. The declared control root is authoritative — never re-inferred from the feature cwd, and it must canonicalize to the Git-derived main worktree root (a delivery or foreign checkout is refused, not redirected).
3. `mstar sdd task-brief <plan-file> <N> --context "$SDD_DIR/context.json"` — bound producer: validates the artifact destination **before** mkdir/write and prints the absolute brief path (`{SDD_DIR}/task-N-brief.md`); the brief opens with its own front matter (`plan_id`, `task`, `goal_contract_revision` and `satisfies` — the revision the plan front matter declares, whose confirmation the admission checks against `goal_contract_confirmed_revision`, and the criterion ids the task's `Satisfies:` line names — and the task's `files`), then the verbatim task slice. A task block with no visible `Satisfies:` line, or a plan declaring no `goal_contract_revision`, is refused before any write, naming the task number or the missing declaration.
4. Record `BASE_SHA` (`BASE_SHA=$(git -C "$FEATURE_CWD" rev-parse HEAD)` before dispatch). For dependent tasks, first satisfy `mstar-sdd` § Ready-task scheduling: PM serially integrates reviewed prerequisite commits and records their ancestry in this base. Include those commit/base IDs and the check result in the handoff; review approval alone is insufficient.
5. Dispatch implementer with:
   - One line scene-setting (where task fits)
   - Absolute brief path: read first — verbatim requirements
   - Interfaces / decisions brief cannot know
   - Absolute report path: `$SDD_DIR/task-N-report.md` — the implementer's own output slot and L2's **input**; the reviewer's separate output, when a task review is selected, is `$SDD_DIR/task-N-review.md`
   - Absolute control root, feature cwd, branch and plan paths, plus task-specific brief/report/diff paths fixed for this dispatch; the context path is PM coordination metadata, not a leaf checkout selector
   - **Inherited plan scope, no credentials:** artifact handoffs contain inherited plan id and absolute destinations only. The primary coordinator alone records ordinary progress and eventual direct complete and reads receipts; a leaf never selects/prepares rows, mutates workflow/root/shared ledger or releases a delivery merge exclusion. Never include session JSON/path/reference, revision/execution token or operation id in a leaf prompt.
   - **`sdd_implementer_session`** (front matter): `fresh` (new subagent) or `sticky` (resume — see **`sticky-implementer-session.md`**)

## Implementer report file

Implementer writes full report to `task-N-report.md` — its own output, and an **input** to L2; the task reviewer never writes this path and never overwrites it. Return to PM only:

- Status: `DONE` | `DONE_WITH_CONCERNS` | `NEEDS_CONTEXT` | `BLOCKED`
- Commits (SHAs)
  Report task commits using the configured identity; missing/failing identity is Blocked, never fabricate or use `-c` identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).
- One-line verification summary (affected tests or scoped static evidence)
- Concerns (if any)

## Verification evidence

Choose evidence from the actual diff, not the file extension. Scope limits → `mstar-harness-core` § 定向执行与验证边界. Every round names the criterion id(s) it evidences and each criterion's declared evidence type (from the task's `Satisfies:` ids and the plan's criterion rows), so acceptance maps AC → goal item → evidence type without inference.

- **Executable logic**: report the affected test file(s), exact command/selector and actual output; bug fixes include the reproduction red/green evidence. No `Verification mode` is needed for this test triple.
- **Non-executable documentation or prompt/skill policy**: use `Verification mode: scoped-check` with real scoped static or before/after observable evidence. This mode cannot exempt executable code, configuration logic or executable snippets from corresponding tests. Mixed changes retain executable test evidence and do not claim a scoped-check exemption for the task.

```markdown
Verification mode: scoped-check
Changed files: <actual non-executable files>
Tests: N/A
Reason: <why scoped evidence fits the actual change>
Check command: <exact targeted command actually run>
Check result: <actual exit/result and observed output>
```

`Check result` accepts concrete static-tool output (for example `docs/guide.md:12: scoped rule`); a test-style PASS/exit token is not required. It must be nonempty and non-placeholder. Whether an observation is truthful and sufficient remains PM/QC's responsibility.

### Visual evidence (`verification_surface: visual`, `verification_cadence: final`)

The plan's final task reports one block per plan-named scenario. The round keeps the `Verification mode` and evidence its own diff requires and never invents a fourth value; the blocks are additional evidence, and a block records capture facts plus its retained local artifact only — publishing them on the PR is the publisher's later phase, not this task's; a block and its artifact carry no secrets, credentials or personal data, an exclusion the canonical policy owns. A plan with `verification_surface: behavioral` or `none` reports no Scenario block and owes no capture; a `screenshot`/`video` criterion belongs only to `verification_surface: visual`, so one declared under either of those surfaces refuses plan lock instead. Declaration policy → **`mstar-phase-gates/references/verification.md`**; observation mapping and tool selection → **`mstar-verification`** § Execution.

```markdown
Scenario: <scenario name from the plan's final task>
Criterion: <criterion id this scenario evidences>
Contract revision: <goal_contract_revision compared against>
Prototype revision: <prototype_revision compared against>
Contract result: match | mismatch | missing
Prototype result: match | mismatch | missing
Capture head: <HEAD sha>; build: <build command>; serve: <serve command + local URL>
Tool / environment: <capture tool + version>, <OS/browser>, <width×height>, <light|dark>
Steps: <the interaction driven>
Before state: <before/after artifact paths, or why a before state is unavailable>
Expected: <determinate expected outcome>
Actual: <observed outcome>
Outcome: passed | failed | blocked
Coverage: <what this capture proves and what it leaves unverified>
Artifact: {SDD_DIR}/evidence/<task-id>/<name>.png|mp4
```
Record only what you actually observed on that head: a missing, failed, blocked or unretained block is incomplete evidence — repair it or Blocked, never downgrade the plan to `behavioral`. The five record fields name both baselines and report a result against each separately: a result that matches one baseline but not the other is a finding for PM Acceptance, a human rating never substitutes for a missing named result, a prototype change after the comparison is repaired only by updating the record to the plan's declared revisions with both results `missing`, or by recapturing or re-judging the scenario — not the criterion — against its declared baseline, and rewriting the results while leaving a stale revision does not repair it; `Artifact: missing` carries two `missing` results — never a stale match. Keep every artifact at its recorded path until the publisher verifies publication; attaching it to the PR, reading links back, verifying their reachability and deleting the local artifacts are the publisher's phase (→ **`mstar-phase-gates/references/verification.md`** § Phase 2), and a later push that changes the captured surface invalidates the affected blocks, which are recaptured before merge-ready, keeping each block's `Capture head` as captured rather than rewriting it to the later head.

For appended fixes, begin each new block with `## Verification round: <concrete label>` (for example `fix 1`). Only the last such round is active; earlier rounds remain history and cannot fill missing fields. A report without round headings is one active block. The active round supplies its complete applicable evidence, including `Verification mode` for scoped checks; executable rounds retain their own test triple without a mode. A blank/placeholder round label is invalid.

Replace every placeholder with actual evidence. Unknown or duplicate modes within the active round, missing/empty/placeholder fields, and bare `Tests: N/A` fail; do not copy the template as a report. `assertSddTddTriple` / `mstar lint <task-report> --type report --profile mstar` validate structure only; `mstar lint <task-report> --type report --plan <plan-file> --profile mstar` also compares each block's `Contract revision` and `Prototype revision` with the plan's `goal_contract_revision` and `prototype_revision`, refusing a stale record with both values, a plan that declares no prototype revision, and a prototype revision the owner has not confirmed, so report lint without `--plan` cannot tell current evidence from stale. PM/QC check the actual changed range, applicability and evidence honesty; the checker cannot establish that commands ran or intercept arbitrary shell execution. For policy changes, record the before/after expectation and triggering scenario alongside the concrete check; no broad model-eval matrix is implied.

### Optional retained output

The task report's command and its observed result are the evidence; an already-authorized check runs **once**. Retaining its raw output is optional — redirect it into `{SDD_DIR}/evidence/<task-id>.log` under that round's `## Verification round: <concrete label>` heading and cite the path. The redirect records no exit status, so the report states the observed result; a log is never a pass/fail or coverage seal — integrity and coverage stay with the reviewer, who never re-runs the cited command. Non-executable documentation/policy uses `Verification mode: scoped-check` above instead, and historical manual evidence stays manual/unverified. The `mstar sdd exec` entry is unchanged and stays PM-only serialized launch (§ Bound child launch); hosted leaves never use it for their assigned checks.

## After implementer DONE

PM sets `FEATURE_CWD` from the completed task's immutable Assignment front matter `worktree_path`, verifies its assigned `working_branch`, and restores context to that same checkout/branch. Generate the task-specific review package serially from this path; do not use the PM shell cwd for task endpoints. Leaves keep their dispatched inputs unchanged.

1. `HEAD_SHA=$(git -C "$FEATURE_CWD" rev-parse HEAD)`
2. `mstar sdd review-package "$BASE_SHA" "$HEAD_SHA" --context "$SDD_DIR/context.json"` — context `featureCwd` must equal the same `$FEATURE_CWD` used for `HEAD_SHA`; probes git there, writes the diff into the control sddDir, prints absolute paths.
3. If the round's selection includes a task review (`taskReview: selected`), dispatch the task reviewer with: brief path, implementer report path (`task-N-report.md` — an input it reads), diff path, **`REPORT_FILE` = `$SDD_DIR/task-N-review.md`** (the reviewer's own output — a different file, never the implementer's slot), Global Constraints (verbatim from plan), and Assignment front matter `review_package_path` = the diff input plus `review_report_path` = `$SDD_DIR/task-N-review.md` (the same output path). Supply it as a materialized normalized Assignment file at an absolute path; inline Assignment text alone is not a selector input.

**Never use `HEAD~1` as BASE** — multi-commit tasks truncate.

## Task review report file (L2 output)

The selection is the sole trigger: when the round's selection includes a task review (declared `--handoffs`, or a protected risk in `--risks`, i.e. `taskReview: selected`), the fresh task reviewer writes its full report to `task-N-review.md` — not optional once selected, never conversation-only, separate from the implementer report it reads. A round whose selection is `taskReview: none` has no L2 report: it records `review mode: none` in the ledger, and a stray `task-N-review.md` verifies nothing. Body sections and `Task quality` verdict → **`task-reviewer-prompt.md`**. This file is the L2 output only — not formal QC (`{SDD_DIR}/review/qcN.md`) and not PM Acceptance, and no consumer silently searches another basename.

PM reads that named report before marking a selected task complete, and the ledger entry below records it. Partial findings and the `Task quality` verdict earned for the reviewed scope stay valid; assigned review scope left uncovered does **not**: PM routes the remaining scope through a fresh/tightened reviewer dispatch and does not append task-complete or release dependent work. A coverage gap is never converted into an invented code defect, and an `Approved` earned for checked scope is never overwritten.

## Bound child launch (CLI-launchable children)

**PM-only serialized launch:** when the implementer is a CLI command rather than a hosted subagent, PM holds the serialized context operation through context validation and child spawn, using the launch Assignment's fixed checkout/branch. Do not rotate context until the launch resolves. Hosted leaves never use this entry for their assigned checks; they run allowed commands directly from their verified assigned feature workdir and branch:

```bash
mstar sdd exec --context "$SDD_DIR/context.json" --task <n> --operation <operation-id> -- <argv...>
```

- Resolves/revalidates coordinator authority, recorded source metadata, actual checkout/branch and nesting, then spawns literal argv in featureCwd with shell:false and inherited stdio/environment. No per-row identity/lease is required. Exits remain 1=context/gate refusal without child, 2=usage, 127=spawn not found, child exit preserved, signal 128+n. `--task` with `--operation` records the unit's attempt before spawn: a normal exit settles it, a cancelled or signal-terminated child stays recorded as started for explicit reconciliation after the operator inspects its effects (`mstar sdd checkpoint --phase settled`), and a spawn that fails before any child exists clears that attempt so the next launch is not blocked by a boundary that had no effect; without the pair the launch records no attempt and reports resume unsupported (`mstar-harness-core/references/run-outcome.md` § Per-limit facts lists the unsupported conditions and capped/timed_out origin-inherited recovery). `--task-review <selected|none>` declares the plan's review policy for both projections, matching `mstar sdd resume` / `mstar sdd checkpoint`.
- This binds the child's **starting cwd only** — it is not a sandbox. A child that later `chdir`s, passes an overriding cwd flag, writes an absolute path elsewhere, or uses host-native edit tooling (`apply_patch`, native-session edits) is **not blocked**; no arbitrary-shell interception is claimed.

## Native hosted subagents — destination contract

Hosted subagents are not cwd-bound by the launcher, so their dispatch prompt must carry the absolute destination contract (templates: `implementer-prompt.md`, `implementer-continuation-prompt.md`, `task-reviewer-prompt.md`) and their first step is to observe, then write:

1. Observe `pwd` and the checked-out branch in the tool's workdir; both must equal the immutable Assignment front matter `worktree_path` / `working_branch` (`featureCwd`/`workingBranch`), never a newly read value from mutable plan context. On mismatch, stop and report — a declared-correct assignment does not make a wrong-checkout write safe.
2. Source edits go through the assigned feature workdir; write the report only to its fixed task-specific path and consume brief/diff artifacts only from the dispatched paths. Do not modify shared context/progress or invoke context-writing workspace/task-brief/review-package helpers; request missing artifacts from PM.

## Fix loop

Fix subagent appends a new `## Verification round: <concrete label>` to the same `task-N-report.md`, followed by the complete affected executable test triple or applicable `scoped-check` block above, with actual output (warnings remain findings). Reuse unaffected evidence, citing its original range and why it remains applicable. Re-dispatch the owning reviewer for the assigned finding/fix delta when the required evidence is present.

The per-task fix loop applies the same fix-round mechanics as plan-level QC fix waves (SKILL.md · "After all tasks" — unverified rounds count, affected finding/fix-delta re-entry, capped cross-round excerpt, honest non-convergence): from round ≥2 the excerpt of prior rounds' findings/dispositions goes into the fix dispatch brief, and the round tally/verification history lands in `$SDD_DIR/progress.md`.

## Progress ledger

PM alone appends one row per completed task to `$SDD_DIR/progress.md`: `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)` after a selected L2 returned `Approved`, or `Task N: complete (<base>..<head>, review mode: none)` when the round's selection was `taskReview: none`, with no L2 verdict to await.

The reviewed entry names the L2 report path the review closed on; a round whose selection was `taskReview: none` writes `review mode: none` in its place — the per-round selection decides that row's clause — and resume counts only a complete row — closed parenthesis, `<base>..<head>` range, exact comma-separated clauses, and one of those two. `mstar sdd resume --task-review <selected|none>` defaults to **per-round**: omitted, each ledger row verifies its unit by its own clause; explicit `--task-review selected` accepts only a `review clean, review:` row and explicit `--task-review none` only a `review mode: none` row (a mixed ledger reads completely under the omitted default; explicit policies stay strict). A `review clean` row without its `review:` pointer, an empty `review:` pointer, a row carrying both clauses, or an unfinished clause (`review clean-up pending`) stays unfinished, and a report file that a later cleanup removed never un-verifies a row. Minor findings: append under `## Minor (for plan QC)` in same file.

Task-complete here records completion under either selection — the selected L2 clean row or the `taskReview: none` row. Row progress and direct complete remain the primary coordinator's ordinary domain calls; no artifact handoff transfers workflow ownership. Completion fields → mstar-artifacts/references/status-and-residuals.md; iteration execution → mstar-iteration/references/phase-2-worktree-lease.md; distinct row/outer-delivery obligations → mstar-artifacts/references/plan-workflow-lifecycle-contract.md. An interrupted run resumes from `{SDD_DIR}/resume-checkpoint.json` (`mstar sdd checkpoint` / `mstar sdd resume`, atomic at unit boundaries): this ledger's complete `Task N: complete` rows are its only verification marker — a `task-N-review.md` alone verifies nothing — a ledger that exists but cannot be read blocks resume and leaves the checkpoint untouched, and a started operation without a settled outcome blocks resume until its actual effects are recorded by a settlement naming that operation's `--operation` and `--task`, which keeps the origin the attempt started with rather than the ambient shell's. A settlement that names no recorded start is refused, and an unreadable checkpoint rebuilds only with `--reset --reconciled`. One plan records ONE in-flight unit and its transitions serialize on a lock reclaimed by a single exclusive claim, so boundary recording assumes serial unit dispatch; a parallel plan reconciles each started unit itself and cannot rely on the checkpoint for in-flight safety. A resumed launch continues under the origin `mstar sdd resume` returns (export it as `MSTAR_RUN_ORIGIN`, which a managed lead reuses), and `mstar sdd exec --task <n> --operation <id>` records its attempt before spawning and settles it after a normal exit, so an interrupted, cancelled or signal-terminated child leaves an operation to reconcile instead of one resume re-offers blindly; without the pair the launch reports resume unsupported. Resume rules → **`mstar-harness-core/references/execution-contract.md`**.

## Plan-level QC package

After all tasks, PM generates the package serially from the integrated checkout with its corresponding context:

```bash
MERGE_BASE=$(git merge-base <target-branch> HEAD)
mkdir -p "$SDD_DIR/review"
mstar sdd review-package "$MERGE_BASE" HEAD --context "$SDD_DIR/context.json" "$SDD_DIR/review/branch-review-....diff"
```

Pass **branch** diff path and bundle report paths (`$SDD_DIR/review/qc1.md` …) to QC dispatch — not task-level diffs. Raw QC/PM Acceptance files stay in the gitignored review bundle; PM records durable summary and open residuals in authored main plan / store.db-backed plan row through public plan verbs, and captures open findings as collaboration issues (`mstar plan issue-add` / `mstar issue add`; project register only migration history) and promotes cross-clone decisions into tracked knowledge/specs/`AGENTS.md` per `mstar-conventions` git policy.

## PM context hygiene

Do not paste:

- Full plan text
- Prior task summaries ("state after Tasks 1-3")
- Full diff content

Fresh subagent gets: brief + interfaces + constraints + file paths only.

**Sticky implementer** (task 2+): resume same session; read new brief path + `progress.md` — do not re-paste prior task summaries. PM updates `implementer-session.json`.
