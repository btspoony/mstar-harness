# `iteration-drive` command entry

Shared invariants remain in `command-shared-invariants.md`; phase procedures remain in their owning references.

### Arguments and completion

Accepts no arguments: reject a nonempty invocation before boot and name the supported no-argument form. A leaf executor that receives this command refuses it on role grounds (`mstar-dispatch-gates`) and never promotes itself to PM.

Drive the selected iteration to completion with one primary coordinator. Not Done until whole-chain proof and Workflow Close Out; iteration-close, an open layer PR, a merge-ready exit or a single merge is not delivery.

### Execution

Follow `mstar-iteration` § Phase route map / Phase transition gates: execute (including layer publication) → iteration-close → whole-chain proof → Workflow Close Out, loading only the current action's detail and printing its required headers. Optional PR helper discovery → `mstar-iteration/references/pr-helper-discovery.md`; non-`mstar-*` helpers stay out of the `mstar-*` load order. Continuous execution → `mstar-iteration` §2.6.

When every row is Done and the compass `PR stack` record shows a reviewed range that is not published, load the delivery-only recovery in `mstar-iteration/references/phase-2-worktree-lease.md` §2.0「Resume with every row Done」for that range.

Merge is authorized by the compass `pr_merge_policy`, never by flow completeness. `reviewed-auto` requires a settled, posted `ship it` report for the current head and, when an external bot is attached, that bot's own passing verdict on the same head; neither substitutes for the other. `reviewed-bot` starts no local loop and uses the attached bot's newest passing review on the current head. `owner-gated` requires the human owner's explicit approval for the current head. The exact predicate, waiver and unresolved-thread gate live in `mstar-roles/references/project-manager/pr-delivery.md`.

### Report

Iteration id, plans completed, compound summary, layer PRs and per-layer merge-ready evidence, recorded `pr_merge_policy`, the merge-authorization evidence, unresolved-conversation thread enumeration and any two confirmations, and Workflow Close Out evidence (`completed` + `ended_at`, root unregister, projections consistent).
