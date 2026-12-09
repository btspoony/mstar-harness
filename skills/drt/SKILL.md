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
2. Derive the request's observable facts and preset decision. A PM Assignment is the dispatched context: its `Execution mode`, `Task category`, `QC mode` and method fields supply the facts (`sdd`, `review-audit`, `pr-review`, `qc`, …) and the assigned review/QC method. Map the Assignment's `Skill presets:` decision to the selector exactly: explicit `none` ⇒ `--preset none` (identity plus triggered role-owned methods); an ordinary leaf baseline (omitted or `standard`) ⇒ `--preset direct`, which drops `mstar-harness-core`, `mstar-roles`, `mstar-host` and `mstar-dispatch-gates`; the PM `standard` baseline stays lead-only and the direct loader refuses it. The Assignment's `Skill presets` field activates the role's topic methods through the role package, never the PM baseline. The Assignment's `Execution mode` selects the method (`sdd` task review vs repo-write implementation) and request wording cannot replace it; an optional request fact adds only its declared targets, never a capability merely because the request mentions its domain. The selected target set is exact: consume the authoritative selector/asset output (`mstar roles direct`'s returned closure when available), never a prose reconstruction. For a dispatched Assignment, take the structured resolver result (`mstar roles direct --assignment <file>`): role, preset, method, writable authority and report path; use that method and exit verbatim and never re-infer them from the request. `pr-review` implies the audit method; `dispatch` implies the route boundary; high-risk and owner-choice follow their actual conditions.
3. Select the role's closure from the capability declarations and validate it. Identity, anti-recursion NEVER rules and evidence obligations always load; role-owned methods stay available under `none` when their action trigger holds; optional topic presets do not. Stop on an unknown role, undeclared target or chapter, escalation-only load, relabeled class or authority-widening declaration.
4. Execute exactly one bounded unit under the loaded identity, publish the Mode's artifact — for a dispatched seat, the method and report path from the resolver result — and stop. Lifecycle, Done, plan/iteration mutation, delivery or merge authority ends the unit and names the lead route; this session never becomes a coordinator and dispatches no second role seat.

## Selecting a closure

`mstar roles direct --role <id>|--request-kind <kind> [--trigger <token>] [--preset direct|none] [--mode read-only|writable|verification] [--intent bounded-unit|plan|iteration|done|delivery] [--roles-dir <dir>] [--skills-dir <dir>] [--host <host-id>] [--facts]` resolves the role, prints the loaded entries with chapters, escalation hints and the exit artifact, or refuses with recovery. `--facts` prints the trigger vocabulary, request kinds, direct exclusions and the high-risk/owner-choice conditions from the engine SSOT. The default corpus is the checkout's `skills/`; `--host omp|opencode|dsh|cursor|agy|codex` resolves that host's installed bundled corpus to a concrete root, and when nothing resolves the refusal names the exact `--roles-dir`/`--skills-dir` recovery. `--preset` defaults to `direct` (or `none`); `standard` is lead/PM engine use and refuses here, and `--mode` defaults to `read-only`.
Request kinds: `ui`→`frontend-dev`+`ui`; `implementation`→`fullstack-dev`+`repo-write`; `architecture`/`decision-record`→`architect`+`plan-documentation`; `audit`/`review`→`code-reviewer`+`review-audit` (Mode B/C; SDD task review Mode A is the dispatched context bound by the Assignment, not a request-kind inference); `pr-review`→`code-reviewer`+`pr-review`; `ops`→`ops-engineer`; `production-deploy`/`destructive-production-change`/`no-tested-rollback`→`ops-engineer`+`high-risk`; `e2e`→`ops-engineer`+`e2e`; `documentation`→`writing-specialist`+`doc-corpus`; `harness-text`→`prompt-engineer`+`harness-text`.

## Standalone packs

A registered standalone task pack — `/amazing-wish`, `orche` / `/orche` — boots its own task card and host page, never this role loader; a unit that needs lifecycle, role, preset or host semantics stops and hands off.

## Evidence

The read-only report (or the Assignment's L2 review / QC report path), the `AC | Evidence | Result` table with a real check per AC (writable units publish the AC list before the first edit), or the verification evidence report.

## References

Role identity and capability declarations → the role capability inventory; open `mstar-roles` only when identity or preset selection itself is disputed. Direct Mode/Authority/Exit semantics → `mstar-harness-core/references/entry-contract.md` for a conflict only, never as a startup load.
