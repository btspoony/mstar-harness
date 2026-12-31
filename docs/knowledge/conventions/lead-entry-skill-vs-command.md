---
module: shipped lead entries (skills/, commands/, host integrations)
date: 2026-12-15
last_updated: 2026-12-15
problem_type: convention
category: conventions
severity: medium
applies_when:
  - "adding, renaming or retiring a lead lifecycle entry or a direct command"
  - "wiring an entry name through installers, host arming, lint packs or evaluation fixtures"
  - "deciding between a skill entry and a commands/*.md file"
tags:
  - entry-surface
  - skill-entry
  - commands
  - host-reachability
  - migration-checklist
  - stale-name-scan
---

# Lead entries are skills; `commands/` is for direct entries

## Context

Shipped entry surfaces come in two forms: skill directories under `skills/` and slash-command files under `commands/`. Mixing them makes the same lifecycle reachable only on some hosts and turns mode or resume choices into memorized flags. The two-lead-entry model (`pm`, `pm-iteration`) and the retirement of `iteration-*` are recorded in the [decision record](../../adr/implemented/architecture/2026-12-15-pm-iteration-skill-entry.md); this document captures the reusable conventions from that migration.

## Guidance

1. **Lead entries and the direct routed skill entry are skill-form; `commands/` is direct-only.** The lead lifecycle entries are `pm` and `pm-iteration`; `drt` is a direct routed skill entry, not a lead lifecycle entry. Lead entries and `drt` all live as skill directories, while `commands/` holds only direct entries (`amazing-*`, `codebase-*`). `iteration-*` is retired with no alias. Do not ship a lead entry or `drt` as `commands/*.md`.
2. **Host reachability decides the form.** `commands/` is not loaded on Devin, Codex installs it only at project scope, and agy links slash commands only with a project-scope install; skills load through every host's skill mechanism (for example `/skill:pm-iteration` on omp) and give consistent discovery. An entry that must work everywhere is a skill.
3. **Route by state and explicit intent, not flags.** An entry inspects actual state first (an active locked iteration resumes), and only then chooses a mode from explicit user intent: autonomous Phase 1 requires an explicit autonomous opt-in or a declared scale (`S`/`M`/`L`/`XL`, default `M`); otherwise Phase 1 is interactive. After the lock, the user chooses continue or stop; a stop stays resumable through the same entry. Conversational direction and continue/stop replace memorized flags (`pause`, `scale`).
4. **Iteration scope is a user decision.** The single-plan/hotfix entry (`pm`) keeps its bounded default and never silently starts Phase 1. An iteration-scoped request stops, names `pm-iteration`, and waits for the user; silently upgrading scope bypasses the direction decision.
5. **Migration surface checklist.** Retiring or moving an entry touches every surface that names it:
   - entry contract and entry inventory (lead/pack classification and naming rule);
   - command files and their skill reference files (delete, no alias or shim);
   - skill-budgets manifest (per-file ceilings follow moved paths);
   - host-health smoke lists (skill smoke vs command smoke);
   - installer `PROJECT_COMMAND_NAMES` plus managed legacy-link cleanup (remove managed stale links; preserve and report unmanaged ones);
   - omp `package.json` `omp.extensions` registration and bundle-smoke fixtures;
   - engine lint escalation token and message packs;
   - package READMEs, including dsh i18n hashes when a translated pair changes;
   - root README pair parity (semantic counterpart plus pairing hashes in the same change);
   - routing-eval and skill-eval fixtures (mode-aware cases replace retired flags);
   - ADR and changelog fragment.
6. **Scan for family spellings, not only full names.** Retire the family spelling (`\biteration-\*`) as well as the exact command names. Prose often refers to the vanished family generically, and a full-name grep misses those lines. Every surviving hit must be a historical record, a retirement/refusal statement, or installer legacy-cleanup code and tests.
7. **Verify the guard scans the real path.** A moved corpus path can leave a stale root in a scanner allowlist. When relocating files, check that guard roots (for example `RETIRED_STAGE_ROOTS`) name the tracked path actually used (the moved `.agents/skills/` location versus the declared .cursor/skills/...), not only that the scan exists.

## Why This Matters

A command-form lead entry silently disappears on hosts that do not load `commands/`, and flag-based entries force operators to pick an entry before the engine can inspect state. Scope auto-upgrade creates iterations and locks directions the user did not ask for. Because entry names leak into installers, arming, lint packs, evaluation fixtures and bilingual docs, a partial migration leaves stale names that still look live; the checklist and family-spelling scan make the retirement observable across every surface.

## When to Apply

- Adding, renaming or retiring a lead lifecycle entry or a direct command.
- Wiring an entry name into installers, host arming, lint packs, docs or evaluation fixtures.
- Choosing whether a new surface belongs in `skills/` or `commands/`.
- Sweeping for a retired entry name after a migration or path move.

Related: [2026-12-15-pm-iteration-skill-entry.md](../../adr/implemented/architecture/2026-12-15-pm-iteration-skill-entry.md) — the decision, alternatives and consequences for `pm` and `pm-iteration`; `skills/mstar-harness-core/references/entry-contract.md` and `skills/mstar-harness-core/references/entry-inventory.md` — the live naming rule and entry registry.

## Examples

### Before (command-form lead entry with memorized flags)

```markdown
<!-- commands/iteration-start.md -->
/iteration-start <direction> --scale M --pause
/iteration-drive <id>
```

### After (skill-form entry routed by state and explicit intent)

```markdown
<!-- skills/pm-iteration/SKILL.md -->
1. Active locked iteration → resume execute/close/delivery.
2. Otherwise autonomous Phase 1 only on explicit opt-in or declared scale (S/M/L/XL, default M).
3. Otherwise interactive Phase 1; after lock ask continue or stop.
```

```markdown
<!-- skills/pm/SKILL.md -->
Single-plan/hotfix default. Iteration-scoped request: stop and name `pm-iteration` — never enter Phase 1 silently.
```
