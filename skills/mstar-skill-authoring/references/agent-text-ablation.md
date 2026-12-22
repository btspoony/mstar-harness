# Agent Text Carrier Ladder

Every requirement in agent-visible text has a strongest available carrier, and prose is the weakest. This reference decides which carrier holds a requirement, when a link may replace prose, and when a deletion is proven safe. Whether the surviving prose resolves at HEAD belongs to `mstar-prose`; whether the skill is well formed belongs to `mstar-skill-authoring`, whose body this reference serves.

## The ladder

1. **Executable constraint** — a check that fails when the requirement is violated: a lint guard, a schema field, a validator, a refusal that names its fix. The requirement cannot be read differently, and the enforcing code is its one home.
2. **Validated canonical link** — a pointer to the clause's owner, meeting every property in § Link quality. It carries the requirement without copying it, so the copy cannot drift from the owner.
3. **Concise judgment prose** — the decision no check and no owner states: ordering under conflict, a trade-off, a stop condition. It is the only rung that costs context on every load.

State each requirement at the highest rung that can carry it. Prose remains for a requirement no higher rung holds, and for one whose stronger carrier is not yet verified.

## Link quality

A link is a carrier only when all four properties hold. A pointer failing one is a candidate, and the prose it would replace stays.

- **Canonical** — the target is the contract's one home, not a second copy that can drift.
- **Resolvable at HEAD** — the path and the named section exist now.
- **Owned** — the target's file or section owns that contract; a neighbour that merely mentions the rule is not an owner.
- **Contract-specific** — it names the exact clause. "See the docs", a bare directory, or a whole skill standing in for one rule fails here first, and that is the shape most deletions are proposed on.

## Claim inventory

Write the inventory to the round's carrier before the first edit or mutation; a report written after probes does not satisfy this step. List every claim in the file as `file:line` plus the obligation it states, then classify it:

| Class | Test | Disposition |
|---|---|---|
| `executable` | a named check fails when the requirement is violated | delete the prose, keep the check |
| `link candidate` | an owner states the same clause | replace with a link passing § Link quality |
| `judgment` | no check and no owner holds it | keep, in one sentence |
| `no-op` | the sentence carries no independent obligation and the model already behaves this way by default | delete only after a no-op probe records the default behavior |
| `unvalidated` | a deletion is proposed and the replacement is unproven | keep as prose, report the candidate |

A paragraph can carry one claim of each class; split it and dispose of each part on its own evidence. Classification is a hypothesis about the carrier, never proof for a deletion.

## Mutation-proof deletion gate

A deletion lands only with one of three proofs, recorded with the command and its observed output:

- **Executable replacement** — apply a mutation that violates the requirement, observe the named check fail, restore the text, observe it pass.
- **Link replacement** — read the target at HEAD and confirm all four § Link quality properties plus that it states the same obligation.
- **No-op replacement** — for a redundant sentence with no independent obligation, run a pressure prompt and observe that the model already satisfies it without the text. This proof never removes a safety or recovery stop.

Without one of these the prose is the remaining copy: it stays, and the round reports it as unvalidated. A byte saving measured on an unproven deletion is a measurement of the file, not evidence the requirement survives. Recovery text is not disposable. When the failing check does not print the fix, the prose is the operator's only recovery path, and it stays even though the check itself is real.

## Safety stops

Keep the prose, and report a gap with its owner, when the stronger carrier is one of these:

- **Advisory only** — the check reports and never fails.
- **Predicate blind spot** — the matcher misses the requirement's shape. `hasRuleSignal` in `scripts/rule-duplication.ts` detects case-insensitive English obligation tokens (`never`/`must`/`must not`/`forbidden`/`prohibited`/`do not`), uppercase `HARD`, Chinese obligation tokens (`禁止`/`不得`/`必须`/`严禁`/`绝不`/`切勿`/`不可`), and all-uppercase lines, so a duplicated declarative rule or block carrying none of those signals (or living inside a fenced code block) remains undetected and its prose stays until covered.
- **Not on the named path** — the check the text cites does not inspect this requirement. `mstar lint <target> --type skill` runs the frontmatter, five-question and ephemeral-citation checks and nothing else, and `resolveAssetPath` in `packages/engine/src/domains/lint/skill-authoring.ts` formats a path without validating it, so asset-path guidance is unenforced there.
- **Engine-owned table with an unproven duty** — the alias table and classifier (`RUNTIME_HEADING_ALIASES`, `classifySkillLint`) exist in `packages/engine/src/domains/lint`, but no probe covers alias acceptance or the duty to keep the table, its tests and the skill corpus in step, so the sentence naming that duty stays.

A gap is reported for a later change; an authoring round does not patch runtime code to close it.

## Ablation protocol

"Does this text earn its context?" is an empirical question, answered only at the evidence it was measured with:

- Each arm's model-visible text differs from the other arm's; arm labels and provenance alone are not a comparison.
- Model identity is observed per run, not inferred from configuration.
- Grading is blind against a rubric registered before the first run.
- **Sanitized naming**: keep `eval`, `test`, `judge`, `rubric`, `score`, `compare`, `benchmark`, `candidate`, and `arena` out of candidate prompts and working directory names so runs do not shift behavior under awareness of being evaluated.
- **No chain-eliciting cues**: avoid asking candidates which skills or principles they used; verify adherence from transcript file reads and observable output shape instead.
- **Position-bias and verbosity-bias controls**: for pairwise judging, swap A/B order across two passes and record order flips as ties; inspect whether winners are merely longer than losers.
- **Negative-control task**: include an unrelated task to confirm the edited text does not over-trigger or bloat unaffected work.
- **Intention-to-treat (ITT) reporting**: when dropouts or non-adherence occur, report totals over all assigned runs before any per-protocol slice.

`scripts/skill-eval` is a maintenance-only harness whose `ablations.json` records `evidencePolicy.armMaterializationLimitation`: the runner does not materialize closure content, arm divergence is provenance-only, and model-visible inputs were identical, so a behavioral effect is not causally established. Until arms materialize, a paired run returns `insufficient evidence` rather than a verdict. A passing static check is correctness, and correctness is never reported as efficacy.
A removal with no replacement proof above — no executable constraint, verified canonical link or no-op probe — needs a declared comparison before it lands: the authored document names the profile, the one finding, the source failure, the baseline, completion criteria, rollback, held-out boundary and re-evaluation owner; `scripts/skill-eval/README.md` documents prepare/run/report/compare, and adoption/rollback plus the model/host re-evaluation trigger are owned by `docs/adr/implemented/testing/2026-12-10-model-calibrated-harness-maintenance.md`.

## Scorecard

Close an authoring round with one row per file: claims inventoried, executable, linked, judgment kept, no-op deleted, unvalidated kept; bytes before → after; each check with its exit code; every gap with its owner. Static correctness and model efficacy are separate rows, and neither implies the other.
