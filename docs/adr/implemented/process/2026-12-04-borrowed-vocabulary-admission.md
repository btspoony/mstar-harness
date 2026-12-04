# ADR: Borrowed vocabulary enters only with a settling test

Status: implemented — borrowed terms must name a contested judgment and ship with a settling test.
Date: 2026-12-04
Scope: agent-visible text — skills, commands, agents, hooks, rules, and other model-visible guidance.

## Problem

Borrowed vocabulary is proposed for the prompt corpus on the claim that precise names expand what an operator can ask for. Without an admission rule, each proposal is re-argued from taste: import the term and the corpus gains a synonym for a rule it already owns, or reject it and the next contributor reopens the same question. The corpus already contains one working counterexample — a small fixed vocabulary with tests — but no rule says when that shape is required.

## Decision

A term borrowed from another field enters model-visible text only when both hold:

1. It names a judgment two seats currently resolve by taste — not a rule already written under another name, and not general knowledge the model already applies.
2. It ships with a test answerable from the diff, one read or one grep — never from taste, and never by running tests or builds.

A term without a test stays a label in a report; it never becomes a normative sentence. An imported term displaces or compresses existing text. If a line-budget increase remains necessary, the same change follows migrate → compress → raise and records the reason.

`skills/mstar-roles/references/qc-specialist/deep-module-vocabulary.md` is the working instance: seven fixed terms, forbidden substitutes, four tests that settle a dispute from the diff, and a non-blocking tier for the speculative case.

## Alternatives considered

- **Import every borrowed term as prompt guidance.** Rejected: the model already knows the terms, so the sentences are a no-op under `mstar-skill-authoring` Principle 5 and § No-op and negation; the corpus pays load for no behavior change, and every restated rule risks a Guard 10 duplicate.
- **Add a shared glossary holding all borrowed terms.** Rejected: a second registry to maintain, and a glossary without tests cannot settle a dispute.
- **Record the proposal as rejected and add no rule.** Rejected: it closes one episode and leaves the question open, which is the state that produced it.
- **Reject borrowed vocabulary entirely.** Rejected: it discards the one shape that works — a small fixed vocabulary that carries its own tests.

## Consequences

- A vocabulary proposal is answered once, by the rule, and a rejection carries its reason instead of being re-litigated.
- No new mechanical gate is added. Guard 9 enforces per-file line ceilings, and Guard 10 rejects unallowlisted cross-file duplication of HARD rules; the admission rule explains why budget pressure and single ownership are correct rather than incidental.
- A writer must state a test before proposing a term. A genuinely new but untestable term waits until a scenario exists — that is the intended cost.
- Nothing enforces this mechanically. Like the rules no tree walk can check, it is a review duty.
