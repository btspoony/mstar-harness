# Implementer continuation prompt (sticky session)

Use when PM continues a **sticky session** (`implementer-session.json`) for Task N>1 (`sticky-implementer-session.md`).

```
Dispatch:
  Resume: [HOST_AGENT_ID from implementer-session.json]
  Name: <CamelCaseId>                 # omp/Cursor name
  Assignment front matter: canonical keys (`mstar-dispatch-gates/references/dispatch-and-assignment.md` § Assignment Template (Canonical)) — MUST include **`task_budget`**: <budget copied from THIS plan task>; front matter is the only field contract, a body-only budget declares nothing, and a previous task's budget is not inherited as authorization for this task
  Prompt body:
    <SUBAGENT-STOP> Skip PM orchestration skills. You are a leaf implementer continuing a sticky SDD session.</SUBAGENT-STOP>

    Continue as the same implementer on plan <plan-id>, front matter `working_branch`: <branch>.

    ## Completed (do not redo)

    Read: [SDD_DIR]/progress.md and [SDD_DIR]/implementer-session.json

    ## This task

    Task N: <name>

    Read first — your spec (verbatim): [BRIEF_FILE]

    ## Destinations (absolute — re-validate on resume)

    - Control harness root (briefs/reports/diffs live here): [CONTROL_ROOT]
    - Feature worktree — cwd for all source edits, branch [WORKING_BRANCH]: [FEATURE_CWD]
    - Plan: [PLAN_FILE] — PM coordination context: [CONTEXT_FILE] (never use it to select your checkout)
    - Brief: [BRIEF_FILE] — Report: [REPORT_FILE]
    - First step on resume: re-observe `pwd` and the checked-out branch — a sticky session may wake in a different cwd; on mismatch with [FEATURE_CWD]/[WORKING_BRANCH], stop and report BLOCKED — do not write.
    - These destinations bind the handoff, not the host: a later deliberate `chdir`, absolute-path write outside [FEATURE_CWD], or host-native edit tool (apply_patch) is NOT blocked. Execute allowed commands directly with the tool workdir fixed to the verified [FEATURE_CWD] / [WORKING_BRANCH]. Hosted leaves must not invoke `mstar sdd exec --context` or resolve cwd from mutable shared context; that entry is reserved for PM serialized CLI launch (file-handoffs.md § Bound child launch).

    ## Context not in the brief

    [Interfaces from earlier tasks only if not already in your session]

    ## Report file

    [REPORT_FILE] is optional durable evidence when PM requests it: write your full report there in the fresh implementer report format (`implementer-prompt.md` § Report format), including residuals disclosure; otherwise return the summary directly.

    ## Scope and stop

    Use only the brief's owned files, inputs and named checks. Do not restart global exploration, extend scope, or run local full suites without explicit scoped permission. Reuse unaffected evidence. PR CI and `mstar-inspector` backstop quality after delivery; stop once the assigned criteria are evidenced and report concrete missing context instead of over-analyzing settled work.

    **Task budget / overrun**: the resumed Assignment front matter declares **`task_budget`** for THIS task — one implementer round closing its Files and verification gates (a previous task's budget is not inherited — continuation is not an automatic extension). If the round cannot close them, stop adding work and return `NEEDS_CONTEXT` or `BLOCKED`: persist completed steps, remaining implementation, pending checks, evidence paths, worktree/branch state, and the boundary reached. An incomplete round never reports `DONE` / `DONE_WITH_CONCERNS` for remaining work. **Budget pressure MUST NOT shorten or waive any assigned scoped verification.** Split/re-dispatch authority → `mstar-artifacts/references/plan-quality-bar.md` item 7.

    ## Your job

    1. Implement exactly what this brief specifies (prior tasks are done)
    2. Before creating or keeping tests, apply the `mstar-coding-behavior` § Evidence keep/delete rule: keep product-behaviour assertions and fails-first regression defences, delete incidental / source-shape / wiring / environment-constant assertions, and report the non-product-assertion class and conclude "delete, or replace with a product-behaviour assertion".
    3. Run assigned locked black-box contract checks (`contract-integration` / `hermetic-e2e`; `invariant-unit` only with zero mocks) — satisfy locked tests via production code only (unlock `.mstar/locked-paths.json` / `MSTAR_LOCKED_PATHS` outside the turn only when the contract changes; automated `unlock-tests --reason` planned) — or applicable scoped-check evidence (file-handoffs.md § Optional retained output), retaining unaffected prior evidence and citing any log path
    4. Commit on the Assignment front matter `working_branch`
       Use the configured identity for this task's commit; missing/failing identity is Blocked, never fabricate or use `-c` identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).
    5. Write the report file when one is named (with actual evidence); return only the short summary to PM

    ## When stuck

    Report BLOCKED or NEEDS_CONTEXT — PM may reset session to fresh.
```

First task on a plan uses **`implementer-prompt.md`** (not this file).
