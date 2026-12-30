---
name: design-principles
description: "Durable engineering tie-breakers distilled from AGENTS.md, CONCEPTS.md, and DESIGN.md. Read when weighing competing architecture, process, testing, or governance designs."
sync_commit: "0ea6eaaf2133ec5fe57d4e64721562fff1e100b1"
kind: "design-principles"
covered_paths:
  - "CONCEPTS.md"
  - "DESIGN.md"
---

# Design Principles — Morning Star Harness

Apply these tie-breakers in priority order whenever two or more technically valid approaches compete. Each states its **scope**, **tradeoff order**, and a **counter-example**.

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
- **Counter-example**: A single historical incident is not a recurring failure class; for a trivial boundary that cannot be unified at runtime, wait for a second occurrence (`>= 2`) or an unattended upgrade path before adding permanent CI script or codegen machinery. Document the boundary clearly and verify it where real consumers run.

## P4 — Programmatic Verification Over Unchecked Prose
- **Scope**: Agent instructions, CLI contracts, lint rules, and workflow policies.
- **Tradeoff order**: Deterministic executable check > validated canonical reference > concise judgment prose > wishful wording or unchecked claims.
- **Counter-example**: Avoid brittle automated matchers for rules that genuinely require reading judgment; keep those in review guidance. For hybrid visual or runtime gates, hard-fail unambiguous structural invariants while keeping font- or render-jitter-prone secondary deltas advisory.

## P5 — Observable Outcomes Over Proxies & Static Counts
- **Scope**: Tests, metrics, evaluations, and review claims.
- **Tradeoff order**: End-to-end consumer behavior / observed runtime evidence > explicit unknown/unavailable status > static surface counts (lines, bytes, lint passes). Never derive or fake missing telemetry, and never optimize gamed proxies over real outcomes.
- **Counter-example**: Missing runtime or model telemetry limits claims about runtime efficacy; it does not block independently verified correctness fixes.

## P6 — Recoverability & Agent Self-Navigation
- **Scope**: User- and agent-facing interfaces, refusals, and error paths.
- **Tradeoff order**: Idempotent/discoverable state output > actionable recovery via supported commands > documentation asking callers to memorize edge cases.
- **Counter-example**: Do not retain dead options or duplicate entry paths once a single clear operation expresses the intent. Conversely, `@container` and media queries own viewport layout responsiveness, not host trust boundaries (such as `frame-ancestors` CSP) or distinct embedded chrome contracts — prefer an explicit mode flag when host identity changes security headers or chrome semantics.

## P7 — Minimal Complete Scope Inside Explicit Choices
- **Scope**: Implementation planning, refactors, and governance additions.
- **Tradeoff order**: Smallest complete change solving the demonstrated problem > speculative abstraction or extra machinery. Keep recommendation distinct from decision authority when genuine tradeoffs exist.
- **Counter-example**: When a concrete failure recurs across multiple contexts with a shared invariant, address the structural cause rather than leaving repeated prose workarounds.

## Autonomy Tiers & Revocation (L0 / L1)
- **L0 — Mandatory stop (ask Owner first)**: security/auth/secrets/billing, merge/publish/GA authorization, irreversible API/schema/data contracts, unresolved `P#` vs `P#` conflicts, guardrail breaches, and uncalibrated domains (no close-call eval or `< 85%` agreement).
- **L1 — Opt-in reversible autonomy**: active only when the Owner explicitly delegates that decision class (never silent); requires reversible scope, unambiguous `P#` tie-breaker coverage, a clean live read-only probe, and an async Decision Log citing `P#`, probe pointer, rollback command, and calibration source.
- **Single-override revocation**: any single Owner override (`Revise` or overriding a recommendation) in an `L1` class immediately demotes it back to `L0` ask-first until a counter-example is added above and recalibrated.
