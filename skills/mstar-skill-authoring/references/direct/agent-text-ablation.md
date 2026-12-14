# Direct agent-text ablation

Detail for the `/codebase-skills-improve` writable pack. Every requirement in agent-visible text has a strongest available carrier; prose is the weakest.

## The ladder

1. **Executable constraint** — a check that fails when the requirement is violated: a lint guard, a schema field, a validator, a refusal that names its fix. The enforcing code is its one home.
2. **Validated canonical link** — a pointer to the clause's owner meeting every property in § Link quality.
3. **Concise judgment prose** — the decision no check and no owner states: ordering under conflict, a trade-off, a stop condition. The only rung that costs context on every load.

State each requirement at the highest rung that can carry it; prose remains where no higher rung holds it or its stronger carrier is not yet verified.

## Link quality

All four properties must hold; a pointer failing one is a candidate and the prose it would replace stays.

- **Canonical** — the target is the contract's one home, not a second copy that can drift.
- **Resolvable at HEAD** — path and named section exist now.
- **Owned** — the target's file or section owns that contract; a neighbour that merely mentions the rule is not an owner.
- **Contract-specific** — it names the exact clause. "See the docs", a bare directory or a whole skill standing in for one rule fails here first.

## Claim inventory

Write the inventory to the round's carrier before the first edit. List every claim as `file:line` plus the obligation it states, then classify:

| Class | Test | Disposition |
|---|---|---|
| `executable` | a named check fails when the requirement is violated | delete the prose, keep the check |
| `link candidate` | an owner states the same clause | replace with a link passing § Link quality |
| `judgment` | no check and no owner holds it | keep, in one sentence |
| `no-op` | the sentence carries no independent obligation | delete only after a no-op probe records the default behaviour |
| `unvalidated` | a deletion is proposed and the replacement is unproven | keep as prose, report the candidate |

A paragraph can carry one claim of each class; split it and dispose of each part on its own evidence. Classification is a hypothesis, never proof for a deletion.

## Mutation-proof deletion gate

A deletion lands only with one of three proofs, recorded with the command and its observed output: an executable replacement (mutate, observe the named check fail, restore, observe it pass); a link replacement (read the target at HEAD, confirm all four properties and the same obligation); or a no-op replacement (pressure prompt, observe the model already satisfies it). A no-op proof never removes a safety or recovery stop. Without one of these the prose stays and the round reports it `unvalidated`.

## Safety stops

Keep the prose and report a gap with its owner when the stronger carrier is advisory only, has a predicate blind spot, is not on the named path the text cites, or rests on an engine-owned table with an unproven duty. A gap is reported for a later change; an authoring round does not patch runtime code to close it.

## Ablation protocol

"Does this text earn its context?" is answered only at the evidence it was measured with: each arm's model-visible text differs from the other arm's, model identity is observed per run, and grading is blind against a rubric registered before the first run. A maintenance-only harness whose arms do not materialize closure content returns `insufficient evidence`, not a verdict. A passing static check is correctness, and correctness is never reported as efficacy.

## Scorecard

Close the round with one row per file: claims inventoried, executable, linked, judgment kept, no-op deleted, unvalidated kept; bytes before → after; each check with its exit code; every gap with its owner. Static correctness and model efficacy are separate rows, and neither implies the other.
