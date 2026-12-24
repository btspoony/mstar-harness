---
name: mstar-roles
description: "Role prompt hub and single role-selection authority: identity-first `references/<role>.md`, PM-activated skill presets, the none/named-preset/resume decision. Load when a session resolves to a Morning Star role."
---

## Load Order

Single role-selection authority (Spec A2); entry/Boot resolution stays in **`mstar-harness-core/references/entry-contract.md`**. Standalone task packs run without this hub unless they need identity/preset resolution.

1. Read this hub and resolve the mapping and parameter tables below.
2. Read `references/<role>.md` — **identity-first** (mission, scope, NEVER rules before skill lists). Leaf roles also load `references/_shared/leaf-executor-core.md` (**role-owned**).
3. Apply Assignment **`Skill presets:`** — explicit `none` ⇒ identity + assignment + role-owned methods only; omitted on a substantive round ⇒ `standard` preset; named preset ⇒ listed members; omitted on a trivial route ⇒ identity only. **Role-owned** methods and evidence obligations always load; `none` grants no delegation and waives no gates. **Unknown preset** or missing identity ⇒ Needs Context / Blocked (never infer a lead identity).
4. When `mstar-harness-core` is loaded, it stays the global lifecycle/authorization authority and wins on conflict.
5. Resume: reuse loaded identity/contract only when source hashes match; read changed/phase-required material. Expand role parameters before executing.

## Role Reference Mapping

| Agent id | Reference file | Parameterized slots |
| --- | --- | --- |
| `prototyper` | `references/prototyper.md` | — |
| `verifier` | `references/verifier.md` | — |
| `architect` | `references/architect.md` | — |
| `code-reviewer` | `references/code-reviewer.md` | — |
| `fullstack-dev` | `references/fullstack-dev-shared.md` | `role_id`, `track` |
| `fullstack-dev-2` | `references/fullstack-dev-shared.md` | `role_id`, `track` |
| `frontend-dev` | `references/frontend-dev.md` | — |
| `qc-specialist` | `references/qc-specialist-shared.md` | `role_id`, `reviewer_index`, `focus`, `report_suffix` |
| `qc-specialist-2` | `references/qc-specialist-shared.md` | `role_id`, `reviewer_index`, `focus`, `report_suffix` |
| `ops-engineer` | `references/ops-engineer.md` | — |
| `writing-specialist` | `references/writing-specialist.md` | — |
| `prompt-engineer` | `references/prompt-engineer.md` | — |

### Role → skill presets (PM-activated)

Summary only — each role reference owns its named member list and triggers (selection rules → § Load Order; machine-readable inventory → `references/capability-declarations.json`). Role-owned files (e.g. `references/qc-specialist/`) always load. Standard-preset startup targets (`mstar-harness-core`, `mstar-dispatch-gates`, `mstar-host`) apply to all 12 roles and are excluded under `direct`.

| Role | Preset menu |
| --- | --- |
| `fullstack-dev*`, `frontend-dev` | `mstar-coding-behavior`, `mstar-conventions`, `mstar-branch-worktree`, `mstar-phase-gates`, `mstar-design-md`, `mstar-design-system`, `mstar-verification`, `mstar-solution-options`, `mstar-use-cli` |
| `qc-specialist*` | `mstar-branch-worktree`, `mstar-artifacts`, `mstar-coding-behavior`, `mstar-conventions`, `mstar-design-md`, `mstar-design-system`, `mstar-use-cli` (role-owned: `references/qc-specialist/`) |
| `architect` | `mstar-phase-gates`, `mstar-conventions`, `mstar-doc-corpus`, `mstar-artifacts`, `mstar-branch-worktree`, `mstar-design-md`, `mstar-solution-options`, `mstar-use-cli` |
| `prototyper` | `mstar-design-system`, `mstar-design-md`, `mstar-branch-worktree`, `mstar-conventions`, `mstar-solution-options`, `mstar-use-cli` |
| `verifier` | Role-owned `references/verifier-methods.md`; presets: `mstar-verification`, `mstar-design-md`, `mstar-use-cli` (read-only) |
| `code-reviewer` | `mstar-sdd`, `mstar-audit`, `mstar-coding-behavior`, `mstar-conventions`, `mstar-prose`, `mstar-branch-worktree`, `mstar-use-cli` |
| `ops-engineer` | `mstar-coding-behavior`, `mstar-conventions`, `mstar-branch-worktree`, `mstar-phase-gates`, `mstar-verification`, `mstar-e2e`, `mstar-solution-options`, `mstar-use-cli` |
| `writing-specialist` | `mstar-prose` (on demand), `mstar-conventions`, `mstar-doc-corpus`, `mstar-artifacts`, `mstar-skill-authoring`, `mstar-use-cli` |
| `prompt-engineer` | `mstar-phase-gates`, `mstar-conventions`, `mstar-artifacts`, `mstar-branch-worktree`, `mstar-review-qc`, `mstar-skill-authoring`, `mstar-use-cli` (not `mstar-coding-behavior`) |

Layer 0 identities (`orche`/`mgr`/`pm`/`drt`) enter through their own skills (`orche`, `mgr`, `pm`/`pm-iteration`, `drt`) and `mstar-harness-core/references/entry-contract.md`; this hub maps only the 12 leaf roles.

`mstar-feedback` activates on `feedback-export` for executing seats only (never read-only review/QC/verifier). Producers load `references/evidence-collection.md` only for `evidence-collection`. Prose rounds: `mstar roles direct --request-kind prose` (`writing-specialist`) or `--role code-reviewer --trigger prose`. Use skill names, not filesystem paths. Role `NEVER` bullets are hard gates alongside `mstar-harness-core`.

## Parameter Table (SSOT)

### Dev track (`fullstack-dev` family)

| role_id | track | Meaning |
| --- | --- | --- |
| `fullstack-dev` | `primary` | Backend-led primary implementation track |
| `fullstack-dev-2` | `parallel_secondary` | Second implementation track for parallel independent modules |

### QC reviewer (`qc-specialist*` family)

Independent code review on the diff (not test execution → `mstar-review-qc/references/review-responsibility-boundaries.md`). Seat selection (`mstar review seats`) and consolidated output → `mstar-review-qc`; report naming → `mstar-artifacts/references/plan-files-and-reports.md`.

| role_id | reviewer_index | focus | report_suffix |
| --- | --- | --- | --- |
| `qc-specialist` | `1` | Architecture, contracts, and maintainability risk | `qc1` → `{SDD_DIR}/review/qc1.md` |
| `qc-specialist-2` | `2` | Security, correctness, concurrency, and reliability risk | `qc2` → `{SDD_DIR}/review/qc2.md` |

> **Engine check:** run `mstar roles validate` (`validateRoleMapping`, `lintLoadOrder`) to validate mappings, parameter tables and load-order declarations. On `fail`, fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Maintenance Rules

Edit behavior in `references/*.md` and family params here; keep shared families on one file, references identity-first, and generated/host shells in sync.

## Workflow

Follow **§ Load Order**.

## Evidence

`mstar roles validate` reports zero mapping and load-order violations (does not prove model compliance or waive lifecycle authority).

## References

- Open `references/<role>.md` when resolving a Morning Star role; `references/qc-specialist/` when reviewing QC
- Global index → `mstar-harness-core`; explicit independent E2E → `mstar-e2e`
