# ADR: Two lead skill entries (`pm` and `pm-iteration`) and retirement of the `iteration-*` slash commands

Status: implemented — `pm` and `pm-iteration` are the only lead entries; `/iteration-start`, `/iteration-drive` and `/iteration-loop` are retired with no alias.
Date: 2026-12-15
Scope: shipped lead entries, `commands/` inventory, `pm` and `pm-iteration` skills, installer command lists, omp arming, engine lint escalation token, docs and evaluation fixtures

## Problem

The lead entry surface had three slash commands for one iteration lifecycle: `/iteration-start`, `/iteration-drive` and `/iteration-loop`. Choosing among them required memorizing flags (`pause`, direction arguments, scale) and host-specific slash spelling, and users had to know whether a locked iteration should be started again or driven. The command names also leaked into escalation prose (direct entries named `/iteration-start`), installer lists, omp model-handoff arming, lint tokens and evaluation fixtures.

A single iteration often spans an interactive direction lock and a long autonomous execution chain. Encoding mode and resume choices as command flags forced operators to pick an entry before the engine could inspect the actual iteration state, and made `/iteration-start` on an already locked iteration fail or ask for flags instead of resuming.

## Decision

The lead entries are exactly two skills: `pm` for one development plan or hotfix, and `pm-iteration` for any iteration-scoped request. The eight direct slash commands (`amazing-*` and `codebase-*`) stay as they are. The `iteration-start`, `iteration-drive` and `iteration-loop` commands are retired with no alias; installers remove managed legacy links.

`pm-iteration` routes by state and explicit intent instead of flags:

1. An active locked iteration is resumed through execute, close and the delivery chain.
2. Otherwise, autonomous Phase 1 runs only on an explicit autonomous opt-in or a declared scale (`S` / `M` / `L` / `XL`, default `M`).
3. Otherwise Phase 1 runs interactively (direction candidates, grill-me, prototype review and edit, PM lock, integration branch); after the lock, the user chooses whether to continue or stop, and a stop is recorded as resumable through the same entry.

`pm` keeps the single-plan and hotfix default and never silently enters Phase 1: an iteration-scoped request stops at iteration scope and names the `pm-iteration` skill. The escalation token across lint packs and evaluation fixtures is `pm-iteration`; omp model-handoff arming matches the `/skill:pm-iteration` skill invocation form and refuses the removed slash commands.

## Alternatives considered

- **Keep the three commands as aliases to `pm-iteration`** — rejected: aliases preserve the flag vocabulary (`pause`, free-form direction, scale) and the choice-of-entry burden this decision removes, and they keep stale names in docs and host arming indefinitely.
- **Let `/pm` silently upgrade iteration-scoped requests into Phase 1** — rejected: a single-plan request must never create an iteration or lock a direction without an explicit user opt-in; silently expanding scope surprised operators and bypassed the interactive direction decision.
- **A single entry for plans, hotfixes and iterations** — rejected: one entry would have to route between bounded single-plan work and a multi-plan iteration chain whose direction-lock protocol differs; the two entries keep the bounded default small and make the iteration handoff explicit.

## Consequences

- Operators have one iteration entry with no flags to memorize, and one plan/hotfix entry that stops explicitly when a request is iteration-scoped.
- The `iteration-*` names remain only in historical changelogs, archived changes, existing ADRs and installer legacy-cleanup code/tests; a stale-name scan over active surfaces must find none.
- Hosts expose `pm-iteration` through their skill mechanism (for example `/skill:pm-iteration` on omp) rather than as a slash command; plugin command counts drop from eleven to eight.
- Evaluation fixtures and routing cases describe mode routing (resume, interactive default with post-Phase-1 continue/stop, explicit autonomous/scale) instead of removed command flags; the `pause` flag semantics no longer exist.
- Risk: users with scripts or muscle memory for `/iteration-*` will hit a missing command. The installer removes the stale managed links and `docs/commands.md`, README, INSTALL and the runtime reference name `pm` and `pm-iteration` directly.
