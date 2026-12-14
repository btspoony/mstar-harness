# Direct codebase-audit scope

Scope, effort, coverage and report layout for the `/amazing-audit` and `/amazing-test-audit` direct packs. The session stays read-only: no source/test edits, issues, plan/workflow rows or commits.

## Categories and effort

Nine categories: correctness/bugs, security, performance, test coverage, tech debt and architecture, dependencies and migrations, DX and tooling, docs, direction.

| Level | Breadth | Fan-out | Categories | Findings |
|---|---|---|---|---|
| `quick` | Recon hotspots | 0-1 | correctness, security, tests | top ~6, HIGH confidence |
| `standard` (default) | Hotspot-weighted, key packages | up to 4 | all nine | full table |
| `deep` | Whole repo, every package | up to 8 | all nine | full table incl. LOW-confidence investigate items |

Record what was examined and what was not in Coverage, one row per material review question.

## Scope variants

- bare: full codebase audit at default standard effort; `quick` / `deep` change depth only.
- Category focus (`security`, `perf`, `tests`, ...): recon, then that category only. A security focus deepens exploitability and false-positive discipline; a tests focus can open the test-suite `method` when that pack declares it.
- `branch`: files changed since merge-base with the default branch plus direct importers; tag findings `introduced` or `pre-existing`.
- `next` / `roadmap`: direction only; 4-6 grounded suggestions with evidence and trade-offs.
- `simplify`: DEBT-focused deep pass over dead, duplicated, speculative, over-built and hand-rolled-where-a-dependency-exists surfaces; prove or reject each, state behavior-preservation gates, and put tiny real items in considered-and-rejected rather than inline TODOs.
- `prompt` / `harness`: agent-visible text or runtime structure for target-model fit; open `target-model` and keep the normal report with Assumptions, Coverage, Proposed change list and Verification handoff.

## Coverage contract

Each row is one material review question (surface x boundary/invariant x subsystem x category). Use exactly one status: `covered` (examined this run, cited `file:line`, observed result), `blocked` (attempted then stopped; name the missing access/fact), `deferred` (in scope, not examined; name the cause), `out_of_scope` (deliberately outside the declared scope; reason), `not_applicable` (surface does not exist; cite recon when available). Close with an uncounted gap summary naming every non-covered row and gap; a gap-free run says every material question is covered with no unresolved gaps. Never imply unlisted surfaces are clean.

## Prior-run and report rules

If a prior run directory exists, read its `README.md` before writing:

1. Prior `covered` evidence is priority input, never current `covered`.
2. Prior `deferred`, `blocked` and `out_of_scope` units become current work when now in scope.
3. A rejected claim suppresses only the exact unchanged claim; changed evidence reopens it.
4. Partial or missing prior coverage implies unknown, not a clean remainder.
5. Match finding fingerprints where present; never fabricate an identity.

## Report layout

Write `<YYYY-MM-DD>-codebase-<level>-<round>/README.md` under `{REVIEW_DIR}` with `mstar audit report <findings-file> [--level <quick|standard|deep>] [--round <n>] [--reviews-dir <dir>]`. The index carries a Findings table (`#`, `Finding`, `Category`, `Impact`, `Effort`, `Risk`, `Confidence`, `Evidence`, optional `Fingerprint` and severity columns), one Finding detail block per finding, separate Direction, Coverage, Needs verification, Hardening and checked notes, Findings considered and rejected, and Red-team dispositions. One causal claim is either a finding or a Needs-verification lead, never both. `mstar audit report` rebuilds the index and preserves only security-disposition sections, so retain Coverage (and prompt/harness Assumptions, Proposed change list and Verification handoff) before rebuilding and restore it after. Do not leave unverified runtime guesses as findings.
