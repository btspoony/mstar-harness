# ADR: Close Layer 3 boundaries for collaboration, PR loop, conventions, and CLI transport

Status: implemented — promotes `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, and `mstar-use-cli` to Layer 3 pure domain methods, aligns `assertIssueWriteSeat` with the Layer 0 lead boundary while keeping plan-scoped writes `project-manager`-only, and records why `mstar-branch-worktree` and `mstar-review-qc` remain Layer 2.
Date: 2026-12-21
Scope: `skills/mstar-collaboration`, `skills/mstar-pr-loop`, `skills/mstar-conventions`, `skills/mstar-use-cli`, `skills/mstar-prepare`, `skills/mstar-harness-core`, `skills/mgr`, `packages/engine/src/domains/issue`, `packages/commands/src/families/issue.ts`, `packages/commands/src/families/milestone.ts`, `docs/runtime-reference.md`.

## Problem

After decoupling `mstar-prepare` into a Layer 3 pure domain method, four remaining reusable methods and foundation references still declared core-first Layer 2 loading despite having no intrinsic dependency on a delivery plan lifecycle:

1. **False lifecycle coupling in collaboration, PR loops, paths, and CLI transport.** Callers running non-delivery `mgr` audits, standalone `orche` PR review loops, direct path resolution, or CLI diagnostics were forced to load `mstar-harness-core` first even when no `store.db`, delivery plan, or `Done` transition existed.
2. **Actor mismatch on repository-scoped issue writes.** `mstar-dispatch-gates` § Layer 0 allows persistent non-delivery `mgr` leads to capture confirmed audit or PR findings directly into the repository collaboration store, yet `assertIssueWriteSeat` previously restricted direct writes solely to `project-manager`.
3. **Unrecorded boundary for the remaining Layer 2 skills.** Without an explicit record of why `mstar-branch-worktree` and `mstar-review-qc` remain Layer 2, future cleanups risk conflating delivery safety red lines or Plan QC orchestration with reusable domain methods.

## Decision

The harness completes its four-layer skill OS boundary while keeping delivery safety red lines and plan-scoped write authority intact:

- **Promote four skills to Layer 3:** `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, and `mstar-use-cli` declare `Lifecycle-independent (Layer 3 pure domain method)` in their `## Load Order` / `## Load order` section and load on demand from any calling identity; `mstar-harness-core` is read only on demand for a lifecycle or authorization conflict.
  - `mstar-collaboration` frames `mstar plan issue-add` / `issue-close` and `Findings cleanup` as Layer 2 delivery-plan consumption while standalone repository issue, milestone, Linear-mirror, and remote-provider operations stay lifecycle-independent.
  - `mstar-pr-loop` keeps the review→fix loop lifecycle-independent (no `store.db`, plan, or `Done` required on an explicit user/`orche`/`mgr` run) while loading `pr-delivery.md`, `mstar-branch-worktree`, and `mstar-dispatch-gates` on demand when dispatching fixes, enforcing push cadence, or consuming recorded Layer 2 `pr_merge_policy: reviewed-auto` merge authorization.
  - `mstar-conventions` and `mstar-use-cli` serve as Layer 3 foundation methods for path/corpus resolution and CLI transport interpretation.
  - `mstar-prepare` keeps its Layer 3 body and updates its single-line `description:` frontmatter to reflect upstream Anchor Bundles (`orche`/`mgr`/`pm`/`pm-iteration`) and downstream PM plan-lock binding.
  - `mstar-harness-core` indexes all four promoted skills under the Layer 3 pure domain methods list and collapses duplicate `mstar-collaboration` index rows into one entry; `docs/runtime-reference.md` marks all four as Layer 3 (`Lifecycle-independent`).
- **Align repository-scoped issue write seats with Layer 0:** `assertIssueWriteSeat` accepts authorized lead seats (`project-manager` and `mgr`) for repository-scoped `mstar issue ...` and `mstar milestone assign` mutations, with no workflow session required. Leaf seats, `drt`, and `orche` remain refused. `issueWriteSeat(role)` (governing Layer 2 plan-scoped `mstar plan issue-add` and `mstar plan issue-close`) remains strictly `project-manager`-only.
- **Keep `mstar-branch-worktree` and `mstar-review-qc` in Layer 2:**
  - `mstar-branch-worktree` enforces delivery-branch isolation, checkout alignment, control/delivery/source safety red lines, and post-merge cleanup; those invariants belong to the delivery lifecycle boundary, not a standalone domain method.
  - `mstar-review-qc` orchestrates delivery Plan QC seats, residual cleanup, and QC-to-PM-Acceptance handoff. Promoting it to Layer 3 would blur its boundary with Layer 3 `mstar-audit` (the pure read-only review/audit method).

## Alternatives considered

- **Keep all four skills core-first Layer 2:** rejected because it forces unnecessary lifecycle boot overhead onto standalone collaboration, PR-review, path-resolution, and CLI lookups and obscures which skills actually own lifecycle gates.
- **Grant `mgr` access to `mstar plan issue-add` / `issue-close`.** Rejected because `mgr` is a non-delivery lead prohibited from editing development execution rows or plan sessions; widening `issueWriteSeat(role)` would violate Layer 0 separation of duties.
- **Promote `mstar-branch-worktree` or `mstar-review-qc` to Layer 3:** rejected because `mstar-branch-worktree` governs delivery-line safety red lines and `mstar-review-qc` duplicates `mstar-audit` if stripped of Plan QC orchestration.

## Consequences

- `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, and `mstar-use-cli` load cleanly without core-first boilerplate under any identity, while `lintLoadOrder` enforces the exact `Lifecycle-independent (Layer 3 pure domain method)` marker by layer rule rather than name exemptions.
- `mgr` sessions can capture confirmed multi-seat audit and PR-review findings directly with `--actor mgr` without borrowing `project-manager` identity, while plan-scoped writes, `Done`, and merge approval remain strictly confined to authorized delivery owners.
- `mstar-harness-core` and `docs/runtime-reference.md` present one consistent Layer 3 inventory, and `mstar-branch-worktree` / `mstar-review-qc` stay clearly bounded to Layer 2 delivery governance.
- Every modified skill stays within its existing `scripts/skill-budgets.manifest.json` ceiling without allowlist or budget widening.
