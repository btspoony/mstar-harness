# ADR: The document catalog is execution state; remote collaboration owns issues, milestones and project identity only
Status: implemented — the catalog tables are authoritative in the execution store in every mode, registration is one execution transaction, and `remote` project writes no longer carry document rows.
Date: 2026-12-02
Scope: catalog home, project identity, execution-verb dependency on the collaboration database, and registration commit shape.

## Problem

The [collaboration authority split](2026-11-21-collaboration-state-authority.md) left the document catalog (`iteration`, `plan`, `document` and `project` entities, their links and the catalog operation journal) inside the per-repository `collaboration.db`. Every execution verb that needed a catalog fact therefore read across two files, and registering a workflow or an iteration wrote both: workflow rows in `store.db`, the catalog delta in `collaboration.db`. Under `remote` the catalog had no writable authority at all, because the provider journal owned it.

Three defects followed, and each was caused by the home rather than by the code that tripped over it:

- `plan prepare --execution` refused `collaboration.mode-unavailable` under `remote`, because freezing a pin opened the collaboration lane. A plan is execution state; preparing one has no business depending on a provider project.
- `execution-register` under `remote` created a `project-replace` provider intent whenever an earlier release had prepared a reservation, and catalog `register`/`update`/`link` published document rows into the provider journal. A document registration is not a collaboration write.
- Holding the two halves of one logical write in two files needed a reservation ledger, a split journal, a prior-release resume path and `operation-partial` states that can occur only when one write spans two transactions.

A fourth fact forced the boundary to be drawn carefully: collaboration write transactions (`issue move`, milestone writes, `bindProject`) check that the project exists. If project rows left the collaboration database, those checks would read `store.db` from inside a collaboration `BEGIN IMMEDIATE` — the cross-file transaction this codebase refuses everywhere else.

## Decision

**The document catalog is execution state in `store.db` in every mode.** `catalog_entities`, `catalog_links` and `catalog_operations` are the only catalog authority; `store_meta.catalog_revision` is the counter. The catalog kinds are `iteration`, `plan` and `document`.

| Data | Domain | Authority |
| --- | --- | --- |
| Issues with their history, milestones, project identity (`projects`, `project_bindings`, `remote_bindings`) | Collaboration | `collaboration.db` under `local`/`mirror`; the bound provider project under `remote` |
| Workflows, plan rows, iterations, sessions, leases, worktrees, coordinator bindings, projections, **the document catalog** | Execution | `store.db` in every mode |

Rules that follow:

1. **Ordinary execution verbs open `store.db` only.** `plan prepare|progress|complete|bind|show`, `workflow|iteration register`, `session *`, `worktree *` and the non-project `catalog` verbs never open `collaboration.db`. The catalog facts a `plan prepare` freezes are read inside its own execution transaction. Three kinds of operation do open the lane on purpose: a project-endpoint lookup (`catalog link` resolving a project, read-only), the cross-domain composites that write issues (`residual-add`, `residual-close`, `issue-move`), and `store upgrade`, whose catalog relocation holds the lane across the execution stage and the switch — that verb requires the lane and refuses without it rather than succeeding alone.
2. **Project identity stays in collaboration** as the `projects` table. Collaboration-side existence checks stay same-file inside their write transactions. The execution side reads a project only through the read-only `projectExists` lookup, used by `catalog link` when an endpoint is a project — the one catalog verb that opens the collaboration lane, and only to read. A project endpoint is stored in execution `catalog_links` as a logical id.
3. **Project identity has its own verbs.** `mstar project register` and `mstar project update` are collaboration writes. `catalog register --kind project` and `catalog update` on a project refuse `catalog.invalid-entity` and name the project verb; `catalog list|show` expose `iteration|plan|document` only.
4. **Registration is one execution transaction.** Workflow rows, the catalog delta, `catalog_execution_bindings`, the `execution_inputs` pin and the receipt commit or roll back together. Outcomes are applied, `execution.operation-conflict` (same id, different request) or `catalog.revision-conflict` (stale expectation). There is no registration composite, no registration reservation, no split journal and no prior-release resume — in any mode.
5. **A catalog write bumps `store_meta.catalog_revision` only.** The execution root revision is deliberately not moved, so no coordinator's `--expect` token is invalidated by a document registration. `CatalogReceipt` and `CatalogPage` carry `catalogRevision`; the former `storeRevision` member named the collaboration counter and is removed.
6. **Under `remote`, collaboration owns issues, milestones and project identity only.** A `project-replace` write whose subject carries `catalogEntities` or `catalogLinks` refuses `remote.input-invalid` and freezes nothing. Stored requests, receipts and observations written by an earlier release still parse, because they are evidence of an effect that already happened.

**Existing catalog rows move once, through `store upgrade`.** A lane that still holds catalog tables is advanced only by the relocation step inside `mstar store upgrade`: a read-only preflight classifies the receipt and refuses on any open precondition; the write phase holds the collaboration lane across the execution stage and the v8 switch; the receipt (`catalog_relocation`) makes every crash window resumable by re-running the verb. The switch also writes a shared standalone `upgrade:catalog-archive:<storeId>:<epoch>` receipt containing the normalized rows and digest, so each later checkout with an empty execution catalog can import the same evidence once and rewrite its own pins; the archive is never a runtime catalog and populated destinations are never merged. Archive lookup follows recorded restore lineage back to the original identity, so restoring the lane does not hide the evidence from existing or later checkouts. A direct collaboration upgrade refuses on a catalog-bearing lane (`store.upgrade-state-changed`), because a persisted receipt is evidence, not a held lock. Two catalogs are never merged: a non-empty execution catalog beside an absent receipt refuses. The previous release's fenced layout is a supported source only when its `collaboration_cutover` fence records a source schema below v24; a current-generation fence cannot explain missing catalog or project milestone/roadmap tables. Partial catalog absence or mixed milestone/roadmap presence is corruption. Once a migration journal row is committed, it is authoritative before the frozen delta's old catalog locations are validated, so later legitimate document moves cannot turn an activation replay into a pending delta.

**Legacy composites are released, not resumed.** The composite ledger admits only issue-writing kinds (`residual-add`, `residual-close`, `issue-move`). A registration or minimal-import composite an earlier release left `prepared` is a live reservation: the upgrade refuses `store.upgrade-composite-open` until `mstar store composite-abandon` releases each row under one held collaboration lane, reading its effects and never abandoning a confirmed one. Terminal legacy rows are archived verbatim by the migration.

**Legacy journal rows keep their settlement.** `catalog reconcile` and `catalog purge-registration` remain only to settle `catalog_operations` rows an earlier release left `prepared` or `execution-written`; registration itself writes no journal row.

This amends the [collaboration authority decision](2026-11-21-collaboration-state-authority.md) in place: that record's other decisions stand.

## Alternatives considered

- **Keep the catalog in `collaboration.db` and disclose absence under `remote`.** This fixes the `prepare` symptom and leaves the disease: every execution read of a catalog fact is cross-file, registration stays a composite under `local`/`mirror`, and the catalog stays write-only under `remote`. Rejected.
- **Move all four kinds, including `project`, into `store.db`.** Collaboration write transactions would then check project existence across files inside `BEGIN IMMEDIATE`. Rejected; that is the one shape the split exists to prevent.
- **Keep the composite frame and point both halves at `store.db`.** Two transactions on one file for one logical write, plus a reservation row, a journal and `operation-partial` states that can no longer occur. Rejected.
- **Relocate through a new reviewed `store catalog migrate` verb family** (manifest, apply, activate, attestation). The destination is empty by precondition, so the full cutover ceremony buys nothing. Rejected as over-designed; the verified backup pair is the rollback.
- **No migration; operators re-import the catalog.** Loses pins, bindings and links for every existing checkout. Rejected.
- **Bump the execution root revision with every catalog write.** Every document registration would invalidate every coordinator token and plan CAS. Rejected.
- **Let registration keep a reservation and resume path for rows an earlier release prepared.** It would keep a composite alive for data no verb can create, and the resumed half is a provider intent for a document write. Rejected; a live reservation is released through `store composite-abandon` before the upgrade, never resumed.

## Consequences

- **Execution is independent of collaboration.** `plan prepare --execution`, `workflow register`, `iteration register`, `plan show`, the `session *` and `worktree *` verbs and every non-project catalog verb succeed with no `collaboration.db` present. The exceptions are deliberate and named in rule 1: project-endpoint lookups, the issue-writing composites and `store upgrade`'s relocation open the lane by design. `catalog list|show` also read a `staged` execution store and disclose `authorityState`; `register|update|link` keep refusing `store.not-active` there.
- **The project boundary costs two read-only lookups.** `catalog link` to a project and the `projects` root of a completeness read open the collaboration lane to read; an absent lane is `collaboration.not-initialized` and an unknown project `catalog.link-refused`, with nothing written. Projects have no delete verb, so a logical id cannot dangle by an ordinary operation.
- **`storeRevision` leaving catalog receipts is breaking.** `catalogRevision` is the replacement and the counter callers compare.
- **A relocated journal receipt is rebuilt from its own facts.** `replayOperation` answers `catalogRevision` from the row's `after_versions_json`, never from the retired `result_json.storeRevision`; a row without a numeric catalog revision is `store.corrupt`.
- **`store migrate --apply` orders two authorities.** The lane records issues and an `applied` marker carrying the frozen catalog delta; one execution transaction applies exactly that recorded delta under a `migration:<manifestHash>` journal row. A re-run finds the marker by hash before recomputing anything, so a catalog change between a crash and the re-run cannot redefine the import. A staged execution store defers the delta to `store activate`.
- **Backup and restore speak the same home.** Execution images count the three catalog tables and restore verifies them; a collaboration-only image from before the move that carries catalog rows or journal refuses `collaboration.restore-legacy-catalog`, and the recovery is to restore the pair and run `store upgrade`.
- **A combined-store cutover no longer stages catalog rows.** The catalog stays in the source execution store and becomes authoritative there; a manifest staged by an earlier release is refused by its counts.
- **A few earlier-release surfaces survive as read-only evidence.** Legacy composite rows are archived and exported with the execution store; a stored remote request or receipt that carries catalog arrays still parses. Nothing writes those shapes, and no runtime path serves them as a contract.
- **The remaining composites are the ones that must exist.** `residual-add`, `residual-close` and each `issue-move` phase write issues, which is collaboration; they keep their durable intent and separately confirmed effect under the [collaboration authority decision](2026-11-21-collaboration-state-authority.md).
- **`catalog reconcile` and `catalog purge-registration` are removable** once no earlier-release journal row can exist.
