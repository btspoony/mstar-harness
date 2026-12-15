# `codebase-skills-improve` direct card

## Entry

- Mode: `direct · writable`; View: `prompt-engineer`; one seat, no second seat.
- Authority: agent-facing text edits inside the requested `path|subsystem`, plus the ADR that settles one decision; no issue capture, merge, plan file or workflow row.
- Dry-run: `dry-run` publishes the claim inventory with carrier classes and gaps, writes no edit and claims no byte result.
- Gate: publish the AC list before the first edit — every claim cited with `file:line`, every deletion carrying its replacement proof, every unvalidated candidate kept and reported, every gap named with its owning check.
- Escalation: a pending decision, a product decision, or multi-plan work stops and hands off to the `pm` skill or the `pm-iteration` skill.
- Exit: the scorecard row per file plus `AC | Evidence | Result`.
- Constraints: never delete prose without an executable replacement, a validated canonical link or a no-op probe; never treat a passing static check as efficacy; recovery and safety text is not disposable; a settled durable decision moves to `{ADR_DIR}`; no plan file or workflow row is written.

## Inputs and triggers

- Input `[path|subsystem] [dry-run]`: a scope token narrows the pass; no token means the repository's agent-facing text; `dry-run` is the read-only exit above.
- Invoking the command authorizes the text edits its scope names — never issue capture, merge, runtime code patching or a scope wider than the named corpus.
- Open `method` (`references/direct/agent-text-ablation.md`) before the first claim classification, for the carrier ladder, link quality, the mutation-proof gate, the safety stops and the scorecard.

## Workflow

1. Write the claim inventory to the round's carrier before the first edit; each claim is `file:line` plus its obligation and a class.
2. Climb each claim to the strongest carrier that holds it, keeping prose where no higher rung is verified.
3. Prove each deletion with its recorded command and observed output; keep unvalidated candidates and report them.
4. Record the scorecard, name every gap with its owner, and publish `AC | Evidence | Result`.
