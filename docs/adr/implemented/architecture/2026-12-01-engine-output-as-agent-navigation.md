# ADR: Engine output is the agent's only navigation source

Status: implemented — all four self-navigation rules are delivered and the current envelope contract is specified in docs/specs/architecture/agent-navigation.md
Date: 2026-12-01

## Problem

The engine sells determinism to agents that cannot provide it themselves: state authority, idempotent writes, an audit trail. Its operator is an agent, and an agent does not read a CLI the way a trained operator does. Every session starts from nothing; its memory is `--help`, the receipt it just received and the refusal it just hit. Facing a refusal it changes one guess and retries — it does not stop to read a skill. It is trained to follow process, so the heavier the process reads, the more of the user's time it spends on process. From those facts follows the contract the engine has relied on since its first refusal and never stated: **engine output is the agent's only navigation source.** When an agent has to read a skill to learn its next step, the design has already failed.

Without the contract stated, the failure has a shape. One observed session bound a workflow's coordinator through the managed host tool and succeeded; the receipt said the binding was one-shot and that recovery was the only transition, and named nothing else, so the agent ran the CLI bind as well. The CLI refused that call four ways, and every refusal carried the same recovery sentence, spelled `--execution true --coordinator true` against two valueless boolean flags. The agent obeyed the sentence twice and was refused twice for usage. The last refusal told it ownership was not replaceable by a bind — although the session already holding the seat was its own — and advised resuming a session reference it had never been given. `mstar status validate` has no field that says who the caller is or whether it is bound, so a guessed jq path answered `null`. Eight calls, three acknowledgements in its own reasoning that it was burning the user's time, and no output told it to stop. The user's request had been a pull request and a changelog fragment.

The guards that exist did not catch it, because none of them checks the contract:

- `lint-refusal-quality` and `lint-help-reachability` require a recovery and require that the flags it names exist in help. Neither parses the command, so a value on a boolean flag passes.
- The unit test for that refusal asserts `toContain` on the misspelled sentence, so the defect is pinned as a contract.
- The discovery walkthrough (#324) proves that an agent can derive every input in at most three calls — along one happy path, with the correct spelling, never from the recovery text itself, never by repeating a write it already made.
- Each iteration adds a guarantee — identity, leaf seat, store epoch, recovery attestation — and none removes a flag. `--execution` marks the active route whose legacy file predecessor is gone; `--coordinator` marks the one seat left after the scoped-PM seat was removed. The arms were deleted; their flags stayed.
- One command's shape is spelled three ways across four skill files, so route selection already depends on which file the agent happened to load.

## Decision

Engine output is the agent's only navigation source. Four rules make that checkable:

1. **An already-reached coordinator bind is a success.** When the calling identity already holds the coordinator seat, rebinding returns the recorded receipt with `replayed: true`, whichever route reached that state first — host tool or CLI. Refusal is reserved for a state the call cannot reach: a foreign holder, a suspended row, a wrong token. This generalizes the operation-id replay `bindExecutionSession` already performs to holder identity. The rule makes no replay promise for unrelated writes.
2. **Every envelope names the next lawful step.** `ok` and `refused` carry top-level `next[]`: zero or more complete, copy-runnable commands in argv form, derived from the engine's state machine and the caller's resolved identity, never from the refuser's prose. Omission means no lawful argv step exists; an emitted array is non-empty. A refusal whose cause is "already held" names the continuation, not another bind. The fixed `plan.*` and `workflow.*` cohort carries executable navigation on both statuses.
3. **A recovery command is executable or the build fails.** Every `mstar …` command inside a `recovery` or `next[]` string is parsed against the CLI grammar `extractCliGrammar` derives. A flag the grammar does not define, a value on a boolean flag or a missing required argument fails `lint-refusal-quality`. Tests assert refusal shape and execute state-dependent recovery against fixture stores rather than pinning prose.
4. **One intent is one command.** A flag with a single legal value on the active route is not a flag. `mstar plan bind --workflow <id>` is the whole coordinator bind; the no-op acceptance period for `--execution` and `--coordinator` has ended and both flags are removed. Per-host route selection stays as it is — a managed host advertises one tool, a local operator uses the CLI — but the shape is stated once, in `mstar-use-cli`, and every other skill file points there.

This record does not decide how process weight scales with task risk at the PM entry, nor a friction budget in the skills layer. Both are skill-layer decisions tracked separately. The contract above is what makes a budget enforceable: a budget counts refusals, and the budget's exit is the `next[]` the engine already owes.

## Alternatives considered

- **Keep the engine state-correct and teach the agent through the skills.** More prose per refusal, one more "always do X first" per skill. It loses because an agent facing a refusal does not open a skill — it changes a guess. In the observed session the agent said three times that it should stop; no skill authorized it to. Navigation has to sit in the line it is already reading.
- **Make the host tool the only bind and refuse the CLI outright.** One route, nothing to choose. It loses because the local operator has no host tool, and because the CLI refusal's recovery would still send the agent back to the CLI. Deleting a route without fixing the recovery leaves the loop in place.
- **Keep the ceremony flags and document them better.** It loses because `--execution` and `--coordinator` each have one legal value: better documentation only explains a choice that does not exist. The walkthrough already proves an agent can derive them; the failure came after derivation, when no output answered "am I bound".
- **Emit `next` as prose only, no structured field.** Prose recovery exists and is what failed. It loses because prose cannot be checked mechanically — the misspelling passed two lints — whereas argv can be dry-run against the parser and the fixture store.
- **Fix the observed defects one by one and write no record.** Each is a few lines. It loses because they are five symptoms of one unstated contract. Without the record, the next guarantee-adding iteration produces the next batch, and the next test pins the next sentence.

## Consequences

- Holder rebind returns `status: ok` with `replayed: true` from both the host tool and CLI. The receipt proves current ownership, not that the repeated call acquired it.
- Recovery and navigation commands are checked against the CLI grammar, and the fixed `plan.*`/`workflow.*` navigation paths are executed against fixture stores. A grammar-valid command can still fail on state, so grammar checking remains a floor rather than a substitute for fixture execution.
- The single-command bind shape removes the two ceremony flags from schemas, help, adapters, skills, and tests. Scripts that still spell them refuse and must migrate.
- The four rules span engine, commands, CLI lint, skills, and tests. Their current behavior is specified together in [agent-navigation.md](../../../specs/architecture/agent-navigation.md), so future changes update one state contract rather than rediscovering the rules from separate plans.
- **A wrong `next` is worse than none.** Navigation remains derived from the state machine and checked through executable fixture coverage; prose is never the source of a command.
- **Replay can be overread.** It says the identity already holds the target state, not that this invocation acquired it; ownership and authorization checks still govern the operation.
- **Grammar checks do not prove lawful execution.** State-dependent recovery remains covered by the fixture-store walkthrough, and refusal tests assert observable shape and behavior rather than prose.
