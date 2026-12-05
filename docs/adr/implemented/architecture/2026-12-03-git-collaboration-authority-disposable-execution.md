# ADR: Git and collaboration own long-term authority; execution is disposable

Status: implemented — Git and collaboration carry long-term authority, execution is a disposable working set, and the catalog, the execution-store upgrade and cross-clone execution transport are gone.
Date: 2026-12-03
Supersedes: 2026-12-02-catalog-home-and-remote-scope.md

## Problem

The product treated three different kinds of state as authority:

- Git-tracked knowledge, specs and ADRs;
- collaboration issues, milestones and project identity;
- the control checkout's local execution store, including plans, workflows and the document catalog.

The third category is temporary by nature, but it had accumulated long-term responsibilities. Document identity, paths, kinds, relations and lifecycle were manually registered in `store.db` even though the document bodies already lived in Git. There was no timed index or file watcher that kept that registry current. The completeness query could find a file with no row, but it did not keep row metadata synchronized with the file, and ordinary knowledge lint did not assert catalog completeness at all.

The result was a second fact surface that could drift from Git, plus cross-clone export/import, relocation, backup, migration and recovery machinery for state that should not be product memory. Plans and workflows were also retained and migrated as if they were long-term authority, although their durable value was the result they promoted into Git documents or collaboration records.

This decision was required because the shape made a local, manually maintained registry compete with the tracked document corpus, and made temporary execution state expensive to preserve. Without a replacement authority model, removing the drift also removed the execution guarantees that agents relied on.

## Decision

Long-term authority is limited to Git and collaboration. Execution state is a disposable working set.

| Time horizon | Authority | Owns |
| --- | --- | --- |
| Long term | Git | knowledge, specs, ADRs, source and their reviewable history |
| Long term | collaboration store, or the bound provider in `remote` mode | issues, milestones and project identity |
| Short term | `{HARNESS_DIR}/planboard.md` | issue pointers, ordering reasons and `review_after`; no status authority |
| Execution only | local execution store | active workflows, plans, sessions, leases, receipts and frozen inputs |
| Derived | any cache or projection | rebuildable read acceleration; never authority |

The system follows these rules:

1. **Git is the only document authority.** Discovery reads the configured document roots directly (`listDocuments`, `getDocument`). Title, path, document kind and content hash come from the file, its path and frontmatter. No document owes a catalog row, and no README table is a registry.
2. **Collaboration remains the work-item authority.** Issues, milestones and project identity stay in the collaboration domain. In `remote` mode the bound provider remains authoritative and the local collaboration database is cache and outbox only.
3. **`planboard.md` remains the short-term queue.** It points at collaboration issue identities and carries only ordering evidence and a review date. It duplicates no issue state.
4. **Plans and workflows are execution-scoped.** They hold authoritative state while work is active and are not long-term product memory. Completion requires promotion of every durable result into Git or collaboration, and only then does `mstar workflow discard` delete the terminal rows: one store transaction re-reads the promotion each lifecycle kind requires from what the close stored, keeps the discard's own receipt as the replay anchor, and leaves Git documents, the planboard and collaboration work items untouched.
5. **Execution inputs are pinned to Git, not to a catalog.** A prepared plan freezes the Git commit, repository-relative path and content hash of each input (`freezeGitInputs`). No catalog revision, catalog relation hash or catalog binding exists.
6. **The document catalog is deleted, not migrated.** The execution schema carries no catalog table, catalog column or catalog revision counter, and there is no `mstar catalog` command family, no discover/import/export/reconcile/purge surface, and no compatibility alias, fallback or live legacy reader.
7. **Execution persistence is the active working set.** There is no execution history retention, cross-clone transport, execution backup, restore, import, export or schema upgrade, and no legacy journal recovery. `mstar harness scaffold` and `mstar store init` create and activate a fresh store; a store written by another generation refuses `store.schema-unsupported` instead of being read or upgraded. `store backup` and `store collaboration restore` cover the collaboration lane only, and `store upgrade` is that lane's schema ladder.
8. **Consumers read the authority directly.** Dashboard, dsh, UI and skills consume Git documents, collaboration records and active execution rows. They depend on no catalog DTO, catalog badge or catalog registration command.

This record supersedes [the catalog-home decision](../../archived/architecture/2026-12-02-catalog-home-and-remote-scope.md) on document authority; the execution/collaboration domain separation that record draws remains in force.

## Alternatives considered

**Exempt disposable execution rows from the cutover's recovery-image verification.** A combined source can carry a dangling foreign key in its execution tables — a plan input pointing at a workflow whose plan moved on — and activation verifies the whole pre-fence image, so that one disposable row blocks a publication whose collaboration rows are all intact. An exemption would make the verification depend on a table allow-list that a future migration silently invalidates, and it would publish over corruption the operator never saw. Rejected: the image is verified whole, and the blocker is removed deliberately on an isolated copy.

**Ship a preflight verb or an automatic cleanup for that blocker.** A preflight verb is a live reader for a legacy combined generation — the surface this decision removes — and an automatic delete inside a cutover verb is a one-way door taken by the tool rather than the operator. Rejected: a documented read-only SQLite preflight classifies the blocker, and a single named row is deleted by the operator on a copy only, under a count guard, before the same activation is rerun. Because the reviewed manifest covers only the collaboration projection, the same manifest stays valid after that delete and the activation's retained claim is reused. A failing recovery image is never read as a statement about the source — it is a fresh snapshot the backup removed or a retained image — so the preflight is rerun on the source first; a source whose corruption is not that one disposable row is preserved with its claim and escalated, not cleaned, re-planned or retried. A snapshot refused for its schema is a source defect no new snapshot can fix, so it is escalated rather than rerun; an image that merely cannot be opened is an access failure, fixed and rerun. The cost is an operator procedure instead of a command; it is paid once per legacy source.

**Add an execution upgrade ladder so the current build could open the legacy source itself.** This rebuilds the execution migration path this decision deletes, to publish rows the active-only store never holds. Rejected: the published bridge releases that still read the combined generation perform the cutover, and the current build continues from the lane they publish.

- **Keep the catalog and add a timed sync or file watcher.** This keeps two writable representations of the same document metadata. A timer adds a staleness window and a background writer, while a watcher still cannot infer semantic relations or lifecycle. It loses because direct Git reads already provide the metadata a document index would derive.
- **Move the catalog into `collaboration.db`.** This changes the file that holds the duplicate registry, not the duplication. It also makes document reads depend on collaboration availability and recreates cross-domain transaction pressure. Rejected.
- **Keep plans and workflows as long-term audit authority.** This preserves local process history at the cost of migrations, backups and clone portability for state that is not product knowledge. Audit value belongs in Git history, collaboration issue history and explicit promotion artifacts. Rejected.
- **Keep a read-only catalog cache.** A cache is acceptable only if it is ephemeral, disposable and rebuilt from Git. No current consumer needs a persistent cache to justify its schema, CLI or migration lifecycle, so the simpler direct scan wins.
- **Migrate existing catalog and execution state with compatibility readers.** This preserves the second authority and the recovery surface the refactor exists to remove. The accepted cost is that old execution/catalog state is discarded; Git and collaboration data are preserved.

## Consequences

- **Document edits need no registration step.** Adding, editing, moving or deleting a knowledge, spec or ADR file changes discovery output directly; the reader labels only committed, clean bytes and reports an unreadable file instead of dropping it.
- **Execution inputs are frozen to Git.** A prepared plan pins each input's commit, repository-relative path and content hash, and a pin that no committed bytes match is refused rather than repaired from the working tree.
- **`mstar catalog` is gone.** The CLI and MCP surfaces that exposed it treat it as unknown, and the execution schema carries no catalog table, catalog column or catalog revision counter.
- **A fresh clone recovers from Git and collaboration.** A same-repository clone reads the same documents from Git and the same issues and milestones from the published collaboration authority with no execution store present; the store `store init` then creates carries fresh identifiers and no workflow history, because nothing was restored from an execution backup.
- **A completed lifecycle can be discarded after promotion.** The discard deletes the terminal execution rows without touching a Git document, an issue, a milestone or a planboard pointer, because the promotion it re-reads was already recorded at close.
- **Execution persistence carries no upgrade path.** A store from another generation refuses `store.schema-unsupported`; the operator initializes a fresh store and recovers work items from Git and collaboration. The accepted cost is that old execution state is discarded rather than migrated.
- **Catalog-only relations or history were not preserved.** Accepted: any relation or lifecycle meaning that had to survive was promoted into tracked document metadata or collaboration records before cutover, and the local catalog itself was not preserved.
- **Active execution state can be lost on interruption.** Accepted for temporary state: Git and collaboration are unaffected, and a discarded execution can be recreated from them.
- **Direct document scans cost more than a database lookup.** Mitigation: scan only configured roots, read frontmatter per file, and keep any acceleration cache ephemeral; no persistent registry is introduced for performance.
- **Remote collaboration fidelity remains a provider concern.** This decision neither weakens the rule that the bound provider is authoritative in `remote` mode nor turns the local cache into a fallback.
- **Old stores need an explicit reset.** There is no upgrade path for execution or catalog state; operators initialize a fresh execution store, and Git and collaboration records remain the recovery source.
- **A legacy combined store crosses through the published bridge.** The releases that still read an earlier combined generation form a bridge line; they publish the collaboration lane, the current build adopts that lane at whatever supported version it stands and upgrades it, the intermediate execution file the bridge leaves is moved aside only after the handoff is verified, and `store init` creates the fresh execution store — plain when no file-era input remains, otherwise `--discard-legacy`, whose admission accepts a cutover-published lane's active publication as the lineage a file-era activation would provide. Adoption is widened to every lane version this build's ladder can upgrade because the v1-or-current gate deadlocked a lane the bridge had advanced. The operator sequence is the [bridge runbook](../../../migration-5.0.md#bridge-from-a-legacy-combined-store).
- **Whole-copy verification at activation stays strict.** Disposable execution rows are not exempt from recovery-image verification, no preflight verb reads a legacy source and no verb cleans a row automatically; a dangling disposable key is removed by the operator, on an isolated copy, as one named row, after the source — not the failing image — is proven by the preflight to hold exactly that one violation. The accepted cost is a manual preflight and cleanup per affected legacy source, in exchange for a publication that never proceeds over corruption nobody classified.
- **Coverage is behavioural.** `packages/cli/test/authority-e2e.test.ts` drives seed → promotion → discard → same-repository reclone through the real CLI; `packages/engine/src/documents.test.ts` covers edit, move and delete without registration; `git-input-pin.test.ts` covers commit, path and hash pinning; `store-db-schema-reset.test.ts` covers the active-only schema.

## Non-goals

- Replacing collaboration storage or the bound provider model.
- Adding a distributed coordinator, queue or cross-repository authority.
- Introducing a replacement document registry or a background indexing service.
