---
module: mstar-roles
date: 2026-08-11
last_updated: 2026-12-31
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - adding a named leaf role to the Morning Star role system (especially read-only review/audit seats)
  - auditing an existing agent shell permission profile
  - wiring a role across host references and the engine role map
tags:
  - role-authoring
  - code-reviewer
  - permission-profile
  - role-mapping
  - leaf-roles
  - wiring
  - allowlist
sync_commit: df2acb7716f286fb6ae131c306e695099d9d4c15
affected_paths:
  - packages/engine/src/kernel/contracts.ts
  - packages/engine/src/domains/lint/role-inventory.ts
  - packages/engine/src/domains/lint/roles.ts
  - packages/engine/test/roles.test.ts
related_components:
  - packages/engine/src/kernel/contracts.ts
  - packages/engine/src/domains/lint/roles.ts
  - skills/mstar-roles/SKILL.md
---

# Adding a named leaf role to the Morning Star role system

## Context

Morning Star separates Layer 0 session entry identities (`LAYER0_IDENTITIES` = `orche`, `mgr`, `pm`, `drt` in `packages/engine/src/kernel/contracts.ts`) from **canonical leaf roles**. There are **10 canonical leaf roles** today, defined once in `ROLE_MAPPING` (`CANONICAL_ROLE_IDS` is derived from `ROLE_MAPPING.map(row => row.agentId)`):

`prototyper`, `verifier`, `architect`, `code-reviewer`, `fullstack-dev`, `fullstack-dev-2`, `frontend-dev`, `ops-engineer`, `writing-specialist`, `prompt-engineer`.

The retired `qc-specialist` family (and its tri-identity assertion helper) is gone — do not resurrect QC-tri seat assumptions in new role wiring. `fullstack-dev` and `fullstack-dev-2` are one `SHARED_FAMILIES` entry sharing `skills/mstar-roles/references/fullstack-dev-shared.md`. The 10 role shells on disk match the 10 mapping entries in `agents/` and `codex/agents/` (Markdown and TOML respectively).

This doc captures the reusable method for adding or auditing a leaf role, using `code-reviewer` (unified read-only seat with Mode A SDD task review when selected, Mode B `audit` task-category execution, and Mode C PR review) as the reference example.

## Guidance

### 1. Role core (three artifacts)

| Artifact | Content |
|----------|---------|
| agents/<role>.md (role shell path pattern) (and host shell counterparts such as codex/agents/<role>.toml (Codex shell path pattern)) | Thin shell: least-privilege permission profile + role-binding stub pointing at the `mstar-roles` reference and its mandatory first steps |
| skills/mstar-roles/references/<role>.md (reference path pattern) | Identity, modes, load contract, NEVER section (shared family files like `skills/mstar-roles/references/fullstack-dev-shared.md` serve parameterized slots) |
| `skills/mstar-roles/SKILL.md` | Row in § Role Reference Mapping and in the role preset / topic-skill table |

### 2. Permission profile (least privilege)

- File edits: deny by default; allow only the role's declared output scope — for `code-reviewer` Mode A that is the SDD review report (`{SDD_DIR}/task-N-review.md`), and for Mode B audit slices the review report path under the review output root declared in the reference. Audit read-only roles never write product code.
- Shell commands: deny by default; allow read-only git inspection and exact-form read-only checks. **Prefix wildcards on bash allows admit mutating variants**: an allow ending in `*` for a package-audit or typecheck prefix also matches its `fix` subcommand or `--noEmit=false` overrides. Use exact forms for mutating-capable tools and put explicit deny rows before allows (for example denying branch deletion flags on `git branch`).
- Subagent dispatch: leaf roles never dispatch subagents. Fan-out belongs to the owning orchestration identity (`mgr` or `pm`); a role shell granting `task` or subagent tools turns a leaf into an accidental dispatcher.

### 3. Wiring checklist (every surface, or the role is half-wired)

1. skills/mstar-roles/references/<role>.md (reference path pattern) + `skills/mstar-roles/SKILL.md` mapping row and preset menu.
2. Role shells: agents/<role>.md (role shell path pattern) and codex/agents/<role>.toml (Codex shell path pattern) — keep them thin and consistent with the reference identity. Note there are 10 leaf shells; Layer 0 entries (`pm`, `pm-iteration`, `mgr`, `drt`, `orche`) live under `commands/` / `skills/` entry surfaces rather than the 10 leaf role shells.
3. Engine role data and validators: `ROLE_MAPPING` and `CANONICAL_ROLE_IDS` are defined in `packages/engine/src/kernel/contracts.ts`; `SHARED_FAMILIES` and `DEV_TRACK_PARAMS` are defined in `packages/engine/src/domains/lint/role-inventory.ts` (which re-exports `ROLE_MAPPING` and `CANONICAL_ROLE_IDS`), and `packages/engine/src/domains/lint/roles.ts` re-exports all of them. `validateRoleMapping` in `packages/engine/src/domains/lint/roles.ts` checks the mapping, shared-family single-reference rule and parameter tables against the on-disk skill layout and hub table. Cover changes with `packages/engine/test/roles.test.ts` — assert relationships against the derived inventory, never a hard-coded role count.
4. Role capability declarations (`skills/mstar-roles/references/capability-declarations.json`) when capabilities or skill presets change.
5. Host reference docs and routing surfaces that enumerate roles (`skills/mstar-host/references/`, `skills/mstar-harness-core/` routing tables, `README.md` and `README_CN.md` role tables in the same round, paired semantically).
6. a .changes/unreleased/ fragment file fragment naming every shipped package the change touches (engine data changes include `engine`).

### 4. Gotchas that still bite

- **Permission globs must cover the configured roots, not one hard-coded directory spelling.** Path placeholders like `{HARNESS_DIR}` / `{SDD_DIR}` / `{REVIEW_DIR}` can be configured via `.mstarc` or default layouts; a shell profile that only matches one literal prefix silently blocks the role's own report writes elsewhere.
- **Generated mirrors go stale silently.** Host packages generate gitignored mirrors of skills and agents at build time (e.g. the generated host harness-agents mirror directory, the generated host harness-skills mirror directory via `bundle-assets`). Editing canonical agents/<role>.md (role shell path pattern) or `skills/` without re-bundling leaves an installed plugin serving stale role text. Edit canonical sources only and regenerate before verifying packaged output.
- **Engine mapping order mirrors the SKILL.md mapping table.** Reviewers and `validateRoleMapping` compare hub rows with engine rows; keep them in the same order.
- **Host live agent lists refresh only on plugin reload.** A newly added role id is absent from a running host's live agent schema until reload; document the generic fallback and reload requirement rather than promising hot pickup.
- **L2 task review ≠ PM Acceptance ≠ verification.** `code-reviewer` supplies static review (Mode A SDD task review when selected, Mode B audit, Mode C PR review) and does not own runtime behavioral verification (`verifier`), PM Acceptance (the primary `pm`), or formal merge gates. Strict Review-Once (`skills/mstar-roles/references/code-reviewer.md`) forbids re-opening static review rounds on bot-fix deltas.

## Why This Matters

A named role makes dispatch identity, boundaries and load contracts a single-file source of truth instead of prose scattered across host fallbacks. The wiring list is the drift surface: missing one mapping table, generated mirror, or role shell silently degrades the role on that surface.

## When to Apply

- Adding a new leaf role to `mstar-roles` (check `ROLE_MAPPING` and `agents/` on disk for the current roster — today 10 canonical leaf roles, with only `fullstack-dev` and `fullstack-dev-2` sharing a reference file).
- Reviewing an existing role shell (exact-form allowlists, path globs, regenerated bundles, leaf anti-recursion).
- Routing a `Task category` to a named executor.

## Examples

`code-reviewer` (`skills/mstar-roles/references/code-reviewer.md`): one role with three explicit modes (L2 SDD task reviewer when selected; `audit` category executor; `pr` PR-review variant), thin shells in `agents/code-reviewer.md` and `codex/agents/code-reviewer.toml`, shared mapping in `ROLE_MAPPING` (`skills/mstar-roles/SKILL.md` § Role Reference Mapping), and `ROLE_MAPPING` parity checked by `packages/engine/src/domains/lint/roles.ts` with tests in `packages/engine/test/roles.test.ts`.
