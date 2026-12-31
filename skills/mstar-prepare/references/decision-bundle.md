# Decision bundle contract

`goal-contract.md` frontmatter is the single source of truth (SSOT) for authored Owner questions. The workbench and CLI project that source; chat mirrors the projection. Applies to `notes` and `evidence` bundles (`mstar view` discovers `evidence:<run>` and `evidence:<run>/<plan>`); `iterations` and standalone dated notes are read-only for receipts.

## Contract 1: Frontmatter schema

```yaml
---
revision: r2
prototype_revision: p2
confirmation_status: owner-confirmed
decisions:
  - key: interaction-model
    kind: choice                 # choice | lock
    title: Interaction model
    prompt: Which interaction model should the implementation use?
    rationale: The two models differ in recovery cost.  # optional
    status: open                 # optional; terminal values skip extraction
    revision: r2                 # optional per-item target revision
    options:
      - id: compare
        label: Side-by-side comparison
        recommended: true
      - id: staged
        label: Staged review
        recommended: false
  - key: storage-boundary
    kind: lock
    title: Storage boundary
    prompt: Keep execution state out of the review store?
    options: []                  # locks have no options
---
```

`key` is stable within the bundle; `title` defaults to `key`, `prompt` to an empty string, and `confirmation_status` never substitutes for a decision receipt. Use `kind: choice` with at least one option, or `kind: lock` for a direction/request-revision note. Canonical options are `{ id, label, recommended }` objects.

Plain string arrays are accepted: each label gets a deterministic slug `id` (trimmed, lowercased, non-alphanumeric runs become `-`; an empty slug becomes `option-<1-based index>`) and `recommended: false`. An object without `id` derives the same slug from `label`; an object without `label` falls back to its `id`. Duplicate resolved ids receive `-2`, `-3`, … suffixes in source order. Non-empty `rationale` is projected with the decision.

An authored item whose `status` is `resolved`, `decided`, `closed`, or `archived` (case-insensitive) is not extracted as pending. Other statuses, including `open`, remain pending.

Choice items without a usable option are omitted; locks do not need options.

Per-item revision precedence is `target_revision` > `revision` > package `targetRevision`. The package target is `<revision>+<prototype_revision>` when a prototype revision exists, otherwise `<revision>` (default `r1`; an undeclared prototype revision is inferred from the highest `pN`). The built-in `approve` card uses the package target and appears until the contract is confirmed at the current prototype revision or `status: locked`. Open evidence Steering Memos also appear as pending decisions. Include these projected cards when mirroring the CLI.

## Contract 2: SSOT alignment

1. Write or revise frontmatter `decisions[]` first.
2. Run `mstar view decisions --pending --bundle <id>`.
3. Ask in chat exactly the returned pending items, preserving each `decisionKey`, `targetRevision`, kind, prompt, rationale, and options. Ask no separate question only in chat, and leave no stale or already-decided question in frontmatter.

A receipt consumes only the exact `decisionKey` + `targetRevision` it names. Read receipts with `mstar view decisions --bundle <id>` (`records[].decisionId` / `receiptId`); do not infer confirmation from chat, silence, or an older revision.

## Contract 3: Cross-round Clean Cut

Before Round N+1, read `mstar view decisions --bundle <id>` and reconcile Round N receipts against the pending set:

1. For each decided Round N item, set `status: resolved`, or move the item and its outcome into the body under `## Settled Decisions` and remove it from pending `decisions[]`.
2. Remove abandoned questions. Add only genuinely new Round N+1 questions.
3. Bump `revision`; when the prototype changes, bump `prototype_revision` to the reviewed `pN`. Keep the declared prototype revision aligned with the retained prototype so an older approval cannot confirm a newer one.
4. Re-check `mstar view decisions --pending --bundle <id>`; it must contain only Round N+1 questions and any current package approval card. Chat mirrors that exact set.

## Receipts and cross-round supersession

Pending items expose `supersedesDecisionId` and `priorRevision` when an earlier-round active receipt has the same key. Discover the id with `mstar view decisions --pending --bundle <id>`, then pass it to `mstar view decide` as `--supersedes <decisionId>` (API field `supersedesDecisionId` maps to receipt `supersedes`). Use the canonical `decisionId` (`dec-…`), not `receiptId` (`OD-…`), and the current pending `targetRevision` as `--revision`. Refusals point back to `--pending`; never guess or reuse a stale id.

Each new receipt supersedes the named prior receipt without rewriting history. Active records are those not named by another record's `supersedes`; changing a revision alone does not supersede an older-round same-key receipt. `mstar view decide` refuses leaf seats (`view.leaf-seat-forbidden`); on `steering:<memo-id>` it maps `--action fix-reverify` → `fixed-and-reverified`, `owner-waive` (requiring non-empty `--note`) → `owner-waived`, `reopen-plan` → `plan-reopened`, atomically syncing `resolveSteeringMemo` (receipt rolls back on failure).
Other receipts do not edit frontmatter or grant execution authority: apply Contract 3's Clean Cut through the owning workflow.
