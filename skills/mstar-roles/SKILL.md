---
name: mstar-roles
description: "Role prompt hub and single role-selection authority: identity-first `references/<role>.md`, PM-activated skill presets, the none/named-preset/resume decision. Load when a session resolves to a Morning Star role."
---

## Load Order

This hub is the **single role-selection authority** for Morning Star roles (Spec A2): `mstar-harness-core` stays the lifecycle/authorization semantic authority and owns entry / Boot resolution, while this hub owns only which role and which preset the session loads.

Entry / Mode / View / Boot resolution happens upstream in **`mstar-harness-core/references/entry-contract.md`**; this section selects the resolved View's identity reference and preset only. A direct entry registered as a standalone task pack (`/amazing-wish`) may carry its View identity as metadata and run its task card without this hub; when the unit needs identity resolution, a preset or another role reference, it stops and hands off to the lead entry instead of loading this hub in-pack.

1. Read this `mstar-roles` skill; resolve role mapping and parameter tables below.
2. Read the corresponding `references/<role>.md` file — **identity-first**: mission, scope, and NEVER rules come before any skill list. Non-PM roles also read the linked minimal leaf boundary (`references/_shared/leaf-executor-core.md` — role-owned, always loads with the reference).
3. Apply the Assignment **`Skill presets:`** decision — explicit `none` ⇒ no optional topic preset (identity + assignment + role-owned methods only); omitted on a substantive implementation / QC round ⇒ the role's `standard` preset; explicit named preset ⇒ that role's supported members; omitted on a trivial route ⇒ identity only. **Role-owned** methods and assigned evidence obligations load regardless of preset. `none` never grants delegation and never waives gates. **Unknown preset** or missing required identity ⇒ return Needs Context / Blocked — never infer `project-manager`.
4. Whenever `mstar-harness-core` is loaded by that decision (PM required reads, `standard` routes, direct lifecycle-topic invocation) it remains the global entry (state machine, gates, routing); if any conflict appears, `mstar-harness-core` remains the authoritative source for lifecycle, gates, routing, and invariants.
5. Resume: retain loaded identity/contract only when the source hashes are unchanged; read changed / phase-required material; never reinterpret `none` as permission.
6. Expand placeholders from role parameters before execution.

Role files own their preset menus. The `project-manager` orchestrator has **required reading**, never preset-gated → `references/project-manager.md`.

## Role Reference Mapping

| Agent id | Reference file | Parameterized slots |
| --- | --- | --- |
| `project-manager` | `references/project-manager.md` | — |
| `product-manager` | `references/product-manager.md` | — |
| `prototyper` | `references/prototyper.md` | — |
| `verifier` | `references/verifier.md` | — |
| `architect` | `references/architect.md` | — |
| `code-reviewer` | `references/code-reviewer.md` | — |
| `fullstack-dev` | `references/fullstack-dev-shared.md` | `role_id`, `track` |
| `fullstack-dev-2` | `references/fullstack-dev-shared.md` | `role_id`, `track` |
| `frontend-dev` | `references/frontend-dev.md` | — |
| `qc-specialist` | `references/qc-specialist-shared.md` | `role_id`, `reviewer_index`, `focus`, `report_suffix` |
| `qc-specialist-2` | `references/qc-specialist-shared.md` | `role_id`, `reviewer_index`, `focus`, `report_suffix` |
| `qc-specialist-3` | `references/qc-specialist-shared.md` | `role_id`, `reviewer_index`, `focus`, `report_suffix` |
| `ops-engineer` | `references/ops-engineer.md` | — |
| `writing-specialist` | `references/writing-specialist.md` | — |
| `prompt-engineer` | `references/prompt-engineer.md` | — |

### Role → skill presets (PM-activated)

PM-owned activation; the omission / `none` / named-preset / resume / unknown-preset rule is defined once in **§ Load Order** above — this table only summarizes each role's preset menu (role refs own their named member lists). Role-owned files (e.g. `references/qc-specialist/`) are excluded from presets; they always load with the reference.

| Role | Preset menu |
| --- | --- |
| `project-manager` | `mstar-dispatch-gates`, `mstar-phase-gates`, `mstar-conventions`, `mstar-roles` ref; + `mstar-prepare` for development preparation or material revision; + `mstar-solution-options` on the owner-choice action; + `references/project-manager/acceptance.md` for PM Acceptance; + `references/project-manager/pr-delivery.md` + `references/project-manager/workflow-close.md` as the entry for PR delivery and close on any development route; + `mstar-review-qc` before QC; + `mstar-branch-worktree` / `mstar-artifacts` as the round requires; + `mstar-skill-authoring` for skill work; + `mstar-prose` when a round judges prose resolvability (on demand, never a default load); + `mstar-iteration` for iteration lifecycle (start/drive/close); + `mstar-pr-loop` for the explicitly requested PR quality-gate loop, or when iteration Phase 1 records `pr_merge_policy: reviewed-auto` as that iteration's merge-ready review path (never under `reviewed-bot`, where the attached bot produces the review); + `mstar-knowledge` for strategic alignment, project-knowledge bootstrap and the iteration-close crystallisation `mstar-iteration` pre-loads; + `mstar-use-cli` when the round runs or interprets CLI commands |
| `fullstack-dev*`, `frontend-dev` | `mstar-coding-behavior`, `mstar-dispatch-gates`, `mstar-branch-worktree` (if repo writes); `mstar-solution-options` on the owner-choice action; plan path symbols from `mstar-conventions` (minimal); `mstar-design-md` when implementing styled UI; `mstar-design-system` when the round converges an existing implementation onto a baseline; `mstar-verification` § Execution only for an assigned evidence-collection action; `mstar-use-cli` when the round runs or interprets CLI commands |
| `qc-specialist*` | Presets: `mstar-branch-worktree`, `mstar-artifacts` (review bundle paths), `mstar-coding-behavior` (its § Evidence keep/delete rule and comment-necessity discipline); `mstar-design-md` when reviewing UI; `mstar-design-system` when judging implementation-vs-baseline differences; `mstar-use-cli` when the round runs or interprets CLI commands. Role-owned (never gated): `references/qc-specialist/` workflow/checklist/template (+ lenses on demand) |
| `architect` | `mstar-phase-gates` (Prepare), `mstar-doc-corpus` (knowledge/specs shape), `mstar-artifacts` (plan artifacts); `mstar-solution-options` on the owner-choice action; `mstar-design-md` (creator + design intent); `mstar-knowledge` (STRATEGY.md creation/maintenance via bootstrap); `mstar-use-cli` when the round runs or interprets CLI commands |
| `product-manager` | `mstar-phase-gates` (Prepare), `mstar-doc-corpus` (knowledge/specs); `mstar-solution-options` on the owner-choice action; `mstar-design-md` (creator + design intent); `mstar-knowledge` (STRATEGY.md creation/maintenance via bootstrap) |
| `prototyper` | `mstar-design-system` (prototype handoff), `mstar-design-md` (UI), `mstar-branch-worktree` (writes), `mstar-conventions` (paths), `mstar-solution-options` (owner choice), `mstar-use-cli` (CLI) |
| `verifier` | Role-owned `mstar-verification` § Evaluation for functional and visual judgment; `mstar-design-md` (UI tokens), `mstar-use-cli` (supplied CLI evidence). Read-only, outside L2/L3 and PM sign-off |
| `code-reviewer` | `mstar-sdd` (task-review mode); `mstar-audit` (audit mode: full workflow); `mstar-coding-behavior` (its § Evidence keep/delete rule and comment-necessity discipline); `mstar-conventions` (paths); `mstar-use-cli` when the round runs or interprets CLI commands |
| `ops-engineer` | `mstar-coding-behavior`, `mstar-branch-worktree`; `mstar-verification` § Execution for an assigned collection action, including `mstar-e2e`; `mstar-solution-options` on the owner-choice action; `mstar-use-cli` when the round runs or interprets CLI commands |
| `writing-specialist` | `mstar-prose` when the deliverable's prose is judged against HEAD (on demand, never a default load); `mstar-conventions` (deliverable paths); `mstar-doc-corpus` (knowledge / specs shape), `mstar-artifacts` (plan trees); `mstar-skill-authoring` when the deliverable is a skill body; `mstar-use-cli` when the round runs or interprets CLI commands |
| `prompt-engineer` | The topic skills it touches when editing harness text, except the implementer-discipline skills it does not load (`mstar-coding-behavior`); `mstar-use-cli` when the round runs or interprets CLI commands |

Use skill names (not absolute filesystem paths) in role references. `mstar-feedback` is task-selected on the `feedback-export` request for the roles that execute bounded units — lead, product-manager, prototyper, architect, the dev family, ops, writing and prompt — and never for the read-only review, QC and verifier seats. Producers load `references/evidence-collection.md` only on the `evidence-collection` action; the verifier's `references/verifier-methods.md` is identity-owned and remains available under `none`.

Role `references/*.md` files include explicit **`NEVER`** sections (anti-recursion, tool misuse, Git discipline). Treat those bullets as **hard gates** alongside `mstar-harness-core`; do not treat them as optional style tips.

## Parameter Table (SSOT)

### Dev track (`fullstack-dev` family)

| role_id | track | Meaning |
| --- | --- | --- |
| `fullstack-dev` | `primary` | Backend-led primary implementation track |
| `fullstack-dev-2` | `parallel_secondary` | Second implementation track for parallel independent modules |

### QC reviewer (`qc-specialist*` family)

**Job:** Independent **code review** on the plan branch diff (logic, security, contracts, maintainability, reliability). **Not** test execution — implementer/ops provide runtime evidence; PM owns L4 acceptance and its narrow check exception. See `mstar-review-qc/references/review-responsibility-boundaries.md`.

**Default (SDD):** one integrated-deliverable seat, `qc-specialist` → `{SDD_DIR}/review/qc1.md`; a declared risk adds its lens seat (`security` / `permission` / `destructive-action` / `compliance` / `authorization` / `data-migration` → 2, `concurrency` → 3, `public-api-compatibility` / `cross-domain` → 1); tri is an explicit `--tri "<owner>: <reason>"` override → `qc1.md`…`qc3.md` when **`Execution mode: sdd`**.

**Exception (`inline` / hotfix):** single-seat → `{SDD_DIR}/review/qc.md` (`QC mode: single`).

| role_id | reviewer_index | focus | report_suffix |
| --- | --- | --- | --- |
| `qc-specialist` | `1` | Architecture coherence and maintainability risk | `qc1` → `{SDD_DIR}/review/qc1.md` |
| `qc-specialist-2` | `2` | Security and correctness risk | `qc2` → `{SDD_DIR}/review/qc2.md` |
| `qc-specialist-3` | `3` | Performance and reliability risk | `qc3` → `{SDD_DIR}/review/qc3.md` |

PM consolidated (every selection): `{SDD_DIR}/review/qc-consolidated.md` (same folder; no `<plan-id>` basename prefix) + durable main-plan summary. Naming SSOT: `mstar-artifacts/references/plan-files-and-reports.md`.

> **Engine check:** run `mstar roles validate` (engine `validateRoleMapping`, `lintLoadOrder`) to validate the mapping and parameter tables above against the on-disk `references/*.md` layout (shared families included) and lint load-order declarations: `mstar-*` topics declare core-first with only exact-identity exemptions; this hub's bootstrap declares the § Load Order decision matrix. On `fail`, do not proceed — fix and re-run. Contract → `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts.

## Maintenance Rules

- Edit behavior in `references/*.md` and family parameters here.
- Keep shared-family roles (`fullstack-dev*`, `qc-specialist*`) on one shared reference file.
- Role references stay **identity-first**: mission / responsibilities / NEVER rules before any skill list; topic-skill loads live only in the **Skill Preset (PM-Activated)** section.
- Keep role mappings, engine capabilities, generated declarations and host shells in sync.

## Workflow

Follow **§ Load Order** above; it is the single procedure for identity, preset and resume selection.

## Evidence

Correct structural evidence = `mstar roles validate` reports zero mapping and load-order violations: lifecycle topics declare core-first, and the hub declares identity-first / none / standard / role-owned methods / unknown-preset decisions. Reference files match the mapping; shared families use one reference. This validation does not establish model compliance or waive lifecycle authority.

## References

- Role bodies → `references/<role>.md`: open when this session resolves to a Morning Star role; QC methods → `references/qc-specialist/`; PM Acceptance → `references/project-manager/acceptance.md`
- 全局角色 → `mstar-harness-core` 加载矩阵与专题 skill 索引
- Explicit independent E2E/browser/device requests → `mstar-e2e` (PM orchestrates; `ops-engineer` executes; development acceptance does not trigger it).
