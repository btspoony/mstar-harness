---
name: project-decision
description: "Static retrieval router for project decision rules, tradeoff principles, subsystem goals, autonomy tiers, and boundary precedents. Read before weighing competing valid options or proposing architectural, process, testing, or governance tradeoffs."
---

# Project Decision Router

Use this skill whenever two or more technically valid approaches compete, or before proposing a tradeoff, gate, contract, or boundary change. It is a **read-only static router**: it never embeds mutable rules, never runs a CLI, and never authors files.

## 1. Resolve `{DECISIONS_DIR}`

1. If `.mstarc` at the repository root declares `[config]` `decisions_dir`, use that declared path unconditionally (resolved relative to `.mstarc`); if it is missing or empty, state that project decision rules are unavailable at the configured path and stop — never fall back to another directory.
2. Otherwise, take the first path that exists and is non-empty: `<repo-root>/.agents/decisions/`, then `<repo-root>/docs/decisions/`.

If no directory exists, state explicitly that project decision rules are unavailable and stop instead of inventing them.

## 2. Mandatory Read Order (Before Choosing Options)

Before proposing, ranking, or choosing between options, read **all three** core files inside `{DECISIONS_DIR}`:

1. `{DECISIONS_DIR}/principles.md` — priority-ordered tie-breakers (`P1–P#`) with scope, tradeoff order, and generic counter-examples.
2. `{DECISIONS_DIR}/goals.md` — overall mission, subsystem goals/guardrails, and cross-cutting North Stars.
3. `{DECISIONS_DIR}/autonomy.md` — `L0` mandatory-stop boundaries, `L1` opt-in autonomy criteria, and override revocation rules.

## 3. Check `precedents/` for Boundary Rulings

After reading the three core files, **always check `{DECISIONS_DIR}/precedents/`** (if the directory exists and is non-empty):

1. List the files in `{DECISIONS_DIR}/precedents/` (or grep their frontmatter for `status: active`, matching `principles`, or matching `subsystems`).
2. Read **every active precedent file** whose `principles` or `subsystems` intersects the decision at hand before resolving a conflict or declaring a close-call winner.
3. Precedents hold concrete boundary rulings and counter-examples extracted from prior decisions; when a precedent refines a core principle or goal, apply the precedent's specific boundary rather than guessing from generic wording.

## 4. Citation & Honesty Contract

- Cite the **exact files and rules** relied upon (for example: `principles.md` `P3`, `goals.md` subsystem row, `autonomy.md` `L0`, or the specific `precedents/<slug>.md` filename).
- Never cite a rule from memory without having read its file in this session.
- If a tradeoff remains unresolved by the core files and active precedents, or falls under an `L0` mandatory-stop boundary in `autonomy.md`, flag it explicitly instead of guessing.
