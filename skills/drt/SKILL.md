---
name: drt
description: "Direct work entry: one View completes one bounded unit and ends, with no PM, plan row, Done, QC tri-review or delivery chain. Use when the user wants a bounded request executed directly (audit, review, cleanup, governance pass, docs, harness text) without iteration or multi-plan orchestration."
---

# drt（direct entry）

## Entry

- Mode: `direct · read-only` | `direct · writable` | `direct · verification`
- View: the role the direct protocol resolves — an explicit role binding wins, otherwise the request shape selects one role
- Authority: the read-only report / tracked writes inside the declared scope / authorized environment checks only
- Exit: the read-only report, the `AC | Evidence | Result` table, or the verification evidence report; no Done, plan row or QC seat
- Escalation: `pm` for one plan or hotfix; `/iteration-start` for iteration work

## Direct protocol

1. Resolve one role: an explicit binding wins; otherwise infer it from the request shape. An unknown, malformed or ambiguous identity stops and names the canonical role list as recovery.
2. Derive the request's observable facts and preset decision: `direct` is the default and drops the lifecycle startup targets `mstar-harness-core`, `mstar-roles`, `mstar-host` and `mstar-dispatch-gates`; `standard` is the lead/PM baseline; `none` keeps identity plus triggered role-owned methods. `pr-review` implies the audit method; `dispatch` implies the route boundary; high-risk and owner-choice follow their actual conditions.
3. Select the role's closure from the capability declarations and validate it. Identity, anti-recursion NEVER rules and evidence obligations always load; role-owned methods stay available under `none` when their action trigger holds; optional topic presets do not. Stop on an unknown role, undeclared target or chapter, escalation-only load, relabeled class or authority-widening declaration.
4. Execute exactly one bounded unit under the loaded identity, publish the Mode's artifact and stop. Lifecycle, Done, plan/iteration mutation, delivery or merge authority ends the unit and names the lead route; this session never becomes a coordinator and dispatches no second role seat.

## Selecting a closure

`mstar roles direct --role <id>|--request-kind <kind> [--trigger <token>] [--preset direct|none] [--mode read-only|writable|verification] [--intent bounded-unit|plan|iteration|done|delivery] [--roles-dir <dir>] [--skills-dir <dir>] [--host <host-id>] [--facts]` resolves the role, prints the loaded entries with chapters, escalation hints and the exit artifact, or refuses with recovery. `--facts` prints the trigger vocabulary, request kinds, direct exclusions and the high-risk/owner-choice conditions from the engine SSOT. The default corpus is the checkout's `skills/`; `--host omp|opencode|dsh|cursor|agy|codex|qoder` resolves that host's corpus to a concrete root: `omp`, `opencode`, `dsh` and `codex` serve a checkout `skills/` corpus first only when every selected closure target is a readable regular file there; only a selected target that is missing, unreadable or not a regular file permits fallback to an installed corpus that passes the same check, while a readable target whose declared chapter is absent keeps the checkout authoritative and refuses `roles.closure.chapter.missing`; `cursor`, `agy` and `qoder` resolve only their install and refuse when it is absent, even when the invocation directory has skills; the served tree is labelled `host:<id>:checkout` or `host:<id>:installed`; an explicitly selected corpus is never retried; explicit root flags outrank `--host`, and the response names the effective roots and their source. When nothing resolves the refusal names the exact `--roles-dir`/`--skills-dir` recovery. `--preset` defaults to `direct` (or `none`); `standard` is lead/PM engine use and refuses here, and `--mode` defaults to `read-only`.
Request kinds: `ui`→`frontend-dev`+`ui`; `implementation`→`fullstack-dev`+`repo-write`; `architecture`/`decision-record`→`architect`+`plan-documentation`; `audit`/`review`→`code-reviewer`+`review-audit` (Mode B/C; SDD task review Mode A needs a PM brief, implementer report and diff and is not a direct request); `pr-review`→`code-reviewer`+`pr-review`; `ops`→`ops-engineer`; `production-deploy`/`destructive-production-change`/`no-tested-rollback`→`ops-engineer`+`high-risk`; `e2e`→`ops-engineer`+`e2e`; `documentation`→`writing-specialist`+`doc-corpus`; `harness-text`→`prompt-engineer`+`harness-text`.

## Standalone packs

A registered standalone task pack — `/amazing-wish` — boots its own task card only, never this role loader. The `orche` / `/orche` pack is proposed, not shipped or registered (`docs/adr/proposed/architecture/2026-12-09-orche-communication-entry.md`); do not boot it. A unit that needs lifecycle, role, preset or host semantics stops and hands off.

## Evidence

The read-only report, the `AC | Evidence | Result` table with a real check per AC (writable units publish the AC list before the first edit), or the verification evidence report.

## References

Role identity and capability declarations → the role capability inventory; open `mstar-roles` only when identity or preset selection itself is disputed. Direct Mode/Authority/Exit semantics → `mstar-harness-core/references/entry-contract.md` for a conflict only, never as a startup load.
