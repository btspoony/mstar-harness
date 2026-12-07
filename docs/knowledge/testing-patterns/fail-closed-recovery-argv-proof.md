---
module: command-navigation
date: 2026-12-06
problem_type: testing_pattern
category: testing-patterns
severity: high
tags:
  - recovery
  - static-analysis
  - fail-closed
  - lint
applies_when:
  - A static lint proves recovery argv from JavaScript expressions.
  - A mapper, spread or helper return can change emitted command tokens.
  - A reviewer asks the prover to cover another local JavaScript shape.
---

# Prove emitted recovery argv or fail closed

## Context

A refusal linter that validates the receiver of `map`/`flatMap` does not prove the command the caller will execute. Local bindings can be reassigned or mutated, imports can be shadowed, conditional arms can mix opaque and local values, and helper returns can add unsupported flags. Each shortcut creates a false-positive proof while the emitted recovery remains invalid.

Arbitrary JavaScript output is not statically provable. The safe default is to reject unprovable local shapes, not to grow a partial evaluator until it appears to cover the latest counterexample.

## Guidance

1. Validate the emitted argv's tokens and shape. Validate a receiver only for the cardinality that decides whether entries exist — never as a `next[]` whose items the proof establishes.
2. Accept a token only where the token proof establishes it: a direct literal token, an arm of a conditional/`??`/`||` whose every arm the proof establishes, or a proven operand placeholder in a value slot. Apply the same test to every mapper element. Reject spread elements and elements rooted in the callback's own parameters.
3. Treat imported-builder opacity as a narrow boundary: the callee must be a direct, unshadowed import and every return arm must be such a call. Do not dereference local tables, identifiers or property accesses to establish opacity.
4. Fail closed on unprovable spreads, locally bound elements, mutable/written callback bindings, bare or fallthrough returns, mixed opaque/local arms and unknown receiver cardinality. Mapper-element spreads always fail closed. A spread directly inside a `next[]` argv whose operand tokens the proof establishes is expanded, and every token is validated.
5. Keep production recovery construction explicit. If a lawful local helper cannot be proven, rewrite the recovery as literal argv or a recognized imported builder rather than teaching the linter another special case.
6. Check proof-expansion budgets before materializing Cartesian products.

A finding for an unprovable shape must name the expression and the supported recovery: make the argv literal or use the recognized builder, then rerun the lint.

## Why This Matters

A false proof is worse than an honest refusal. It ships a recovery command that can reject its own options, target the wrong state or omit required context. Fail-closed analysis keeps the lint's guarantee narrow and true.

## When to Apply

- Extending `lint-refusal-quality` or any static recovery-command checker.
- Reviewing a mapper, spread, callback or helper that constructs `next[]`.
- Debugging why an invalid emitted flag passes the lint.

Do not use this pattern to justify a blanket exemption. A production shape that matters should be made explicit and covered by a behavioral regression.

## Examples

### Rejected: mutated local array behind a mapper

```ts
const argv = ["mstar", "status", "validate"];
const build = () => [...argv];
argv.push("--bogus");
const next = [["mstar", "status", "validate"]].map(build);
```

The mapper output is not a direct literal, so neither the emitted argv nor its
cardinality is proven; mutability is incidental to that rejection, not its reason.
The lint must fail closed.

### Rejected: property-mediated mixed arms

```ts
const table = { value: condition ? scopedArgv(argv) : argv };
const build = () => table.value;
```

A local property value is not an imported-builder call. The lint must not resolve the table initializer and inherit opacity from one arm.

### Accepted: direct literal output

```ts
const next = [["mstar", "status", "validate"]].map(() => [
  "mstar",
  "status",
  "validate",
]);
```

The emitted argv is a direct literal on every path, so the linter can validate its tokens and grammar.
