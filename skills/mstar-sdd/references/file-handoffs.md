# File handoffs (Morning Star SDD)

PM and subagents move artifacts as **files** when a durable handoff helps; direct inline dispatch of the task slice is valid, and no helper call is mandatory before every task.

## Before implementer dispatch

**PM owns shared coordination writes.** Keep one canonical per-plan `{SDD_DIR}` root; only PM writes its `context.json` and `progress.md` when used. Subdirectories namespace artifacts, not a second SDD root. **Pure-SDD boundary:** `{SDD_DIR}/` holds dev-task process, diffs, `review/` bundles, and optional unit-test logs only — **never** Goal/Verification captures, observations, or blind verifier reports (under `{HARNESS_DIR}/evidence/<workflow-id>/` only).

Fix absolute destinations for each dispatch (Assignment `worktree_path` / `working_branch`, plan file, optional brief/report/diff paths); verify actual Git facts. Other tasks' context updates never alter dispatched inputs; parallel leaves do not invoke shared-context helpers.

1. *(Optional)* `export SDD_DIR=$(mstar sdd workspace <plan-id>)` — iteration L1 from a feature worktree uses `MSTAR_CONTROL_ROOT=<main-repo-root>` or the second argument so `{SDD_DIR}` lands on the control harness; Git discovery failure is fail-closed.
2. *(Optional)* Write `$SDD_DIR/context.json` for helpers; parallel handoffs pin these values in the Assignment, not mutable plan context:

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

   All paths absolute; `planFile`/`sddDir` inside the control harness; `featureCwd` is the assigned distinct feature worktree on `workingBranch`; `controlHarnessRoot` is the declared control harness (`<git main worktree root>/.mstar`) resolving to the Git main worktree.
3. *(Optional)* `mstar sdd task-brief <plan-file> <N> --context "$SDD_DIR/context.json"` materializes `{SDD_DIR}/task-N-brief.md` with front matter (`plan_id`, `task`, `goal_contract_revision`, `satisfies`, `files`) and the verbatim task slice; it refuses a task without a visible `Satisfies:` line or a plan without `goal_contract_revision`. A direct dispatch carrying the same task slice and owned files is equivalent for execution.
4. Record `BASE_SHA` when a diff package/review will use it (`git -C "$FEATURE_CWD" rev-parse HEAD` before dispatch). For dependent tasks, integrate reviewed prerequisite commits first and record ancestry per `mstar-sdd` § Ready-task scheduling.
5. Dispatch implementer with: one-line scene; absolute brief path or the task slice + owned files; interfaces/decisions the plan cannot imply; absolute report path if PM wants durable evidence (`$SDD_DIR/task-N-report.md`); absolute control root, feature cwd, branch and plan paths; session mode (`fresh` or `sticky` → **`sticky-implementer-session.md`**). Include inherited plan id and destinations only — never session JSON/path, token, revision, or operation id.

## Implementer report file

If PM requests a durable report, the implementer writes it to `task-N-report.md` (an input to L2; the reviewer never writes this path). Return to PM:

- Status: `DONE` | `DONE_WITH_CONCERNS` | `NEEDS_CONTEXT` | `BLOCKED`
- Commits (SHAs) — configured identity; missing/failing identity is Blocked, never fabricate or use `-c` overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes)
- One-line verification summary (affected tests or scoped static evidence) and concerns

## Verification evidence

Choose evidence from the actual diff, not the file extension. Scope limits → `mstar-harness-core` § 定向执行与验证边界. Name the criterion id(s) evidenced and each criterion's declared evidence type so acceptance maps AC → goal item → evidence without inference.

- **Executable logic**: report affected test file(s), exact command/selector and actual output; bug fixes include reproduction red/green evidence. No `Verification mode` needed for this test triple.
- **Non-executable documentation or prompt/skill policy**: use `Verification mode: scoped-check` with real scoped static or before/after observable evidence; it never exempts executable code or configuration logic. Mixed changes retain executable test evidence.

```markdown
Verification mode: scoped-check
Changed files: <actual non-executable files>
Tests: N/A
Reason: <why scoped evidence fits the actual change>
Check command: <exact targeted command actually run>
Check result: <actual exit/result and observed output>
```

`Check result` accepts concrete static-tool output (a test-style PASS token is not required) and must be nonempty and non-placeholder. Truthfulness and sufficiency remain PM/QC judgment.

### Visual evidence (`verification_surface: visual`, `verification_cadence: final`)

The plan's final task reports one block per plan-named scenario. Blocks are additional evidence and record capture facts plus the retained local artifact only — publishing on the PR is the publisher's later phase. No secrets, credentials or personal data. `behavioral` / `none` plans report no Scenario block; a `screenshot`/`video` criterion under those surfaces refuses plan lock. Declaration policy → **`mstar-phase-gates/references/verification.md`**.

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
Artifact: {HARNESS_DIR}/evidence/<workflow-id>/{base,cp-<k>}/<attempt>/captures/<scenario-id>.png|mp4
```

Goal/Verification captures, observations, and blind verifier reports live exclusively under `{HARNESS_DIR}/evidence/<workflow-id>/` — never `{SDD_DIR}/`. Record only what was actually observed on that head: missing, failed, blocked or unretained evidence is incomplete — repair or Blocked, never downgrade the plan to `behavioral`. Both baselines carry separate results; a prototype change after comparison is repaired by updating the record to declared revisions with both results `missing` or by recapturing. For appended fixes, begin each new block with `## Verification round: <concrete label>`; only the last round is active and earlier rounds remain history. Blank/placeholder fields fail. `assertSddTddTriple` / `mstar lint <task-report> --type report --profile mstar` validate structure; add `--plan <plan-file>` to compare declared revisions. PM/QC check the actual changed range and evidence.

### Optional retained output

The task report's command and observed result are the evidence; an already-authorized check runs **once**. Retaining raw **unit-test command logs** is optional — redirect into `{SDD_DIR}/evidence/<task-id>.log` under the active `## Verification round` heading and cite the path (dev-task logs only; never Goal/Verification captures, observations, or verifier reports). The redirect records no exit status, so the report states the observed result; a log is never a pass/fail or coverage seal — the reviewer never re-runs the cited command. Non-executable docs/policy use `scoped-check`; historical manual evidence stays manual/unverified. `mstar sdd exec` stays PM-only (§ Bound child launch); hosted leaves never use it.

## After implementer DONE

PM sets `FEATURE_CWD` from the completed task's immutable Assignment front matter `worktree_path`, verifies its `working_branch`, and restores context to that checkout/branch when helpers are used.

1. `HEAD_SHA=$(git -C "$FEATURE_CWD" rev-parse HEAD)`
2. *(When a diff package is useful)* `mstar sdd review-package "$BASE_SHA" "$HEAD_SHA" --context "$SDD_DIR/context.json"` — writes the diff into the control sddDir and prints absolute paths.
3. If the round's selection includes a task review (`taskReview: selected`), dispatch the task reviewer with brief/slice, implementer report if present, diff path, **`REPORT_FILE` = `$SDD_DIR/task-N-review.md`** (never the implementer's slot), Global Constraints verbatim, and Assignment front matter `review_package_path` / `review_report_path`. Supply a materialized normalized Assignment file at an absolute path; inline Assignment text alone is not a selector input.

**Never use `HEAD~1` as BASE** — multi-commit tasks truncate.

## Task review report file (L2 output)

Selection is the sole trigger: a selected task review writes its full report to `task-N-review.md` (never conversation-only, separate from the implementer report). A round selecting `taskReview: none` has no L2 report; a stray `task-N-review.md` verifies nothing. Sections and verdict → **`task-reviewer-prompt.md`**. PM reads the named report before task complete; partial findings and the earned `Task quality` stay valid, while uncovered assigned scope blocks completion and dependent release. A coverage gap never becomes an invented code defect, and an earned `Approved` is never overwritten.

## Bound child launch (CLI-launchable children)

**PM-only serialized launch:** when the implementer is a CLI command rather than a hosted subagent, PM holds the serialized context operation through validation and child spawn:

```bash
mstar sdd exec --context "$SDD_DIR/context.json" --task <n> --operation <operation-id> -- <argv...>
```

Resolves/revalidates authority, source metadata, checkout/branch and nesting, then spawns literal argv in featureCwd with shell:false and inherited stdio/environment. Exits: 1=context/gate refusal without child, 2=usage, 127=spawn not found, child exit preserved, signal 128+n. `--task` with `--operation` records the attempt before spawn; a normal exit settles it, a cancelled/signalled child stays recorded for reconciliation (`mstar sdd checkpoint --phase settled`), and a pre-child spawn failure clears the attempt. This binds the child's starting cwd only — it is not a sandbox.

## Native hosted subagents — destination contract

Hosted subagents are not cwd-bound by the launcher, so their dispatch prompt carries the absolute destination contract (templates: `implementer-prompt.md`, `implementer-continuation-prompt.md`, `task-reviewer-prompt.md`):

1. Observe `pwd` and the checked-out branch; both must equal the Assignment front matter `worktree_path` / `working_branch`, never a newly read value from mutable plan context. On mismatch, stop and report — a declared-correct assignment does not make a wrong-checkout write safe.
2. Source edits go through the assigned feature workdir; write the report only to its fixed path and consume brief/diff artifacts only from dispatched paths. Do not modify shared context/progress or invoke context-writing helpers; request missing artifacts from PM.

## Fix loop

When a durable `task-N-report.md` is in use, the fix subagent appends a new `## Verification round: <concrete label>` to it with the complete affected executable test triple or applicable `scoped-check` block and actual output (warnings remain findings). When direct execution has no durable report, require that fix evidence in the implementer's returned summary and pass it to the owning reviewer. Reuse unaffected evidence with its original range and applicability. Re-dispatch the owning reviewer for the assigned finding/fix delta when evidence is present.

Fix rounds apply the same mechanics as bounded verification fix rounds (`SKILL.md` · "After all tasks"): unverified rounds count, affected finding/fix-delta re-entry, capped cross-round excerpt, honest non-convergence. From round ≥2 the excerpt of prior findings/dispositions goes in the fix dispatch brief; the round tally lands in `$SDD_DIR/progress.md` when a ledger is used.

## Progress ledger

Optional resume aid: when PM uses `$SDD_DIR/progress.md`, append one row per completed task: `Task N: complete (<base>..<head>, review clean, review: task-N-review.md)` after a selected L2 `Approved`, or `Task N: complete (<base>..<head>, review mode: none)` when no task review was selected. The per-round selection decides the row clause; `mstar sdd resume --task-review <selected|none>` defaults to **per-round** (omitted: each row verifies by its own clause; explicit policies stay strict). A complete row needs closed parenthesis, `<base>..<head>` range, exact comma-separated clauses, and one of those two forms. Row progress and direct complete remain the primary coordinator's ordinary domain calls; no artifact handoff transfers workflow ownership. Completion fields → `mstar-artifacts/references/status-and-residuals.md`; iteration execution → `mstar-iteration/references/phase-2-worktree-lease.md`; outer delivery → `mstar-artifacts/references/plan-workflow-lifecycle-contract.md`. An interrupted run resumes from `{SDD_DIR}/resume-checkpoint.json` (`mstar sdd checkpoint` / `mstar sdd resume`); ledger complete rows are its only verification marker when the ledger is used.

## Verification package

After all tasks, PM uses `mstar verify packet` for the verifier's three inputs: confirmed Goal Contract/revision, confirmed prototype revision or `N/A`, and each locked criterion's redacted user-visible evidence or `missing`. Exclude source, diffs, identities, plan narrative, task reports, self-assessments, producer verdicts, and prior scores; record eligibility/independence separately (`mstar-roles/references/verifier-methods.md` § Blind packet). Pass the packet path, never a diff.

Generate `mstar sdd review-package "$MERGE_BASE" HEAD --context "$SDD_DIR/context.json"` only for a permitted `code-reviewer`. Raw verification, optional review and activated PM Acceptance stay in the gitignored review bundle; PM records summary/residuals through public verbs and captures findings (`mstar plan issue-add` / `mstar issue add`).

## PM context hygiene

Do not paste full plan text, prior summaries, or full diffs. Fresh subagent gets brief/task slice + interfaces + constraints + file paths. Sticky implementer (task 2+) resumes the session and reads the new brief/slice; PM updates `implementer-session.json` when used.
