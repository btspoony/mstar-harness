---
name: mstar-coding-behavior
description: "Use for implementing features, fixing bugs, debugging, refactoring or reviewing code changes: requirement-first Occam/YAGNI minimalism without scope bloat, root-cause diagnosis, black-box contract tests and evidence keep/delete rules. Not workflow or role selection."
---

# Coding Behavior

Start from the user's original outcome, not from the machinery already built.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand as an implementer or judging-seat method; read `mstar-harness-core` only for a lifecycle/authorization conflict.

## Workflow

1. **Plan from the need.** Identify requested outcome, acceptance criteria, non-goals, and constraints. Separate what must be true from inherited choices. State material assumptions; resolve questions from evidence before asking.
2. **Read the affected flow.** Check `{SPECS_DIR}` current state, `{ADR_DIR}` rationale and `{DECISIONS_DIR}` tie-breakers (`project-decision`), then `{KNOWLEDGE_DIR}`/pitfalls (`corpus-discovery`), code, contracts, tests and project guidance. Map callers, tests, fixtures, config, exports, data risks and consumers before editing. Verify API signatures; existing artifacts are evidence, not requirements.
3. **Do the smallest complete change.** Pick the first fully working option in the reuse ladder below (inside a chosen scope; not a reason to limit open scope options). Fix the root cause at the narrowest responsible point; update affected consumers, tests, fixtures, config, exports and docs, deleting obsolete internal paths. Preserve unrelated work; avoid opportunistic cleanup.
4. **Check the outcome.** Exercise affected consumer behavior and meaningful boundaries within authorized scope. For bugs, reproduce minimally and change one causal factor at a time. Reuse unaffected evidence.
5. **Act on evidence.** Check acceptance criteria, diagnose failures, apply justified review fixes. Stop when evidenced; for reusable pitfalls/conventions, capture per `mstar-knowledge` (schema + overlap check), defer via `mstar planboard add "capture knowledge: <topic>"`, or note `skipped` with reason.

## Decision Rules

- Security surfaces (auth/authz, secrets/crypto, SQL/shell/HTML/file/LLM sinks, rate-limiting/anti-replay, security fixes): load `references/security-engineering.md`.

### Requirement-first simplicity

- **Occam's razor / YAGNI:** prefer fewer concepts, moving parts and assumptions meeting current requirements. Small ≠ incomplete, symptom-only or cleverly compressed; prefer boundary correctness when equally simple.
- Don't grow a design from existing layers just because they exist. Keep useful patterns; replace bad abstractions when required, never preserve solely for consistency.
- **No redundant abstraction / single call site:** don't add a new wrapper module, single-option wrapper bag, extension framework, config knob, compatibility wrapper, speculative error handling or test-only production toggle/override for a single call site. Each addition must answer a current requirement or demonstrated risk. Keep values in existing form unless conversion is required.
- **Clean Cut vs persisted user data:** apply Clean Cut (delete in the same change, no shims/aliases) to internal or unreleased code paths, shims, and retired CLI/engine contracts. For already-persisted user data and historical session logs, **preserve backward read compatibility by default** unless the user requirement explicitly retires reading them.
- Don't add validation, confirmation or preflight gates for unsupported hypothetical conditions. Retain trust-boundary validation, authorization, security, data-loss prevention, accessibility, hardware calibration and requested behavior. Moving/merging code preserves validation and error handling.
- **UI edits:** read `DESIGN.md` tokens (`mstar-design-md`) and derived fixtures (`mstar-design-system`) first; never hand-edit generated fixtures or diverge from the confirmed prototype.
- Take the **first option that fully works**, not the shortest incomplete diff:
  1. Reuse a valid project helper, component, service or pattern (house component over native).
  2. Use a standard-library or platform feature.
  3. Use an installed dependency after checking its docs and types.
  4. Otherwise write the minimum readable direct solution. Add an external library only if it reduces complexity or boosts reliability; check maintenance/size and state the need in one sentence.
- Centralize sources of truth for prompts, contracts and data instead of copying them; don't invent abstraction frameworks.
- Label deliberate bounded shortcuts `simplify:` with ceiling/bound; unavoidable workarounds `simplify:` or `temporary:` with bound recorded in the plan/status artifact before claiming completion (`temporary` must cite it).

### Architecture governance rounds

Rounds targeting codebase **shape** (parallel semantics, scattered concepts, forwarding layers, prose-only rules) follow `references/architecture-governance.md`.

### Agent-facing products

Treat ordinary agent mistakes as expected usage. Prioritize **discoverability, fault tolerance, and information fidelity**:

- Make commands, parameters, payload shapes and recovery paths discoverable from help and errors (concrete invocations/fields, not internal types). Undocumented capability = unusable interface. Don't invent unsupported input modes.
- Require only genuinely necessary input; derive available facts and use safe defaults. Ask for target/authority when unsafe to infer.
- Keep agent-authored content/mutations revisable via supported public operations. Avoid one-way restrictions or hidden manual repair; protect truly irreversible actions without locking routine edits.
- Refusals name actual cause and exact supported recovery, never generic blocks or undocumented escapes. State missing authority/prerequisites honestly.
- Preserve real errors, distinctions and partial outcomes. Never swallow failures, fabricate success or substitute meaning-changing fallbacks.
- When a correction returns, move it up the ladder: remove choice → deterministic check → runtime verification → prose (`references/constraint-ladder.md`); comments state only what code cannot show, with bounds (`references/comments.md`).

### Surgical diagnosis and review

- Trace each changed region to the request, acceptance criteria or necessary integration fix. Follow callers only as far as affected behavior; don't restart repo-wide investigation.
- Read full errors and traces. Form a falsifiable cause, not a guessed patch. If reproduction is unavailable, disclose the limit and seek the smallest missing evidence.
- Don't suppress exceptions or special-case failing inputs. Fix the responsible invariant/flow and cover the demonstrated regression.
- Review suggestions are technical input, not authorization. Prioritize correctness, security and data loss; reject unrelated feature requests and ungrounded style changes.

## Evidence

Completion means requested behavior meets acceptance criteria, backed by checks actually performed:

- For executable changes, prefer pre-written tamper-locked black-box `contract-integration` or local `hermetic-e2e` tests and static checks over white-box unit mirrors; zero-mock pure-core `invariant-unit` is the explicit exception. For bugs, demonstrate the regression and its correction when available evidence and authorized checks permit.
- **Real state → output black-box contract:** follow `references/evidence-selection.md` for features bridging host/state mutations to visible UI/CLI/transcript output (actual entry wiring + real store/state flow → observable output across multi-event, negative no-op, and persistence/restore controls).
- Test observable contract behavior, not source shape, prompt wording, mock-only mirrors, forwarding echoes or duplicated producer checks. Do not manufacture tests to satisfy a template.
- **Keep/delete rule:** keep product-behaviour assertions and fails-first regression defences; delete incidental/source-shape/wiring/environment-constant assertions — deleted, never renamed or re-pinned (report the class before replacing). Counter-examples: manifest parity guard, platform build-byte pins, raw-SQLite fixture, test-only header regression; judge against production-owner contract.
- **Single-owner & anti-accretion:** keep each test in its owning layer (`engine`, `commands`, `cli`, `hosts` — `references/direct/test-rebalance.md`), avoiding duplicate cross-layer copies, twin files (`*-family.test.*`), and `>1500`-line pileups.
- For non-executable policy changes, use scoped static or before/after evidence; static lint ≠ model compliance or runtime behavior.
- Report changed outcome and actual check commands/results concisely, including failures; never imply unrun checks passed. Close with 1–2 lines on skipped work, material unverified behavior and user-facing risk. Separate observation from inference.

## References

- `references/evidence-selection.md` — load when choosing checks or judging done-ness.
- `references/engineering-disciplines.md` — load when diagnosing repeated gate failures, idempotent/concurrent/typed boundaries, or multi-unit migrations.
- `mstar-perf` / `mstar-blast-radius` — load when vetting performance claims or non-grep blast radius.
- `references/test-reliability.md` — load when a test owns port, process, clock, temp root, global state or async teardown.
- `references/constraint-ladder.md` — load when a correction recurs, to pick the strongest constraint.
- `references/security-engineering.md` — load when security-sensitive changes or reviews are in scope.
- `references/architecture-governance.md` — load when targeting codebase shape (seven properties and owners).
- `references/comments.md` + `references/comment-cleanup.md` — load when judging comment shapes or triaging comments.
- When running `codebase-comment-cleanup`, `codebase-arch-governance` or `codebase-test-rebalance`, open `references/command-entries/codebase-comment-cleanup.md`, `references/command-entries/codebase-arch-governance.md` or `references/command-entries/codebase-test-rebalance.md`.
- Under Morning Star lifecycle/assignments: `mstar-harness-core`, `mstar-roles`, `mstar-branch-worktree`, `mstar-dispatch-gates`.

Standalone use needs no other skill: implementers load it for implementation, debugging and refactoring; judging seats load decision rules, § Evidence keep/delete rule, and triggered references. Stage 1 collect seats return leads without findings. No dispatch or Done authority.
