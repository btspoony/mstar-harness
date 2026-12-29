---
name: mstar-wish
description: "Use when feature, requirement or goal needs 10x/100x analysis or `/amazing-wish`: falsifiable target, 3 approaches, cheapest falsifier. Read-only."
---

# Morning Star Wish

## Entry

- Mode: `direct · read-only`; View: `mstar view serve` when Owner decides; Exit: report. Next: `orche` (`handoff`) or `pm`/`pm-iteration`.

## Load Order

- Standalone task pack: read-only, core excluded; stop and hand off (lead entry).
- Closure: `skill=mstar-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; references/command-entries/amazing-wish.md=empty+constrained+past-read-only; references/wish-prompt.md=user-requested-reusable-prompt+cross-product-comparison`

## Workflow

1. **Evidence.** Inspect repo/chat (product/user/baseline/direction, cited, rest=assumed). With `.agents/skills/{design-principles,project-goals}/SKILL.md`, note 4-field card (P#/conflict, goal/guardrail, probe vs assumption, flip) & tier (`L0`=stop: risk/irreversible/conflict/uncalibrated; `L1`=opt-in reversible+log).
2. **Constraints.** Hard (security, privacy, a11y, legal, platform, budget, fixed) bind all.
3. **Problem existence.** Needed? Wrong goal or defect workaround; deletion may lead.
4. **Target.** One value metric, 10x/100x: `baseline x factor` up, `baseline / factor` down.
5. **Approaches.** Delusional (lead), ambitious, conservative: mechanism, cost/risk, validation.
6. **Falsification.** Metric, guardrails, baseline->target, cheapest test, kill; unmeasured=`unknown`+measure.
7. **Report.** Fields below; omit Wish Prompt unless requested (closure tokens).
8. **Stop.** Write `{NOTES_DIR}/YYYY-MM-DD/<slug>/goal-contract.md` (`decisions[]`), run `mstar view serve --target <selector>`, hand off via `orche`/`pm`.

## Decision Rules

- **Delusional leads;** others state why not; keep target as hypothesis.
- **Read-only:** no code/branch/plan edits (only gitignored Anchor Bundle); hand off via `orche` or `pm`.
- **Evidence or hypothesis:** unsourceable claims need a falsifier.
- **User value, not metric motion:** gaming, dark patterns, hidden failures, shifted cost fail; list risks.
- **Ambition never drops a hard constraint;** infeasible.

## Evidence

- `Evidence`: product, user, baseline, direction, sources, assumptions.
- `Constraints`: hard constraints binding all approaches.
- `Problem-existence challenge`: needed?
- `Delusional wish` (lead): target, mechanism, feasibility/cost/risk, validation.
- `Ambitious` / `Conservative`: same fields, plus why not lead.
- `Metric/Falsifier`: metric, factor, guardrails, baseline->target (`unknown`+measure), experiment, kill.
- `Candidate Track Split`: concurrent `pm` tracks vs serialize.
- `Verification Topology`: `surface` x `cadence` x `mgr` (multi/`>=3` UI -> `async-sidecar`+`mgr`; 1-2 UI/contract -> `sync-checkpoint`+`verifier`; docs/unit -> `final`).
- `Open Decisions`: Owner choices blocking start.

## References
`cross-product-comparison`: two products on one shape.
