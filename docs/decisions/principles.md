---
kind: "principles"
sync_commit: "465ec6904494bc2c9dc5ddc26bdf0bdbdd90be62"
covered_paths:
  - "CONCEPTS.md"
  - "DESIGN.md"
---

# Design Principles — Project Decision Rules

Apply these tie-breakers in priority order whenever two or more technically valid approaches compete. Each states its **scope**, **tradeoff order**, and a **counter-example**. For concrete boundary rulings and extracted counter-examples, also check `precedents/`.

## P1 — Fail-Closed Safety & Clear Authority Over Low Ceremony
- **Scope**: State boundaries, permissions, merge/publish gates, and integrity enforcement.
- **Tradeoff order**: Explicit authority boundary > fail-closed invariant > convenience or cosmetic clarity. Do not weaken an existing guard, audit trail, or owner-gated check simply to simplify naming or skip prompts.
- **Counter-example**: Do not insert new interactive approvals or runtime checks where no operational risk or runtime gate depends on them.

## P2 — Clean Cut for Live Contracts; Lossless History for Stored Records
- **Scope**: Retired paths, flags, APIs, config sets, and data shapes.
- **Tradeoff order**: One live contract (migrate callers and remove obsolete code in the same change) > versioned/additive preservation of already-persisted records > dual live write paths or permanent shims.
- **Counter-example**: Never delete or break already-persisted historical evidence, published external payloads, or requirements explicitly pinned by an active consumer; keep them readable as history/optional fields without turning them into a second live contract.

## P3 — Single Authoritative Home Over Synchronized Copies
- **Scope**: Rules, tokens, schemas, documentation, and shared runtime behavior.
- **Tradeoff order**: One authoritative owner > explicit pointer/reference > duplicated copies > diverging local forks.
- **Counter-example**: Document a cross-package boundary clearly and verify it where real consumers run rather than introducing speculative synchronization machinery when runtime sharing is impossible.

## P4 — Programmatic Verification Over Unchecked Prose
- **Scope**: Agent instructions, CLI contracts, lint rules, and workflow policies.
- **Tradeoff order**: Deterministic executable check > validated canonical reference > concise judgment prose > wishful wording or unchecked claims.
- **Counter-example**: Avoid brittle automated matchers for rules that genuinely require reading judgment; keep those in review guidance.

## P5 — Observable Outcomes Over Proxies & Static Counts
- **Scope**: Tests, metrics, evaluations, and review claims.
- **Tradeoff order**: End-to-end consumer behavior / observed runtime evidence > explicit unknown/unavailable status > static surface counts (lines, bytes, lint passes). Never derive or fake missing telemetry, and never optimize gamed proxies over real outcomes.
- **Counter-example**: Missing runtime or model telemetry limits claims about runtime efficacy; it does not block independently verified correctness fixes.

## P6 — Recoverability & Agent Self-Navigation
- **Scope**: User- and agent-facing interfaces, refusals, and error paths.
- **Tradeoff order**: Idempotent/discoverable state output > actionable recovery via supported commands > documentation asking callers to memorize edge cases.
- **Counter-example**: Do not retain dead options or duplicate entry paths once a single clear operation expresses the intent.

## P7 — Minimal Complete Scope Inside Explicit Choices
- **Scope**: Implementation planning, refactors, and governance additions.
- **Tradeoff order**: Smallest complete change solving the demonstrated problem > speculative abstraction or extra machinery. Keep recommendation distinct from decision authority when genuine tradeoffs exist.
- **Counter-example**: When a concrete failure recurs across multiple contexts with a shared invariant, address the structural cause rather than leaving repeated prose workarounds.
