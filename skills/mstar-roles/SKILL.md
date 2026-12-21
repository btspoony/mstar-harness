---
name: mstar-roles
description: "Role prompt hub and single role-selection authority: identity-first `references/<role>.md`, PM-activated skill presets, the none/named-preset/resume decision. Load when a session resolves to a Morning Star role."
---

## Load Order

Single role-selection authority (Spec A2); entry/Boot resolution stays in **`mstar-harness-core/references/entry-contract.md`**. Standalone task packs run without this hub unless they need identity/preset resolution.

1. Read this hub and resolve the mapping and parameter tables below.
2. Read `references/<role>.md` — **identity-first** (mission, scope, NEVER rules before skill lists). Non-PM roles also load `references/_shared/leaf-executor-core.md` (**role-owned**).
3. Apply Assignment **`Skill presets:`** — explicit `none` ⇒ identity + assignment + role-owned methods only; omitted on a substantive round ⇒ `standard` preset; named preset ⇒ listed members; omitted on a trivial route ⇒ identity only. **Role-owned** methods and evidence obligations always load; `none` grants no delegation and waives no gates. **Unknown preset** or missing identity ⇒ Needs Context / Blocked (never infer `project-manager`).
4. When `mstar-harness-core` is loaded, it stays the global lifecycle/authorization authority and wins on conflict.
5. Resume: reuse loaded identity/contract only when source hashes match; read changed/phase-required material. Expand role parameters before executing.

`project-manager` uses required reading (never preset-gated) → `references/project-manager.md`.

## Role Reference Mapping

| Agent id | Reference file | Parameterized slots |
| --- | --- | --- |
| `project-manager` | `references/project-manager.md` | — |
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

Summary only — each role reference owns its named member list and triggers (selection rules → § Load Order). Role-owned files (e.g. `references/qc-specialist/`) always load.

| Role | Preset menu |
| --- | --- |
| `project-manager` | `mstar-dispatch-gates`, `mstar-phase-gates`, `mstar-conventions`, `mstar-prepare`, `mstar-solution-options`, `mstar-review-qc`, `mstar-branch-worktree`, `mstar-artifacts`, `mstar-skill-authoring`, `mstar-prose` (on demand), `mstar-iteration`, `mstar-pr-loop` (explicit / `reviewed-auto`), `mstar-knowledge`, `mstar-use-cli`; + `references/project-manager/acceptance.md`, `references/project-manager/pr-delivery.md`, `references/project-manager/workflow-close.md` |
| `fullstack-dev*`, `frontend-dev` | `mstar-coding-behavior`, `mstar-dispatch-gates`, `mstar-branch-worktree`, `mstar-solution-options`, `mstar-conventions`, `mstar-design-md`, `mstar-design-system`, `mstar-verification`, `mstar-use-cli` |
| `qc-specialist*` | `mstar-branch-worktree`, `mstar-artifacts`, `mstar-coding-behavior`, `mstar-design-md`, `mstar-design-system`, `mstar-use-cli` (role-owned: `references/qc-specialist/`) |
| `architect` | `mstar-phase-gates`, `mstar-doc-corpus`, `mstar-artifacts`, `mstar-solution-options`, `mstar-design-md`, `mstar-knowledge`, `mstar-use-cli` |
| `prototyper` | `mstar-design-system`, `mstar-design-md`, `mstar-branch-worktree`, `mstar-conventions`, `mstar-solution-options`, `mstar-use-cli` |
| `verifier` | Role-owned `references/verifier-methods.md`; presets: `mstar-verification`, `mstar-design-md`, `mstar-use-cli` (read-only) |
| `code-reviewer` | `mstar-sdd`, `mstar-audit`, `mstar-coding-behavior`, `mstar-conventions`, `mstar-use-cli` |
| `ops-engineer` | `mstar-coding-behavior`, `mstar-branch-worktree`, `mstar-verification`, `mstar-e2e`, `mstar-solution-options`, `mstar-use-cli` |
| `writing-specialist` | `mstar-prose` (on demand), `mstar-conventions`, `mstar-doc-corpus`, `mstar-artifacts`, `mstar-skill-authoring`, `mstar-use-cli` |
| `prompt-engineer` | Touched topic skills (not `mstar-coding-behavior`), `mstar-use-cli` |

`mstar-feedback` activates on `feedback-export` for executing seats only (never read-only review/QC/verifier). Producers load `references/evidence-collection.md` only for `evidence-collection`. Prose rounds: `mstar roles direct --request-kind prose` (`writing-specialist`) or `--role code-reviewer --trigger prose`. Use skill names, not filesystem paths. Role `NEVER` bullets are hard gates alongside `mstar-harness-core`.

## Parameter Table (SSOT)

### Dev track (`fullstack-dev` family)

| role_id | track | Meaning |
| --- | --- | --- |
| `fullstack-dev` | `primary` | Backend-led primary implementation track |
| `fullstack-dev-2` | `parallel_secondary` | Second implementation track for parallel independent modules |

### QC reviewer (`qc-specialist*` family)

Independent code review on the diff (not test execution → `mstar-review-qc/references/review-responsibility-boundaries.md`). `mstar review seats` selects seats (`--pr-bot`: 0 local seats when `risks: []`, 1–2 on declared risks; otherwise default `qc-specialist` → `{SDD_DIR}/review/qc1.md`; `--dual "<owner>: <reason>"` forces dual; `inline`/hotfix → single `qc.md`). Consolidated → `{SDD_DIR}/review/qc-consolidated.md` (`mstar-artifacts/references/plan-files-and-reports.md`).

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

- Open `references/<role>.md` when resolving a Morning Star role; `references/qc-specialist/` when reviewing QC; `references/project-manager/acceptance.md` when running PM Acceptance
- Global index → `mstar-harness-core`; explicit independent E2E → `mstar-e2e`
