---
name: mstar-coding-behavior
description: "Use for implementing features, fixing bugs, debugging, refactoring or reviewing code changes: requirement-first Occam/YAGNI minimalism without scope bloat, root-cause diagnosis, black-box contract tests and evidence keep/delete rules. Not workflow or role selection."
---

# Coding Behavior

Start from the user's original outcome, not from the machinery already built.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand as an implementer or judging-seat method; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict.

## Workflow

1. **Plan from the need.** Identify the requested outcome, current acceptance criteria, non-goals, and actual constraints. Use first principles to separate what must be true from inherited implementation choices. State material assumptions; resolve questions from available evidence before asking for missing decisions.
2. **Read the affected flow.** Inspect the changed code, direct contracts, nearby behavior tests, and relevant project guidance. Before editing, map affected callers, tests, fixtures, configuration, and exports; identify data that could be destroyed or exposed and consumers that could break. Check API signatures against source or documentation. Existing artifacts are evidence, not additional requirements.
3. **Do the smallest complete change.** Choose the first fully working option in the reuse ladder below. This rule governs work inside a scope that is already selected; while scopes are still open to the person choosing, it is not a reason to offer only the smallest one. Fix the root cause at the narrowest responsible point; finish affected consumers, tests, fixtures, configuration, exports, and documentation, removing paths made obsolete by the change. Preserve unrelated work and avoid opportunistic cleanup.
4. **Check the outcome.** Within the authorized verification scope, exercise the affected consumer behavior and meaningful boundaries. For a bug, use the reported failure or a minimal reproduction to guide diagnosis; change one causal factor at a time. Reuse unaffected evidence rather than rerunning unrelated checks.
5. **Act on evidence.** Compare results with acceptance criteria, diagnose any remaining failure, and refine only what is necessary. Assess review feedback against actual contracts and behavior; apply justified fixes or explain disagreement with evidence. Stop when the requested outcome is evidenced.

## Decision Rules

- Security surfaces (auth/authz, secrets/crypto, SQL/shell/HTML/file/LLM sinks, rate-limiting/anti-replay, or proposed security fixes): load `references/security-engineering.md`.

### Requirement-first simplicity

- Apply **Occam's razor and YAGNI**: prefer fewer concepts, moving parts and assumptions that satisfy current requirements. Small does not mean incomplete, temporary, symptom-only or cleverly compressed; a one-liner needing decoding is not simpler. Between equally simple options, choose the one correct at affected boundaries.
- Do not grow a design from existing layers just because they exist. Keep useful patterns; replace a bad abstraction when the outcome requires it, never preserve it solely for consistency.
- Never add imagined future features, extension frameworks, configuration knobs, compatibility wrappers or speculative error handling. Each addition must answer a current requirement or demonstrated risk. Keep values in their existing form unless the contract requires conversion; do not add layers or wrappers merely to reshape them.
- Do not add validation, confirmation or preflight gates for unsupported or hypothetical conditions. Retain trust-boundary validation, required authorization, security, data-loss prevention, accessibility, hardware calibration and requested behavior. Moving or merging code preserves its validation and error handling.
- **UI edits:** read `DESIGN.md` tokens (`mstar-design-md`) and derived fixtures (`mstar-design-system`) first; never hand-edit generated fixtures or diverge from the confirmed prototype.
- Take the **first option that fully works**, not the shortest incomplete diff:
  1. Reuse a valid project helper, component, service, or pattern as surrounding code does; a suitable house component takes precedence over a native replacement.
  2. Use a standard-library or platform feature when no suitable house solution exists.
  3. Use an installed dependency; check its documentation and types before assuming it lacks the capability.
  4. Otherwise write the minimum readable direct solution. Add an established, maintained library only when it reduces complexity or improves reliability; check maintenance and size, and state the need in one sentence.
- Centralize and reuse sources of truth for prompts, contracts and data instead of copying them; do not invent an abstraction framework.
- Mark a deliberate bounded shortcut with `simplify:` and its ceiling/bound. For an unavoidable workaround, label it `simplify:` or `temporary:` and record its bound in the existing plan/status artifact before claiming completion; `temporary` must cite that artifact.

### Architecture governance rounds

A round whose target is the codebase's **shape** — parallel implementations of one semantic, one concept scattered across callers, layers that forward instead of hiding, a settled rule held only by prose — is judged by `references/architecture-governance.md`, not by how many files it can touch.

### Agent-facing products

Treat ordinary agent mistakes as expected usage. Prioritize **discoverability, fault tolerance, and information fidelity**:

- Make commands, parameters, payload shapes, and recovery paths discoverable from help and errors. Verify what callers actually see: concrete invocations, parameters, and payload fields, not internal type names or generic capability claims. An undocumented capability is not a usable interface. Do not invent input modes unsupported by current requirements.
- Require only genuinely necessary input. Derive available facts and use safe defaults; ask for explicit target or authority when it cannot safely be inferred.
- Keep agent-authored content and mutations revisable through supported public operations. Avoid one-way restrictions or hidden manual repair; protect truly irreversible actions without making routine edits irreversible.
- Refusals must name the actual cause and exact supported recovery, not a generic block or an undocumented escape. When authority or an external prerequisite is missing, identify it honestly rather than inventing a bypass.
- Preserve real errors, distinctions, and partial outcomes. Never swallow or normalize away failures, fabricate success, or silently substitute a fallback that changes the meaning of the result.
- When a correction returns, move it up the ladder instead of restating it: remove the choice → deterministic check → runtime verification → prose (`references/constraint-ladder.md`); a comment states only what code cannot show, carrying its own bounds (`references/comments.md`).

### Surgical diagnosis and review

- Trace each changed region to the request, acceptance criteria, or a necessary integration fix. Follow callers only far enough to resolve the concrete affected behavior; do not restart repository-wide investigation.
- Read complete errors and relevant traces. Use observations to form a falsifiable cause, not a guessed patch. If reproduction is unavailable, disclose that limit and obtain the smallest missing evidence.
- Do not suppress an exception or special-case the failing input to hide symptoms. Correct the responsible invariant or flow and cover the demonstrated regression.
- Review suggestions are technical input, not authorization. Prioritize correctness, security and data loss; reject unrelated feature requests and ungrounded style changes rather than expanding scope.

## Evidence

Completion means the requested behavior meets its acceptance criteria, supported by the checks actually performed:

- For executable changes, prefer pre-written, tamper-locked black-box `contract-integration` or local `hermetic-e2e` tests and static constraints over white-box unit mirrors; zero-mock pure-core `invariant-unit` tests are the explicit exception. For bugs, demonstrate the regression and its correction when the available evidence and authorized checks permit.
- Test observable contract behavior, not source shape, prompt wording, mock-only mirrors, forwarding echoes, or duplicated producer checks. Do not manufacture tests to satisfy a template.
- **Keep/delete rule:** keep product-behaviour assertions and fails-first regression defences; delete incidental / source-shape / wiring / environment-constant assertions — deleted, never renamed or re-pinned, and report the class before replacing one. Calibrate against the recorded counter-examples: manifest parity guard, platform build-byte pins, raw-SQLite fixture, test-only header regression; judge the assertion against its production-owner contract, not its name.
- **Single-owner & anti-accretion:** keep each behavior test in its single owning layer (`engine`, `commands`, `cli`, `hosts` — see `references/direct/test-rebalance.md`), avoiding duplicate cross-layer copies, same-package twin files (`*-family.test.*`), and append-only pileups onto `>1500`-line test files without consolidating.
- For non-executable policy changes, use scoped static or before/after evidence with observable criteria. Static lint does not establish model compliance or runtime behavior.
- Report the changed outcome and actual check commands/results concisely, including failures; never imply an unrun check passed. In the required report, use one or two closing lines for intentionally skipped work, material unverified behavior, and its user-facing risk. Separate observation from inference; a missing prerequisite is not a successful result.

## References

- `references/evidence-selection.md` — load when choosing which checks evidence a change, or judging whether a result is enough to claim done.
- `references/engineering-disciplines.md` — load when diagnosing repeated gate failures, designing idempotent/concurrent/typed boundaries, or running multi-unit migrations.
- `mstar-perf` / `mstar-blast-radius` — load when vetting performance numbers/profiles or proving non-grep change blast radius.
- `references/test-reliability.md` — load when the change adds, reviews or diagnoses a test that owns a port, process, clock, temporary root, global state or async teardown.
- `references/constraint-ladder.md` — load when a correction recurs, to pick the strongest constraint that survives it.
- `references/security-engineering.md` — load when security-sensitive implementation or review is in scope.
- `references/architecture-governance.md` — load when a change's target is the codebase's shape rather than one feature: the seven properties and their owners, batch selection by total complexity, closed-batch conditions, rejected moves, stop conditions.
- `references/comments.md` + `references/comment-cleanup.md` — load the first when judging whether a comment should exist or which shape it needs; the second when triaging an existing comment corpus.
- When running `codebase-comment-cleanup`, `codebase-arch-governance`, or `codebase-test-rebalance`, open `references/command-entries/codebase-comment-cleanup.md`, `references/command-entries/codebase-arch-governance.md`, or `references/command-entries/codebase-test-rebalance.md` for arguments, AC and close-out.
- Only when working under Morning Star lifecycle or assignments, follow the existing authorities: `mstar-harness-core` (lifecycle, safeguards, gates, and Done ownership), `mstar-roles` (identity and Assignment skill-preset selection), and `mstar-branch-worktree` / `mstar-dispatch-gates` (assigned checkout and delegation authority when applicable).

Standalone use needs no other skill: implementers (fullstack-dev, frontend-dev, ops-engineer) load it for implementation, debugging and refactoring; judging seats (`code-reviewer` and permitted unified PR review seats) load the decision rules, § Evidence keep/delete rule, and the evidence, comment, test, and security references for the triggers above. Stage 1 collect seats return leads without findings. No dispatch or Done authority.
