# ADR: Engine output is the agent's only navigation source

Status: proposed — the four rules below are not implemented; each lands as its own plan and this record is promoted when all four hold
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

## Proposal

Engine output is the agent's only navigation source. Four rules make that checkable:

1. **An already-reached end state is a success.** A write whose target state already holds for the calling identity returns the recorded receipt with `replayed: true`, whichever route reached that state first — host tool or CLI. Refusal is reserved for a state the call cannot reach: a foreign holder, a suspended row, a wrong token. This generalizes the operation-id replay `bindExecutionSession` already performs to the identity itself.
2. **Every envelope names the next lawful step.** `ok` and `refused` carry `next[]`: zero or more complete, copy-runnable commands in argv form, derived from the engine's state machine and the caller's resolved identity, never from the refuser's prose. A refusal whose cause is "already held" names the continuation, not another bind.
3. **A recovery command is executable or the build fails.** Every `mstar …` command inside a `recovery` or `next[]` string is parsed against the CLI grammar `extractCliGrammar` already derives. A flag the grammar does not define, a value on a boolean flag or a missing required argument fails `lint-refusal-quality`. A unit test asserts a refusal's shape — code, cause, `next` — and never its prose.
4. **One intent is one command.** A flag with a single legal value on the active route is not a flag. `mstar plan bind --workflow <id>` is the whole coordinator bind; `--execution` and `--coordinator` are accepted as no-ops for one minor release and then removed. Per-host route selection stays as it is — a managed host advertises one tool, a local operator uses the CLI — but the shape is stated once, in `mstar-use-cli`, and every other skill file points there.

This record does not decide how process weight scales with task risk at the PM entry, nor a friction budget in the skills layer. Both are skill-layer decisions tracked separately. The contract above is what makes a budget enforceable: a budget counts refusals, and the budget's exit is the `next[]` the engine already owes.

## Alternatives considered

- **Keep the engine state-correct and teach the agent through the skills.** More prose per refusal, one more "always do X first" per skill. It loses because an agent facing a refusal does not open a skill — it changes a guess. In the observed session the agent said three times that it should stop; no skill authorized it to. Navigation has to sit in the line it is already reading.
- **Make the host tool the only bind and refuse the CLI outright.** One route, nothing to choose. It loses because the local operator has no host tool, and because the CLI refusal's recovery would still send the agent back to the CLI. Deleting a route without fixing the recovery leaves the loop in place.
- **Keep the ceremony flags and document them better.** It loses because `--execution` and `--coordinator` each have one legal value: better documentation only explains a choice that does not exist. The walkthrough already proves an agent can derive them; the failure came after derivation, when no output answered "am I bound".
- **Emit `next` as prose only, no structured field.** Prose recovery exists and is what failed. It loses because prose cannot be checked mechanically — the misspelling passed two lints — whereas argv can be dry-run against the parser and the fixture store.
- **Fix the observed defects one by one and write no record.** Each is a few lines. It loses because they are five symptoms of one unstated contract. Without the record, the next guarantee-adding iteration produces the next batch, and the next test pins the next sentence.

## Acceptance criteria

- Repeating `plan bind` as the session that already holds the seat returns `status: ok` with `replayed: true`, from the host tool and from the CLI.
- No `recovery` or `next` string under `packages/` names a flag the CLI grammar does not define or a value on a boolean flag; `lint-refusal-quality` fails on a synthetic violation.
- Every `plan.*` and `workflow.*` envelope, `ok` and `refused`, carries `next[]`; a refusal whose cause is an already-held state names the continuation command.
- `mstar plan bind --workflow <id>` binds on the active route without `--execution` or `--coordinator`.
- The discovery walkthrough gains two cases — a repeated bind by the holder, and executing each recovery text verbatim — and both reach `ok` without a usage refusal.
- The skill files that state the bind shape carry one spelling.

## Risks

- **A wrong `next` is worse than none**, because the agent will run it. Mitigation: derive from the state machine, never from prose; the walkthrough executes every emitted `next` in CI.
- **Removing the ceremony flags breaks every script and skill that spells them.** Mitigation: no-op acceptance for one minor release; `lint-refusal-quality` and `validation:drift` locate every spelling.
- **An idempotent bind widens what a replayed receipt proves.** A replay says "this identity holds the seat", not "this call acquired it". Mitigation: the receipt already carries `replayed` for operation-id replay, and the host extension that notices a fresh bind reads it.
- **The grammar lint passes commands that fail at runtime.** It checks shape, not state. Mitigation: it is a floor; state-dependent recovery stays covered by the walkthrough's fixture store.
- **Four rules touch engine, commands, CLI lint, skills and tests.** Mitigation: each rule lands as its own plan under this record's pointer; promotion waits for all four.
