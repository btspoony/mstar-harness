# Decisions corpus — `{DECISIONS_DIR}`

The fourth tracked corpus holds normative future tie-breakers and standing project governance. It governs how future choices are weighed; it never restates current state (specs), one-off rationale among alternatives (ADRs), or reusable craft (knowledge).

## Layout and resolution

```
{DECISIONS_DIR}/
  principles.md          priority-ordered tie-breakers (P1..P#)
  goals.md               mission, subsystem goals table, north stars
  autonomy.md            L0 / L1 autonomy and single-override revocation ledger
  precedents/README.md   incremental filing rule (prose only)
  precedents/yyyy-mm-dd-<slug>.md   one active boundary ruling per file
```

- `{DECISIONS_DIR}` resolves from `.mstarc` `decisions_dir` (authoritative and unconditional: a declared path is used even when missing or empty, so report it unavailable rather than falling back) → otherwise `<repo-root>/.agents/decisions/` → `<repo-root>/docs/decisions/` (first non-empty), falling back to `.agents/decisions/` when none exists. Resolve it before writing (`mstar harness paths`) instead of composing the path.
- Files are the registry: no index and no README row obligation. `precedents/README.md` is prose guidance only.

## The 4-question filing tree

When a settled conclusion needs a durable home, ask in order:

1. Does it describe what the system does now? → `{SPECS_DIR}` (update in place; latest-only).
2. Does it record why X was chosen over Y and what it cost? → `{ADR_DIR}` (one decision per record).
3. Is it reusable craft, a pitfall, or a how-to? → `{KNOWLEDGE_DIR}`.
4. Is it a normative tie-breaker, subsystem goal or guardrail, autonomy rule, or boundary ruling for future choices? → `{DECISIONS_DIR}`.

A page never duplicates another layer's body; cross-layer links are one-way pointers. A specific active precedent refines a generic principle, so apply the precedent's boundary instead of guessing from generic wording.

## Core files and frontmatter

- `principles.md` (`kind: "principles"`): tie-breakers with **scope**, **tradeoff order**, and **counter-example**; keep to one page (<= 80 lines, advisory).
- `goals.md` (`kind: "goals"`): overall mission, a `## Subsystem Goals & Guardrails` table declaring Subsystem, Goal and Guardrail columns, and cross-cutting north stars; keep to one page (<= 80 lines, advisory).
- `autonomy.md` (`kind: "autonomy"`): `L0` mandatory-stop boundaries, `L1` opt-in reversible autonomy with Decision Log duties, and the single-override revocation ledger.
- `precedents/yyyy-mm-dd-<slug>.md`: `status` (`active | superseded | archived`), `principles` (non-empty `P#` list), `subsystems` (string list), `reconsider_trigger` (non-empty string), `source_type` (`owner-decision | override | adr | pr-disagreement`), optional `sync_commit` and `covered_paths`.

Core frontmatter carries `kind`, `sync_commit`, and `covered_paths` (string array). `sync_commit` pins the commit whose covered paths were reviewed; bump it when those paths drift. A valid `sync_commit` with drifted `covered_paths` reports a non-blocking `decisions.sync-commit-stale` advisory (exit 0); missing or unreachable `sync_commit` stays a hard violation. Never write local harness paths or process-only artifact references into the corpus; the validator rejects them.

## Fixed static router

`.agents/skills/project-decision/SKILL.md` is the single read-side entry: zero CLI, never embeds mutable rules, and is never edited when rules grow. It resolves `{DECISIONS_DIR}` (a declared `.mstarc` `decisions_dir` is used unconditionally; otherwise the first non-empty of `.agents/decisions/` then `docs/decisions/`), reads `principles.md`, `goals.md` and `autonomy.md` in order, checks active `precedents/` matching the decision, and requires exact citations. `mstar harness init --decisions` seeds the router and starter documents; reruns keep existing files and pin only unpinned opening `sync_commit` frontmatter.

## Promotion and maintenance

- `mstar skill-draft promote <draft> --to precedent --principles <P1,P2> --source-type <type>` writes `{DECISIONS_DIR}/precedents/yyyy-mm-dd-<slug>.md`; `--to knowledge` writes `{KNOWLEDGE_DIR}/<category>/<slug>.md`; `--to workflow-skill` writes `.agents/skills/<slug>/SKILL.md` only for an explicit multi-step workflow; `--target <dir>` stays explicit. Omitting both refuses `skill-draft.destination-required`.
- `.agents/skills/` stays fixed after initialization: growing rules go to `{DECISIONS_DIR}/precedents/` (one decision per file, incremental), craft goes to `{KNOWLEDGE_DIR}/`, and only multi-step workflows earn a new `.agents/skills/` entry.
- Check with `mstar lint --type decisions` and `mstar audit health`; `audit health` advises `decisions.router-missing` when the router is absent and refuses `audit.health.decisions-missing` when the corpus is absent.
- Precedents are never edited away: a superseded ruling sets `status: superseded` or `archived` and a new precedent records the replacement; core files change with a `sync_commit` bump.
