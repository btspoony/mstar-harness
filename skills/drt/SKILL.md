---
name: drt
description: "Direct work entry: one View completes one bounded unit and ends, with no PM, plan row, Done, QC tri-review or delivery chain. Use when the user wants a bounded request executed directly (audit, review, cleanup, governance pass, docs, harness text) without iteration or multi-plan orchestration."
---

# drt（direct entry）

## Entry

- Mode: `direct · read-only` | `direct · writable` | `direct · verification`
- View: the role the direct protocol resolves — an explicit role binding wins (a PM Assignment names it), otherwise the request shape selects one role
- Authority: the read-only report / tracked writes inside the declared scope / authorized environment checks only
- Exit: the read-only report (a dispatched review or QC seat writes its Assignment's report path), the `AC | Evidence | Result` table, or the verification evidence report; no Done, plan row or QC tri ownership
- Escalation: `pm` for one plan or hotfix; `/iteration-start` for iteration work

## Direct protocol

1. Resolve one role: an explicit binding wins — including the View a PM Assignment names — otherwise infer it from the request shape. An unknown, malformed or ambiguous identity stops and names the canonical role list as recovery.
2. Derive the request's observable facts and preset decision. A PM Assignment is the dispatched context: its `Execution mode`, `Task category`, `QC mode` and method fields supply the facts (`sdd`, `review-audit`, `pr-review`, `qc`, …) and the assigned review/QC method. Map the Assignment's `Skill presets:` decision to the selector exactly: explicit `none` ⇒ `--preset none` (identity plus triggered role-owned methods); an ordinary leaf baseline (omitted or `standard`) ⇒ `--preset direct`, which drops `mstar-harness-core`, `mstar-roles`, `mstar-host` and `mstar-dispatch-gates`; the PM `standard` baseline stays lead-only, and the PM identity is refused by the direct loader under every preset, including `direct` and `none`. The Assignment's `Skill presets` field activates the role's topic methods through the role package, never the PM baseline. For a dispatched SDD L2 seat, `review_package_path` is the diff input and `review_report_path` is the required report it writes; a QC seat uses `qc_report_path`, or an explicit `qc_report_path: N/A` with no `plan_id` for conversation-only QC. For that explicit no-plan conversation-only QC the resolver returns no report path: deliver the QC report in conversation, never demand a file and never ask the coordinator to transcribe it. An implementation seat publishes its AC report. The Assignment's `Execution mode` selects the method and request wording cannot replace it; an optional request fact adds only its declared targets. Consume the structured `--assignment` result as authoritative for role, preset, method, writable authority and report path, and never re-infer method or exit from request wording. A dispatched startup consumes a materialized normalized Assignment file at an absolute path (`--assignment <file>`); inline Assignment text alone is not a selector input — materialize it with the existing Assignment schema first, and no stdin or second format is accepted. `pr-review` implies the audit method; `dispatch` implies the route boundary; high-risk and owner-choice follow their actual conditions.
3. Select the role's closure from `mstar-roles/references/capability-declarations.json` and validate the selected targets: each is a readable regular document (a symlink to one is fine) and each selected chapter is an exact section heading, not text inside a fenced example; an unrelated unselected target does not matter. The asset is generated from the engine SSOT and carries the declarations, trigger vocabulary, request kinds and direct exclusions, so this works without the CLI, engine or role hub. Identity, anti-recursion NEVER rules and evidence obligations always load; role-owned methods stay available under `none` when their action trigger holds; optional topic presets do not. Stop on an unknown role, undeclared target, unreadable target or missing chapter, escalation-only load, relabeled class or authority-widening declaration.
4. Execute exactly one bounded unit under the loaded identity, publish the Mode's artifact — for a dispatched seat, the method and any report path from `mstar roles direct --assignment <file>`; when that result has no report path for an explicit no-plan conversation-only QC, return the report in conversation — and stop. Lifecycle, Done, plan/iteration mutation, delivery or merge authority ends the unit and names the lead route; this session never becomes a coordinator and dispatches no second role seat.

## Selecting a closure

`mstar roles direct --assignment <file>|--role <id>|--request-kind <kind> [--trigger <token>] [--preset direct|none] [--skill-presets <none|standard>] [--mode read-only|writable|verification] [--intent bounded-unit|plan|iteration|done|delivery] [--roles-dir <dir>] [--skills-dir <dir>] [--host <host-id>] [--facts]` resolves the role, prints the loaded entries with chapters, escalation hints and the exit artifact, or refuses with recovery. `--facts` prints the trigger vocabulary, request kinds, direct exclusions and the high-risk/owner-choice conditions from the engine SSOT. The default corpus is the checkout's `skills/`; `--host omp|opencode|dsh|cursor|agy|codex|qoder` resolves that host's installed bundled corpus to a concrete root and refuses when it is absent, even when the checkout has skills; explicit root flags outrank `--host`, and the response names the effective roots and their source. When nothing resolves the refusal names the exact `--roles-dir`/`--skills-dir` recovery. `--preset` defaults to `direct` (or `none`); `standard` is lead/PM engine use and refuses here, and `--mode` defaults to `read-only`.
Request kinds: `ui`→`frontend-dev`+`ui`; `implementation`→`fullstack-dev`+`repo-write`; `architecture`/`decision-record`→`architect`+`plan-documentation`; `audit`/`review`→`code-reviewer`+`review-audit` (Mode B/C; SDD task review Mode A is the dispatched context bound by the Assignment, not a request-kind inference); `pr-review`→`code-reviewer`+`pr-review`; `ops`→`ops-engineer`; `production-deploy`/`destructive-production-change`/`no-tested-rollback`→`ops-engineer`+`high-risk`; `e2e`→`ops-engineer`+`e2e`; `documentation`→`writing-specialist`+`doc-corpus`; `harness-text`→`prompt-engineer`+`harness-text`.

## Standalone packs

Registered standalone task packs keep their own declared closures, never this role loader: `/amazing-wish` boots its task card only (no host page); `orche` / `/orche` boots its task card and host page. A unit that needs lifecycle, role, preset or host semantics stops and hands off.

## Evidence

The read-only report (or the Assignment's L2 review / QC report path), the `AC | Evidence | Result` table with a real check per AC (writable units publish the AC list before the first edit), or the verification evidence report.

## References

Role identity → the identity target in `mstar-roles/references/capability-declarations.json`; capability declarations, trigger facts, request kinds, direct exclusions, the lead-role refusal and the shared family parameters → that same asset (generated from the engine SSOT; no CLI needed). Open `mstar-roles` only when identity or preset selection itself is disputed. Direct Mode/Authority/Exit semantics → `mstar-harness-core/references/entry-contract.md` for a conflict only, never as a startup load.
