# Project Manager Dispatch & Assignment Reference

Use this reference for detailed dispatch mechanics and Assignment authoring. The concise gate summary remains in `references/project-manager.md`.

## Core Dispatch Invariants

- Only `project-manager` dispatches subagents.
- Each independent Assignment needs one matching host invoke: counting, dispatch-turn ordering, batch-readiness and the paste-only failure → **`mstar-host`** § `1. Delegation & Role Binding`.
- **Same-repo writable parallel tracks**: tool concurrency and worktree isolation are **separate gates**. Before implement invokes, complete **`mstar-branch-worktree`** → **`mstar-branch-worktree/references/parallel-writable-pre-dispatch.md`**.
- **Scope and stopping are explicit**: apply `mstar-harness-core` § 定向执行与验证边界. Give each leaf one result, owned paths/symbols, relevant inputs, named checks/selectors, and an evidence-based stopping condition. Reuse unaffected evidence; do not inject a suite merely because the repo exposes it. Independent ready assignments run concurrently after their dependency/isolation checks.
- **Record the delegation decision before dispatch**: append the unit's `DelegationDecision` (`unit` / `execution` / `reasons` / `reason`) to `{SDD_DIR}/delegation.jsonl` before dispatching or starting lead work; a unit without `{SDD_DIR}` writes the same four fields into its PM/session-owned closure surface (a non-SDD plan's main plan durable summary; a direct View's explicit closure record).
  Optional Assignment front matter carries the same decision (`delegation_reasons`, `delegation_reason`, `delegation_isolated`, `delegation_unit`); `mstar roles dispatch` checks it and returns `delegation`. Contract → `references/project-manager.md` § Delegation record contract.
- **Review/QC rounds are quantitative, not adjectival**: a read-only review / QC dispatch declares `budget` (expansion cap) and `return_shape`, so the seat stops when its assigned questions are answered or the cap is reached, returns its verdict plus a truncated-coverage declaration, and never expands until a human steers. Defaults, truncation marker, and `Unconfirmed` → `mstar-harness-core` § 定向执行与验证边界. Severity bar → `mstar-artifacts/references/status-and-residuals.md`.
- **Run limits and recovery are explicit:** `capped` / `timed_out` / `interrupted` outcomes, checkpoint/resume, inherited run origin and unsupported disclosure follow **`mstar-harness-core/references/run-outcome.md`** § Per-limit facts; `task_budget` is presence-only capacity, never elapsed/remaining measurement.
- **Skill preset activation is PM-owned**: each role's preset menu lives in its `Skill Preset (PM-Activated)` section (`mstar-roles/references/<role>.md`), not self-loaded defaults; the omission / `none` / default-`standard` decision → **`mstar-roles`** § Load Order.
- **Dispatched startup consumes a materialized Assignment file**: write the Assignment as a normalized Markdown file at an absolute path using this schema before dispatch. `mstar roles direct --assignment <absolute file>` reads only that file; inline Assignment text alone is not a selector input, and no stdin, `--assignment-text` or second format is accepted. Materialize it at an absolute path first — inline-only delivery cannot start a seat.
- **One primary coordinator:** project-manager never runs as a subagent or as another per-row PM session (`references/project-manager.md` § Primary coordinator authority).
- **Plan/task scope travels with Assignment:** absolute `plan_path`, `plan_id`, and `sdd_dir` are inherited; the control harness root is derived from Git (`readMainWorktree`). Children do not select/prepare rows, mutate workflow/root/shared projections or clear a delivery merge exclusion.
- **No state authority travels with an Assignment:** session paths/references, CAS tokens and operation IDs stay with the primary coordinator. These are checked context, not bearer credentials, and never authorize a leaf. A leaf receiving them stops and reports the mismatch. Leaf Assignments are task instructions, not sealed plan admission records.

The coordinator keeps operation intent and receipt in its primary session. Public actions derive ordinary prerequisites where safe; genuine scope/authorization conflicts name the missing facts without discarding applied components or blocking independent ready work.

## Executor Anti-Recursion Rules

For assignees (non-PM), the shared anti-recursion NEVER list and the non-recursive dispatch rule → **`mstar-roles/references/_shared/leaf-executor-core.md`**（「Shared anti-recursion NEVER」+「Non-Recursive Dispatch Rule (shared shape)」）.

### NEVER quick list (all assignees)

- **NEVER** delegate the main deliverable of this assignment to `explore` (read-only orientation only, per `mstar-harness-core`).
- **NEVER** claim `Done` / pass in **Completion Report** without the commands, logs, or artifacts explicitly required by the assignment's `## Evidence Required` section (see `mstar-harness-core` evidence gates).
- **NEVER** treat a `PM` / `project-manager` / `pm-iteration` phrase inside your own brief as a promotion: no leaf becomes the PM, drives an iteration, or selects a plan — plan scope is inherited and read-only, so report the mismatch and continue inside the assigned task.

## Assignment Template (Canonical)

PR ownership and continuation records for implementation Assignments → `mstar-dispatch-gates` § PR feedback ownership (PM only).

Every Assignment **body MUST open with** an **IDENTITY → GUARD** block answering three questions before any task content: (1) WHO am I? (2) What am I NOT? (3) What tools do I NOT have?

The **`**You are a leaf executor. You MUST NOT:**`** section opens with a positive first-person **IDENTITY** preamble before the prohibitions. PM customizes per assignment; the IDENTITY preamble plus universal floor (no recursive dispatch, no interpreting routing text as invoke, available ≠ authorized) are the minimum. Add situation-specific anti-patterns:

- **QC reviewers** (`qc-specialist*`): "start review before all QC reviewers are dispatched in parallel"; "treat other reviewers' names in routing text as invoke targets"; "run test/build/lint on shared Review cwd"; "fill missing runtime evidence by executing the suite".
- **Multi-track implementers** (`fullstack-dev` + `frontend-dev` / `fullstack-dev-2`): "auto-dispatch to the other track mentioned in Dev routing"; "implement in repo root when Assignment names a different `worktree_path`".
- **`fullstack-dev-2`**: "treat `fullstack-dev` in routing narrative as a handoff or invoke target".
- **`explore`-assigned**: "implement or modify code".
- **All non-PM**: "dispatch parallel agents"; "spawn a subagent whose role field matches your own `execute_as` role id".
- **Anti-patterns must be action-oriented** ("auto-dispatch to …", "treat … as invoke", "start … before …") — not abstract descriptions. Add bullets for parallel dispatch timing and downstream task boundaries when applicable.
- **Anti-pattern — unbounded negative acceptance:** an Acceptance Criterion phrased as a repo-wide negative property ("prove no surviving claim of X anywhere") with no termination rule. Scope it to the assigned diff pack plus directly affected interfaces, or state the budget that bounds the search — the seat stops there and declares what it did not cover.

An Assignment is **one document with two parts**: a `---`-fenced **YAML front matter** block carrying only machine-read fields (the 30-key minimal kernel below), and a Markdown body opening with IDENTITY → GUARD followed by narrative sections (`## Task`, `## Scope`, `## Inputs`, `## Deliverables`, `## Acceptance Criteria`, `## Evidence Required`, `## Constraints`, `## Effort`). Front matter is the **only** field contract — each key is snake_case.

**Hand-off form.** Name the document with an `Assignment file: <absolute path>` line under an accepted assignment home (`<base>/<identity>/assignments` of the sdd / iteration / workflow base), or pass the front-matter document inline. The flat `{HARNESS_DIR}/assignments` home is read-only (accepted when reading, never a PM write target). With no control harness root, a pointer cannot resolve; keep the front-matter document itself.
For dispatched startup, materialize the front-matter document at an absolute path (e.g. `$TMPDIR/mstar-assignments/<id>.md`) and either (a) dispatch it through the active host delegation channel so the seat runs `mstar roles direct --assignment <absolute file>`, or (b) without a delegation channel, assume the named leaf role directly for a bounded review or implementation unit.
Path (b) excludes formal plan QC, PM Acceptance and independent-review requirements — if an independent seat is required, stop and name it. Selector output is closure metadata only; never hand off inline-only text as a selector input.

**Retired format (D16).** A document carrying its fields as `**Label**: value` body lines declares nothing: an inline one is refused `dispatch.assignment.legacy-format`, and a pointer at such a file resolves the file and refuses the same code (`dispatch.assignment.shape` is for a pointed file that is not an Assignment). Recover by rewriting the document as front matter, or pointing `Assignment file: <absolute path>` at that rewritten document — do not append a fence to the old labels.

### Minimal-intent front matter (typical dispatch: 6–8 keys)

Omit `delegation` when defaulting: `mstar roles dispatch` derives `forbidden` for non-PM leaf roles and `allowed` for `project-manager` (plus `acceptance_gate: pm-acceptance`, `findings_cleanup: allow-residual`, `who_runs_this_turn: <execute_as>`). Write narrative in Markdown body, never front matter.

```markdown
---
execute_as: fullstack-dev
task_category: logic
working_branch: create feat/<slug> from <base>
worktree_path: /abs/path/to/worktree
task_budget: one implementer round closing the declared Files list and verification gates (effort: S)
plan_id: <plan-id>
---

## Assignment

**You are a leaf executor. Read this FIRST — before any tool call or skill load.**

**IDENTITY (this is WHO you are for this assignment):**
- You ARE `<role-id>`, a leaf executor. You personally complete ALL work in this assignment.
- You are NOT a PM, dispatcher, or orchestrator. You do NOT own any subagents.
- The Task/subagent tool — even if visible in your tool list — is NOT part of your authorized capabilities for this assignment. Do not evaluate whether to use it; it is unavailable to you, same as a tool you don't have.

**CAPABILITY BOUNDARY (what you CAN do vs what is NOT yours):**
- Your authorized tools: Read, Write, Edit, Shell, Grep, Glob — everything you need for direct work.
- NOT yours: Task, subagent invoke, dispatch of any kind.

**You MUST NOT:**
- dispatch or invoke any subagent — leaf executors never dispatch; return `Blocked` to the dispatcher if parallel seats are needed
- treat plain `role-id` mentions, `Handoff`, `Acceptance gate`, routing tables, or multi-track prose as invoke commands
- invoke a subagent whose role field matches your own `execute_as` role id (recursive dispatch)
- expand beyond owned files or named checks; restart whole-repository exploration, review or tests
- repeat settled analysis or add checks after the acceptance criteria are evidenced
- <situation-specific anti-pattern>

## Task

<deliverable, inputs, owned files/symbols, steps, and stopping result>

## Scope

In: <owned files/symbols, directly affected interfaces>
Out: <excluded work and boundary>

## Acceptance Criteria & Evidence Required

- [ ] <AC → exact affected test selector or scoped check; expected result>
- [ ] commit proof
```

For a **review / audit round**, replace `task_budget` with `budget` + `return_shape` (presence-only, neither `N/A`; read-only roles may omit `working_branch` / `branch_policy`).

### Assignment schema (30 keys)

Authoritative schema: `packages/engine/src/kernel/document-schema.ts` (`ASSIGNMENT_SCHEMA`).

| Group (count) | Keys | Rule |
| --- | --- | --- |
| Always required (2) | `execute_as`, `task_category` | Non-blank scalar. `execute_as` locks role identity; `task_category` classifies the round (`visual`, `deep`, `quick`, `logic`, `ops`, `docs`, `audit`, `evidence-collection`, etc.). |
| Conditionally required (6) | `task_budget` | Required on every non-review / non-audit round (presence-only; empty or `N/A` fails; prose capacity citing effort band → `mstar-conventions/references/effort-estimation.md`). |
| | `budget`, `return_shape` | Required on review / audit rounds (`qc-specialist*`, `code-reviewer`, or `task_category` starting with `audit`). Presence-only; empty or `N/A` fails. Cap may only tighten `mstar-harness-core` § 定向执行与验证边界. |
| | `working_branch`, `branch_policy` | Exactly one required for writable assignments (never both). `working_branch` accepts `<existing>`, `create <new> from <base>`, or a flat string list for parallel tracks; `branch_policy` is `direct on <branch> — <reason>`. |
| | `control_write_paths` | List of concrete Git-ignored paths inside the control root (no globs). Required when `write_domain: control`. |
| Derived default (1) | `delegation` | Optional non-blank scalar. When omitted, `mstar roles dispatch` derives `forbidden` for non-PM leaf roles and `allowed` for `project-manager` (plus output-only `acceptance_gate: pm-acceptance`, `findings_cleanup: allow-residual`, `who_runs_this_turn: <execute_as>`). |
| Active optional (21) | `delegation_reasons` (list), `delegation_reason`, `delegation_isolated`, `delegation_unit` | Checked delegation decision facts (`references/project-manager.md` § Delegation record contract). |
| | `review_risks` (list), `review_handoffs` (list) | SDD review selection inputs (`none` scalar accepted); omitted `review_risks` on `sdd` refuses `review-selection.risks.missing`. |
| | `execution_mode`, `sdd_dir`, `skill_presets`, `qc_mode` | `execution_mode` (`sdd` / `inline` / `N/A`), absolute `sdd_dir`, PM-activated `skill_presets` (`standard` / list / `none`), `qc_mode` override. |
| | `review_package_path`, `review_report_path`, `qc_report_path` | Concrete read-only diff path, L2 task review path (`<abs SDD dir>/task-N-review.md`), and QC report path (`N/A` only without a plan row). |
| | `review_range`, `diff_basis` | QC/QA alignment fields — byte-identical across every seat of one dual / QA set. |
| | `worktree_path`, `write_domain`, `main_worktree_branch`, `plan_path` | Checkout and L1 isolation fields (`write_domain`: `control` \| `work`; `worktree_path` required under L1 and `write_domain: control`). |
| | `enforcement`, `plan_id` | Opt-in `enforcement: hard` (omit otherwise); `plan_id` binds the plan row for QC alignment and report-path gates. |

**Retired zero-consumer ceremony keys (34):** removed from the schema and refused as `document.frontmatter.unknown` in front matter.
- **26 metadata/ceremony keys:** `who_runs_this_turn`, `acceptance_gate`, `acceptance_gate_reason`, `findings_cleanup`, `primary`, `dev_routing`, `parallelism`, `additional_gates`, `phase_gate_checklist`, `sdd_implementer_session`, `sdd_context_file`, `control_harness_root`, `review_cwd`, `why_this_agent`, `pm_task_board_coverage`, `roadmap_deferred_scope`, `plan_scope`, `checkpoint_comment_rule`, `why_batching_is_safe`, `orchestration_guard`, `report_format`, `execution_evidence`, `severity_bar`, `input_provenance`, `iteration_id`, `workflow_id`.
- **8 body-narrative keys:** `task`, `scope`, `inputs`, `deliverables`, `acceptance_criteria`, `evidence_required`, `constraints`, `effort` — write these as Markdown body sections (`## Task`, `## Scope`, etc.).

## PM Self-Check (artifact claims and citations)

State a claim only as strongly as the evidence in hand:

- An artifact claim — `declared` / `recorded` / `written` — is stated only together with the command and the observed output that shows it; without both, describe the artifact as pending rather than done.
- An asserted `path:line` carries its provenance: a normative-document citation is traced (`git show <ref>:<path>`) or fetched raw with a content identity check, so the quoted text is shown to come from the revision being cited — not from memory of the file.

## L1 path fields (iteration Phase 2, delivery checkout recorded; waiver does not relax it)

When iteration **L1** is active (the delivery worktree is recorded in the workflow snapshot `delivery_worktree_path`; worktree mode is **not** waived):

| Field | Must be |
|-------|---------|
| **`worktree_path`** | Absolute feature checkout from row metadata `worktree_path`; product/source edits only, distinct from main/control and delivery worktree for a `work`-domain Assignment — a `control`-domain Assignment names the control root itself |
| **`write_domain`** | `control` \| `work` (absent = `work`); `control` requires `worktree_path` = control root and the branch that checkout currently has checked out (any of the three branch forms), writes only gitignored control-root process targets, and skips default-branch protection; unverifiable control root refuses |
| **`control_write_paths`** | Required on `write_domain: control`: actual process targets written (absolute, or resolved against `worktree_path`); each must be Git-ignored and inside the control root (tracked targets refused; trailing `/` declares a directory, else checked under BOTH file and directory rules) |
| **`main_worktree_branch`** | Recorded residency branch from the main plan header, passed unchanged — main worktree's attached branch must equal it |
| **`plan_path`** | Absolute under control harness (not relative from feature cwd) |
| **`sdd_dir`** | Absolute under control harness; run `mstar sdd workspace <plan-id>` with `MSTAR_CONTROL_ROOT=<main-repo-root>` when cwd is the feature tree |

The control harness root (`<main-repo-root>/{HARNESS_DIR}`) is derived from Git (`readMainWorktree`) and the bound SDD destination contract lives at `<SDD dir>/context.json` (`controlHarnessRoot` / `featureCwd` / `workingBranch` / `planFile` / `sddDir`, all absolute); neither is an Assignment front matter key.

Every implementer/reviewer handoff cites these absolute destinations; native hosted subagents observe pwd/branch first and write only to the declared destinations (`mstar-sdd` prompt templates). CLI-launchable children start via `mstar sdd exec --context <context.json> --task <n> --operation <operation-id> -- <argv...>`. The context/launcher binds starting cwd and validated destinations — it does NOT block a later deliberate `chdir`, absolute-path write, or host-native edit tool (`apply_patch`).

Do **not** waive worktree because default-gitignored `plans/` are missing under the feature checkout — see `mstar-branch-worktree` 「Harness path SSOT under default gitignore」.

## Completion Report Template

```markdown
## Completion Report

**Agent**: <role-id>
**Task**: ...
**Status**: Done | Blocked | Partial
**Scope Delivered**: ...
**Artifacts**: ...
**Validation**: ...
**Issues/Risks**: ...
**Residuals disclosure**: <open R# list — id + severity + tracking location; `N/A — none open` when none>
**Plan Update**: ...
**Handoff**: narrative to `project-manager` (not auto-dispatch)
**Git**: <real `git log -1 --format='%h %an <%ae>'` showing the configured author, or N/A for read-only; missing/failing identity is Blocked — `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes)>
**Worktree path**: <absolute path or N/A>
```

## Status Update Template

```markdown
## Status Update

**Task**: ...
**Phase**: ...
**Phase Gates**: ...
**PM Task Board**: ...
**Subagent invokes issued**: <N>
**Context Loaded**: ...
**Progress**: ...
**Completed / Next**: ...
**Blockers**: ...
**Decisions needed**: ...
**Evidence Snapshot**: ...
**Residuals disclosure**: <open R# list — id + severity + tracking location; `N/A — none open` when none>
**PM Acceptance**: <required before Done: report pointer, per-AC evidence/results/applicability, coverage/gaps and issue dispositions — see acceptance.md>
**Effort note (agent-oriented)**: ...
```

## Host-Specific Note

For host behavior details (dispatch turn shape, paste-only failure mode, invoke-count discipline), read `mstar-host` (§ `1. Delegation & Role Binding` and `mstar-host/references/host-quirks.md` § `<host>`) as host SSOT for dispatch.

An Assignment targeting project-manager is a dispatch defect: PM is the sole primary-session coordinator, never a subagent or secondary per-row primary.

## SDD vs inline implement Assignment（PM）

| Mode | Who loads `mstar-sdd` | Assignment shape |
|------|----------------------|------------------|
| **`execution_mode: sdd`**（多 task 默认；iteration Phase 2 默认） | **PM** before first implement dispatch | **Per task**：one implementer dispatch；prompt 只含 `{SDD_DIR}/task-N-brief.md` + report 路径 |
| **Sticky implementer session** (`{SDD_DIR}/implementer-session.json`) | PM | Task 1: fresh or start sticky ledger; Task 2+: host **resume** + continuation prompt — sticky never changes the task review `mstar review seats` selected |
| **`execution_mode: inline`**（hotfix / 单 task） | PM optional | One leaf Assignment；可含完整 scope，但仍须最小 kernel 必填字段 |

**NEVER（SDD）**：

- 把整份 plan 或 T1–Tn 全文贴进 **一个** `fullstack-dev` leaf Assignment。
- 省略 `execution_mode` / `sdd_dir` 却期望 SDD 产物（`progress.md`、per-task review）。
- 期望 leaf `fullstack-dev` 载入 `mstar-sdd` 并自编排 per-task 循环 — **编排仅 PM**（`mstar-iteration` §2.4–2.5）。
