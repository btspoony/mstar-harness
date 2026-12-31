# ADR: Decisions corpus and fixed router skill

Status: implemented — one tracked decisions corpus plus a fixed static router separates mutable project rules from the retrieval entry, replacing the inline principles and goals skills.
Date: 2026-12-30
Scope: `.mstarc`, `docs/decisions/**`, `.agents/skills/**`, `skills/**`, `docs/specs/architecture/document-corpus.md`, `docs/runtime-reference.md`, `AGENTS.md`.

## Problem

Two repo-local skills (`design-principles` and `project-goals`) embedded mutable project rules directly in `.agents/skills/*/SKILL.md` under a one-page cap. That mixed a retrieval protocol with data that grows — counter-examples, subsystem goals, autonomy overrides and boundary rulings — forced editing a skill file whenever a rule changed, and gave boundary rulings no mechanical home. `mstar skill-draft promote` kept adding arbitrary new skills under `.agents/skills/`, and the three tracked document corpora (knowledge, specs, ADRs) had no layer for normative future tie-breakers, so rules about how to weigh future options landed in prose or one-off ADRs.

## Decision

- **A fourth tracked corpus, `{DECISIONS_DIR}`.** It resolves from `.mstarc` `decisions_dir` (authoritative) → `<repo-root>/.agents/decisions/` → `<repo-root>/docs/decisions/`, falling back to `.agents/decisions/`. Core files are `principles.md` (`P1..P#` with scope, tradeoff order, counter-example), `goals.md` (mission, subsystem goals table, north stars) and `autonomy.md` (`L0`/`L1` tiers and single-override revocation ledger); boundary rulings are incremental `precedents/YYYY-MM-DD-<slug>.md` files. A four-question filing tree assigns each settled conclusion to exactly one corpus: current state → specs, one-off rationale → ADR, reusable craft → knowledge, normative future rules → decisions.
- **A fixed static router.** `.agents/skills/project-decision/SKILL.md` is the single read-side entry for decisions: zero CLI, never embeds mutable rules, and is never edited when rules grow. It resolves `{DECISIONS_DIR}`, requires reading `principles.md`, `goals.md` and `autonomy.md` in order before choosing options, checks active `precedents/` matching the decision, and requires exact file-and-rule citations. `mstar harness init --decisions` seeds the router and starter documents without overwriting existing files.
- **Mechanical validation.** `mstar lint --type decisions` validates core frontmatter (`kind`, `sync_commit`, `covered_paths`), `sync_commit` drift, the subsystem goals table, `L0`/`L1`/revocation declarations, precedent filename and frontmatter, fences and local-harness leaks, with a non-blocking 80-line advisory. `mstar audit health` reports corpus health and advises `decisions.router-missing` when the router is absent; `mstar audit drift --include-decisions` targets `{DECISIONS_DIR}/precedents/` or the core files in its target sketches.
- **Clean cut, no shims.** `mstar harness init --compass` and the inline `design-principles`/`project-goals` seeds are removed; `--decisions` replaces them. `mstar lint --type repo-skills` treats `project-decision` as a static built-in skill exempt from `sync_commit` while still checking structure, budgets, links and the AGENTS index.
- **Explicit promotion destinations.** `mstar skill-draft promote` requires `--to precedent` (`{DECISIONS_DIR}/precedents/`), `--to knowledge` (`{KNOWLEDGE_DIR}/`), `--to workflow-skill` (`.agents/skills/<slug>/`, only for an explicit multi-step workflow) or `--target <dir>`; omitting both refuses `skill-draft.destination-required`.
- **Repository dogfood migration.** This repository declares `decisions_dir=docs/decisions`, carries the migrated core files and three active precedents under `docs/decisions/`, deletes the retired inline skills, commits the fixed router and refreshed `corpus-discovery` skill, and updates its specs, ADR, runtime reference and runtime skills to the new contract.

## Alternatives considered

- **Keep the inline skills and add precedents beside them.** Lost: mutable rules stay embedded in retrieval skills, every rule change edits a skill file, and principles/goals keep two live homes.
- **Hybrid hot-summary inside one skill plus external precedents and autonomy.** Lost: a summary duplicated from the corpus drifts and still caps growth at one page; a pre-implementation two-hop falsifier showed retrieval parity without the hot summary.
- **Keep `--compass` as an alias of `--decisions`.** Lost: two live flags for one contract violates the clean-cut rule; callers migrate in the same change.
- **Restrict the corpus to `.agents/decisions/` only.** Lost: asymmetric with specs/knowledge/ADR resolution and blocks repositories that keep docs under `docs/decisions/`.

## Consequences

- Project rules grow without editing `.agents/skills/`: rules, goals, autonomy changes and boundary rulings land in `{DECISIONS_DIR}` and are validated mechanically.
- Reading a decision takes two hops (router → core files → matching precedents). A pre-implementation falsifier on a blind queue showed full parity with the inline baseline; the router's mandatory read order and citation contract mitigate skipped reads, reinforced by `corpus-discovery` pointing to the router and the `decisions.router-missing` advisory.
- Core files carry `sync_commit` and `covered_paths`; covered-path drift requires review and a bump, matching the repo-skills and knowledge conventions.
- The retired inline skills are deleted with no compatibility layer; consumers read `project-decision` and `{DECISIONS_DIR}` instead.
- Existing skill budgets remain unchanged; the new `mstar-doc-corpus/references/decisions.md` adds one contract reference rather than a new skill.

## Addendum (2026-12-31)

- **Stale `sync_commit` is an advisory.** `mstar lint --type decisions` now emits `decisions.sync-commit-stale` as a non-blocking warning/marker with `exit 0` when nothing else fails; missing or unreachable `sync_commit` and missing core files (`decisions.file-missing`) remain hard violations (`exit 1`).
- **Coordinated contract changes.** See [Verification closed loop and cross-host write gate](2026-12-31-verification-closed-loop-and-cross-host-write-gate.md).
