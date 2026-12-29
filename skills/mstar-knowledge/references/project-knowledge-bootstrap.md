# Bootstrap Project Knowledge

Distill a coherent knowledge baseline from the current project — useful when the project has no `.agents/skills/{design-principles,project-goals}/SKILL.md` / `CONCEPTS.md` / `{KNOWLEDGE_DIR}`, has partial or outdated ones, or has accumulated documentation debt.

**Goal**: produce a minimal, accurate, opinionated knowledge foundation that future iteration and plan work can ground in.

## Load order (bootstrap)

Standalone, this bootstrap needs **`mstar-knowledge`** (this skill) plus **`mstar-doc-corpus`** for document shape; `mstar-harness-core`/`mstar-conventions` apply only when the harness already runs.

1. `mstar-knowledge` — this skill: `## Workflow — Maintain` 步骤与 `## Decision Rules` 基线
2. **`mstar-doc-corpus`** — 知识文档形状 SSOT（frontmatter 字段、两轨骨架、`problem_type` → 目录）
3. This skill's **references/concepts-vocabulary.md**（CONCEPTS.md 规则）
4. Only when the harness already runs: `mstar-harness-core`（生命周期/授权权威）与 `mstar-conventions`（路径符号与发现链）

## Phase 1: Survey — understand what exists

### 1.1 Codebase scan

- Read `README.md` (if exists) to understand project purpose
- Read `AGENTS.md` / `CLAUDE.md` (if exists) for conventions and maintenance rules
- Glob for `**/package.json`, `**/pyproject.toml`, `**/go.mod`, `**/Cargo.toml` to identify tech stack
- Glob for `**/src/`, `**/lib/`, `**/app/` to identify module structure
- Scan top-level directory layout

### 1.2 Existing knowledge inventory

Check what already exists and note its condition:

| Artifact | Check | Condition |
|----------|-------|-----------|
| `.agents/skills/design-principles/SKILL.md` | Exists? <= 1 page tie-breakers + counter-examples? | `absent` / `stale` / `partial` / `current` |
| `.agents/skills/project-goals/SKILL.md` | Exists? <= 1 page mission + subsystem guardrails? | `absent` / `stale` / `partial` / `current` |
| `CONCEPTS.md` | Exists? Covers core domain nouns? | `absent` / `stale` / `partial` / `current` |
| `{KNOWLEDGE_DIR}/README.md` | Prose navigation only; discovery reads paths + frontmatter (`listDocuments`). | `absent` / `empty` / `partial` / `current` |
| `{KNOWLEDGE_DIR}/**/*.md` | Any knowledge docs? Are they still accurate? | `none` / `few` / `some` / `many` |
| `{ITERATION_DIR}/README.md` | Exists? Any past iteration artifacts? | `absent` / `present` |
| `{SPECS_DIR}/` or `designs/` | Any specs or ADRs? | `absent` / `present` |
| `docs/` | Any architecture docs, design notes? | Count and note relevance |
| File-native run ledger (after `mstar run init --id <id>`) | Read `{RUNS_DIR}/<run-id>/ledger.{json,md}`; `mstar status snapshot` summarizes it. | `absent` / `present` |
| `collaboration.db` (after `mstar store upgrade --operator <name>`) | Query `mstar issue list` / `mstar milestone list`; it owns structured collaboration, not run execution. | `absent` / `present` |

Report findings to the user: what exists, what's missing, what's stale.

### 1.3 Deep read — extract knowledge from code

For each primary module / package identified in 1.1:

1. Read the module's exported interface (public classes, functions, APIs)
2. Read key configuration files (database schema, routes, middlewares)
3. Identify recurring patterns: error handling style, dependency injection, ORM usage, auth flow
4. Note any README or docstrings that describe domain concepts

**Output**: a mental model of the project's domain, architecture patterns, conventions, and tech choices.

## Phase 2: Distill `design-principles` and `project-goals` skills

Author two `<= 80`-line, zero-CLI skills directly under `.agents/skills/` (standalone; `mstar harness init --compass` is Phase 6 opt-in only, and placeholders must be replaced):

- **`design-principles/SKILL.md`** (`kind: "design-principles"`): tie-breakers (**scope**, **tradeoff order**, **counter-example**) + `## Autonomy Tiers & Revocation (L0 / L1)` (`L0` stops, opt-in `L1` + Decision Log, single-override revocation).
- **`project-goals/SKILL.md`** (`kind: "project-goals"`): mission, subsystem table with `Status` (`baseline|tracking|healthy|drifting`) / `Baseline -> Target`, guardrails, eval pointers, north stars.

Frontmatter: `name`, `description`, `sync_commit`, `kind`, `covered_paths`. Check: `mstar lint --type repo-skills` (>80L warns), `mstar audit health`, `mstar audit decision-eval`.

### Maintenance triggers

Re-review after major architecture shifts, `covered_paths` drift past `sync_commit`, or quarterly. Replace superseded rules.

By state: **absent** → draft from survey + owner review; **stale/partial** → update drifted items and bump `sync_commit`; **current** → skip.

## Phase 3: Seed CONCEPTS.md

Use `references/concepts-vocabulary.md` (same skill) rules to produce `<repo-root>/CONCEPTS.md`.

### Identify core domain nouns

From the codebase survey and the compass skills, extract terms that meet the qualifying bar:
- Its meaning in this project is precise enough that a new engineer would need it defined
- It is not general programming vocabulary

**Source areas** to scan:
- Database schema (table/column names that encode domain concepts)
- Core model/type definitions
- API endpoint naming patterns
- Entity relationship structure
- README / architecture docs
- `design-principles` / `project-goals` domain terms

### Write entries

Each entry: one-sentence definition + optional paragraph for behavioral rules.
- Cluster by domain relationship
- Add `*Avoid:*` aliases for retired synonyms
- No implementation specifics (file paths, class names)
- Add `## Flagged ambiguities` tail section if needed

### If CONCEPTS.md already exists

Reconcile: keep valid entries, add newly discovered terms, update stale definitions. Do not duplicate.

## Phase 4: Generate baseline knowledge docs

From the Phase 1 survey, identify patterns and conventions worth documenting as knowledge docs in `{KNOWLEDGE_DIR}/`.

### Minimum docs to produce (if absent)

| Knowledge doc | Content source | Category |
|---------------|---------------|----------|
| **Architecture overview** | Module structure, tech stack, component interactions | `architecture-patterns/` |
| **Development conventions** | Linting, testing, commit format, code style from AGENTS.md / configs | `conventions/` |
| **Project setup** | Dependencies, environment setup, build/run commands | `developer-experience/` |
| **Key domain patterns** | ORM patterns, auth flow, error handling, API design | `best-practices/` |

Each doc follows the Knowledge track skeleton (`mstar-doc-corpus` `assets/knowledge-skeleton.md`).

### What NOT to generate

- Do not guess implementation details you haven't verified from code
- Do not document general framework knowledge (e.g., "how to use React")
- Do not create docs for areas the user explicitly excludes

### If knowledge docs already exist

Apply `## Workflow — Maintain` logic: keep accurate docs, update stale references, consolidate overlapping docs, delete docs for code that no longer exists, add new docs only for genuinely undocumented patterns.

## Phase 5: Indexing & discoverability

1. Knowledge documents are discovered from their tracked paths and frontmatter (`listDocuments` / `getDocument`); there is no registration step, with or without a run ledger. README is prose, with no registration-row obligation
2. Create or update `{ITERATION_DIR}/README.md` index table (if iteration artifacts exist)
3. Check AGENTS.md references all knowledge artifacts:
   - If missing `{KNOWLEDGE_DIR}/` → propose adding
   - If missing `design-principles` / `project-goals` → run `mstar harness sync-agents --apply` after owner consent (updates root `AGENTS.md` marker block only)
   - If missing `CONCEPTS.md` → propose adding
4. Ask for consent before editing AGENTS.md

## Phase 6: Initialize harness — opt-in only

Opt in only when the project wants lifecycle tracking (runs, iterations, issue capture); the default standalone outcome needs none of it, the Phase 2–5 artifacts being a complete bootstrap committed with no `{HARNESS_DIR}`.

Scaffold per **`mstar-conventions`**（`.mstar/` + subdirectories via `mstar harness init`）. Create run ledgers only for actual work via `mstar run init --id <id>`; upgrade the structured collaboration database via `mstar store upgrade --operator <name>` when issue/milestone tracking is needed. Existing ledgers or databases need no reinitialization.

Either way, before Phase 7, make sure every bootstrap artifact sits where discovery reads it: `.agents/skills/{design-principles,project-goals}/SKILL.md`, `CONCEPTS.md` at the repository root, and knowledge docs under the resolved `{KNOWLEDGE_DIR}`. There is no registration step; `listDocuments` / `getDocument` see these files directly.

## Phase 7: Commit

All bootstrap artifacts must be committed; add `{HARNESS_DIR}/` only when Phase 6 scaffolded it (the standalone default commits no harness root).
Bootstrap commits use the configured identity; missing/failing identity is Blocked, never fabricate or use `-c` identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

```bash
git add .agents/skills/design-principles/ .agents/skills/project-goals/ CONCEPTS.md AGENTS.md {KNOWLEDGE_DIR}/
git commit -m "chore: bootstrap project knowledge — compass skills, CONCEPTS.md, baseline knowledge docs"
```

Report a summary:
- Compass skills (`design-principles`, `project-goals`): created / updated / skipped
- CONCEPTS.md: created / updated（<N> entries）/ skipped
- Knowledge docs: <N> created, <N> updated, <N> deleted, <N> kept
- Harness: initialized / already existed / not initialized (standalone default)
- AGENTS.md: updated / not modified
