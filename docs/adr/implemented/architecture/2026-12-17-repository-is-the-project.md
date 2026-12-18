# ADR: The repository is the collaboration project

Status: implemented — the v12 collaboration schema, repository-scoped commands and selectors, dashboard, notes boundary and host adapters shipped together.
Date: 2026-12-17
Scope: repository collaboration identity, schema v12, optional Linear binding, repository milestones and issues, remote selector/cache, dashboard and local dated notes.
Supersedes: docs/adr/archived/architecture/2026-11-11-scaffold-result-layout.md, docs/adr/archived/feature/2026-10-06-dashboard-projects-view.md

## Problem

The project tier made collaboration scope depend on a second identity above the repository. A checkout carried `_default` project files, project rows, project bindings and milestone ownership; CLI, MCP and dashboard calls selected a project; and remote selectors published a set of provider projects. That created four costs.

A clone or worktree already has a canonical repository identity, so project rows could disagree with the authority that actually owns the database. Multiple Linear bindings made mirror destination ambiguous, while an unbound repository still needed ordinary local issue tracking. Flattening those rows without a deterministic rule could silently merge duplicate issues or rename milestones by guesswork. Finally, project references and residual registers made local process files look like live authority even after the collaboration store replaced them.

A repository-scoped model needs one deliberate binding cardinality, a deterministic v11-to-v12 transform, and a clean retirement of project-era files and selectors. Keeping the old project reader as a compatibility layer would preserve the ambiguity this change removes.

## Decision

**One repository is the collaboration scope.** There is no project row, project command family, dashboard project selector or `_default` ownership.

- The user-level collaboration database remains keyed by canonical repository. `local` and `mirror` use it as authority; `remote` uses the singleton Linear scope in a protected version-2 Git selector and keeps only a verified observation cache and outbox locally.
- `milestones` is repository-scoped. `name` and `ordinal` are repository-unique, and `issues.milestone_id` is the only assignment. CLI, MCP and dashboard milestone/issue contracts take no project selector.
- The repository has an optional `0..1` Linear binding. Local/mirror stores hold at most `repository_binding.id=1`; remote selectors hold one binding object with immutable workspace, team, project, journal and writer ids. Absence is normal. `mstar store collaboration bind` is the only binding write, `show` is the read surface, and changing an existing singleton to a different remote project refuses `linear.rebind-refused`.
- Version-2 selectors replace version 1 and `projects` arrays. Remote cache tables are singleton per generation. Every remote observation and write proves that exact selector generation.

**Schema v12 is a deterministic, receipted rebuild.** `mstar store upgrade --operator <name>` advances a bound v11 lane in one transaction:

- `projects`, `project_bindings`, `project_milestones` and `issue_project_moves` leave the live schema. `milestones` and singleton `repository_binding` replace the project-tier tables; issues lose `project_id`; `issue_moves` loses `destination_project` and the `local-local` route.
- Milestone ordinals follow `(project_id, old ordinal, milestone_id)`. NFC-trimmed case-folded names (including `ß`/`SS`) collide deterministically: the first `(project_id, milestone_id)` keeps its name; later rows become `<name> [<milestone-id>]`, adding `-2`, `-3`, … only when the candidate also collides.
- Each issue identity is recomputed from its earliest occurrence. For a repeated canonical triple, the first `(issue_ref, id)` keeps the canonical key; later issues receive the collision key derived from `IssueRef` and the normalized triple. No issue is merged or deleted.
- Zero effective project bindings become zero repository bindings; one becomes the singleton. More than one refuses before DDL and names the pre-upgrade unbind recovery. A v11 remote cache with sent or unsettled work refuses `remote.effect-pending`; it is retained and rebuilt through a fresh reviewed bind rather than rewritten in place.
- The upgrade receipt records identity and milestone maps, collisions, renames, archived project rows and bindings, intra-repository move history, terminal `local-local` moves and the remote-cache decision. Foreign keys, semantic row counts and uniqueness are proved before commit.

**Local notes are not collaboration authority.** `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` is the home for research, surveys and handoff notes. It is Git-ignored, create-only, and has no database table, frontmatter schema or engine gate. The engine neither reads nor lists it. `mstar harness paths --check` proves only that its directory is Git-ignored.

**File-era residual registers are a clean cut.** The current release has no live `projects/<id>/residuals.json` reader or auto-discovery. The supported bridge is to run the preceding stable or release-candidate `mstar store migrate` flow before upgrading; the exact supported versions and commands are owned by `docs/migration-6.0.md`. An already reviewed manifest remains applicable on the current build, but no old file is silently read or moved by `store init --discard-legacy`.

## Alternatives considered

- **Keep projects as a grouping above repositories.** Rejected: it duplicates canonical repository identity, forces project selectors into every consumer, and permits multiple provider bindings with no repository-level tie-breaker.
- **Keep project rows but hide them from the UI.** Rejected: CLI, MCP, remote migration and write gates would still need project existence checks, and the database would retain two conflicting scope authorities.
- **Reject every multi-project v11 lane.** Rejected: repositories with several local projects and at most one effective Linear binding can be flattened without losing issues or milestones. The upgrade needs a deterministic transform, not a blanket refusal.
- **Merge duplicate issues and milestone names during upgrade.** Rejected: similarity is not identity, and a merge destroys independent history. Stable references and deterministic collision keys/names preserve every row and make the decision inspectable in the receipt.
- **Choose `_default`, a title or rowid as the surviving binding.** Rejected: each can select the wrong provider project. Zero or one binding is admissible; several require an explicit operator decision on the older build.
- **Keep a legacy project/residual reader as a compatibility shim.** Rejected: it would preserve a second live authority and make old file state look current. A versioned published bridge is the supported migration path; no shim is shipped.
- **Put repository research in tracked knowledge/specs.** Rejected: operator surveys and handoff notes are not reusable engineering knowledge or settled current-state contracts. Local dated notes keep that boundary explicit.

## Consequences

- **Existing project automation breaks visibly.** `mstar project`, `dashboard --project`, project query parameters and selector `projects` arrays are removed with no alias. Scripts use repository-scoped issue/milestone commands and `store collaboration bind|show`.
- **Upgrade is not assumed lossless.** Milestone names/ordinals and issue identity keys can change deterministically. Operators take a verified collaboration backup, inspect the upgrade receipt, and update external references that used old names or keys.
- **A repository can mirror only one Linear project.** Additional provider projects require additional repositories. This is intentional: it makes mirror destination and remote authority unambiguous.
- **Remote caches with provider effects need operator recovery.** The upgrade refuses rather than rewriting sent bytes. The retained predecessor is evidence; a fresh bind does not restore pending intents.
- **Local research is not shared automatically.** Content that must cross clones is promoted into a tracked corpus or captured as a collaboration issue before local notes are discarded.
- **File-era repositories owe a pre-upgrade step.** Those still holding residual registers use the published preceding-release migration bridge named in `docs/migration-6.0.md`. The refusal names that route, so the clean cut has a supported recovery.
- **The scaffold ADR's project-directory consequence is retired.** Its tracked-result and ignored-process-root decision remains implemented in the current scaffold contract; its `projects/_default` creation and project-reference ownership no longer guide new work.
