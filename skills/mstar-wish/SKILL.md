---
name: mstar-wish
description: "Use when feature, requirement or goal needs 10x/100x analysis or `/amazing-wish`: falsifiable target, 3 approaches, cheapest falsifier. Read-only."
---

# Morning Star Wish

## Entry

- Mode: `direct · read-only`; View: `none`; Exit: report. Next: cross-session `orche` (`handoff`) or `pm` / `pm-iteration`.

## Load Order

- Standalone task pack: read-only, core excluded; stop and hand off (lead entry).
- Closure: `skill=mstar-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=empty+constrained+past-read-only; references/wish-prompt.md=user-requested-reusable-prompt+cross-product-comparison`

## Workflow

1. **Evidence.** Read repo/product/chat; name product/user/baseline/direction, source per number, rest assumed.
2. **Constraints.** Hard (security, privacy, a11y, legal, contractual, platform, budget, user-fixed) bind all.
3. **Problem existence.** Should it exist? Wrong goal or defect workaround; deletion may lead.
4. **Target.** One user-value quantity, 10x/100x: `baseline x factor` up, `baseline / factor` down.
5. **Three Approaches.** Delusional (lead), ambitious, conservative: mechanism, feasibility/cost/risk, validation.
6. **Falsification.** Metric, guardrails, baseline, target, source, cheapest experiment, kill/change-mind; unmeasured = `unknown` + first measure.
7. **Wish Report default.** Fields below; omit Wish Prompt unless requested (closure tokens).
8. **Stop.** Report; next: `orche` (`handoff`: lead design, launch `pm`/`mgr`) or `pm`/`pm-iteration`.

## Decision Rules

- **Delusional leads;** others state why not; keep target as hypothesis.
- **Read-only:** no edit, issue, plan/workflow row, commit/branch; hand off via `orche` or `pm`/`pm-iteration`.
- **Evidence or hypothesis:** unsourceable claims need a falsifier.
- **User value, not metric motion:** gaming, dark patterns, hidden failures, shifted cost fail; list risks.
- **Ambition never drops a hard constraint;** infeasible.

## Evidence

- `Evidence`: product, user, baseline, direction, sources, assumptions.
- `Constraints`: hard constraints binding all approaches.
- `Problem-existence challenge`: needed?
- `Delusional wish` (lead): target, mechanism, feasibility/cost/risk, validation.
- `Ambitious` / `Conservative`: same fields, plus why not lead.
- `Metric/Falsifier`: metric, factor, guardrails, baseline -> target (source or `unknown` + measure), experiment, kill.
- `Candidate Track Split`: decoupled concurrent `pm` tracks vs serialize.
- `Verification Topology`: recommended `verification_surface` x `verification_cadence` x `mgr` (`pm-iteration`/multi-track/`>=3` UI or complex interactive -> `async-sidecar` + `mgr`, or single-session `sync-checkpoint` fallback; 1-2 UI/contract/pivot -> `sync-checkpoint` + blind `verifier`; docs/unit-only -> `final`).
- `Open Decisions`: Owner choices blocking start.

## References
`cross-product-comparison`: two products on one shape.
