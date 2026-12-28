---
name: drt
description: "Direct leaf entry: one View completes one bounded unit and ends with no plan row, Done or delivery chain. Use for direct execution or verification without orchestration."
---

# drt（direct entry）

## Entry

- Mode: `direct · read-only` | `direct · writable` | `direct · verification`
- View: dynamic leaf role; explicit binding wins (a PM Assignment names it), else request shape selects one role
- Boot: entry → `skills/drt/SKILL.md`; cold start never loads `mstar-harness-core`, `mstar-roles`, `mstar-host`, `mstar-dispatch-gates`, `mstar-phase-gates`; zero delegation
- Authority: read-only report / scoped tracked writes / authorized environment checks
- Exit: read-only report (dispatched permitted review writes its report path), `AC | Evidence | Result` table, or verification evidence report; no Done, plan row or formal QC ownership
- Escalation: `pm` for a plan/hotfix; `pm-iteration` for iteration work; `mgr` for persistent multi-`drt` non-delivery orchestration

## Direct protocol
1. Resolve one role: explicit binding wins, else infer from request shape. An unknown, malformed or ambiguous identity stops and names the canonical role list as recovery.
2. Derive request facts and preset. `Skill presets:` maps `none` → `--preset none`, omitted/`standard` → `--preset direct` (drop the five core load-matrix skills), named list → omit `--skill-presets`. `Execution mode` selects the method; `--assignment <file>` is authoritative for role, preset, method, writable authority and report path. Details → `references/closure-and-request-kinds.md`.
3. Select the role's closure from `mstar-roles/references/capability-declarations.json` (generated from the engine SSOT): each target is a readable regular document and each selected chapter an exact section heading, not text inside a fenced example. Identity, anti-recursion NEVER rules, evidence obligations and `owner-choice` advice always load; role-owned methods stay under `none` when triggered. Stop on unknown role, undeclared/unreadable target or missing chapter, escalation-only load, relabeled class or authority-widening declaration.
4. Execute one bounded unit, publish the Mode's artifact (method and report path from `mstar roles direct --assignment <file>`; conversation-only no-plan review reports in conversation), and stop. `direct · verification` runs `mstar verify init|packet|record|status` standalone with `--goal`/`--goal-file`. Lifecycle, Done, plan/iteration mutation, delivery or merge authority ends the unit and names the lead route; this session never coordinates or dispatches a second seat.

## Decision Rules
`mstar roles direct --assignment <file>|--role <id>|--request-kind <kind> [--trigger <token>] [--preset direct|none] [--mode read-only|writable|verification] [--host <host-id>]` resolves the role, prints loaded entries and exit artifact, or refuses with recovery; `--facts` prints the SSOT vocabulary. Flag details → `references/closure-and-request-kinds.md`.

The default corpus is the checkout's `skills/`; `--host omp|opencode|dsh|cursor|agy|codex|qoder` resolves that host's corpus to a concrete root: `omp`, `opencode`, `dsh` and `codex` serve a checkout `skills/` corpus first only when every selected closure target is a readable regular file there; only a selected target that is missing, unreadable or not a regular file permits fallback to an installed corpus that passes the same check, while a readable target whose declared chapter is absent keeps the checkout authoritative and refuses `roles.closure.chapter.missing`; `cursor`, `agy` and `qoder` resolve only their install and refuse when it is absent, even when the invocation directory has skills; the served tree is labelled `host:<id>:checkout` or `host:<id>:installed`; an explicitly selected corpus is never retried; explicit root flags outrank `--host`, and the response names the effective roots and their source.

## Evidence
The read-only report (or the Assignment's review report path), the `AC | Evidence | Result` table with a real check per AC (writable units publish the AC list before the first edit), or the verification evidence report.

## References
Role identity, declarations, triggers, request kinds, exclusions and family parameters → `mstar-roles/references/capability-declarations.json`. Open `mstar-roles` only when identity or preset selection is disputed. Mode/Authority/Exit → `mstar-harness-core/references/entry-contract.md` on conflict only, never as a startup load.
