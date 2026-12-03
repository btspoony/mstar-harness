# ADR: Git and collaboration own long-term authority; execution is disposable

Status: proposed — the authority direction is settled, but catalog removal, Git input pins and execution cleanup are not implemented
Date: 2026-12-03

## Problem

The product currently treats three different kinds of state as authority:

- Git-tracked knowledge, specs and ADRs;
- collaboration issues, milestones and project identity;
- the control checkout's local execution store, including plans, workflows and the document catalog.

The third category is temporary by nature, but it has accumulated long-term responsibilities. Document identity, paths, kinds, relations and lifecycle are manually registered in `store.db` even though the document bodies already live in Git. There is no timed index or file watcher that keeps that registry current. The completeness query can find a file with no row, but it does not keep row metadata synchronized with the file, and ordinary knowledge lint does not assert catalog completeness at all.

The result is a second fact surface that can drift from Git, plus cross-clone export/import, relocation, backup, migration and recovery machinery for state that should not be product memory. Plans and workflows are also retained and migrated as if they were long-term authority, although their durable value is the result they promote into Git documents or collaboration records.

This decision is required because the current shape makes a local, manually maintained registry compete with the tracked document corpus, and makes temporary execution state expensive to preserve. Without a replacement authority model, removing the drift also removes the execution guarantees that agents currently rely on.

## Proposal

Long-term authority is limited to Git and collaboration. Execution state is a disposable working set.

| Time horizon | Authority | Owns |
| --- | --- | --- |
| Long term | Git | knowledge, specs, ADRs, source and their reviewable history |
| Long term | collaboration store, or the bound provider in `remote` mode | issues, milestones and project identity |
| Short term | `{HARNESS_DIR}/planboard.md` | issue pointers, ordering reasons and `review_after`; no status authority |
| Execution only | local execution store | active workflows, plans, sessions, leases, receipts and frozen inputs |
| Derived | any cache or projection | rebuildable read acceleration; never authority |

The implementation follows these rules:

1. **Git is the only document authority.** Document discovery reads the configured document roots directly. Title, path, document kind and content hash come from the file, its path and frontmatter. No document owes a catalog row, and no README table is a registry.
2. **Collaboration remains the work-item authority.** Issues, milestones and project identity stay in the collaboration domain. In `remote` mode the bound provider remains authoritative and the local collaboration database is cache/outbox only.
3. **`planboard.md` remains the short-term queue.** It points at collaboration issue identities and carries only ordering evidence and a review date. It does not duplicate issue state.
4. **Plans and workflows are execution-scoped.** They may hold authoritative state while work is active, but they are not long-term product memory. Completion requires promotion of every durable result into Git or collaboration before the execution rows can be discarded.
5. **Execution inputs are pinned to Git, not to a catalog.** A prepared plan freezes the Git commit, repository-relative path and content hash of each input. Catalog revisions, catalog relation hashes and catalog bindings are removed.
6. **The document catalog is deleted, not migrated.** This removes `catalog_entities`, `catalog_links`, `catalog_operations`, catalog bindings, the `mstar catalog` command family, and the discover/import/export/reconcile/purge surfaces. No compatibility alias, fallback or live legacy reader remains.
7. **Execution persistence is reduced to the active working set.** Long-term execution history, cross-clone transport, backup/restore, upgrade/migrate/activate and legacy journal recovery are removed. A fresh execution store is initialized when needed; old execution/catalog state is discarded rather than upgraded.
8. **Consumers read the authority directly.** Dashboard, dsh, UI and skills consume Git documents, collaboration records and active execution rows. They do not depend on catalog DTOs, catalog badges or catalog registration commands.

When implemented, this decision replaces the catalog-authority portion of `2026-12-02-catalog-home-and-remote-scope.md`. The execution/collaboration domain separation remains; only the claim that the local catalog is a durable document authority is removed.

## Alternatives considered

- **Keep the catalog and add a timed sync or file watcher.** This keeps two writable representations of the same document metadata. A timer adds a staleness window and a background writer, while a watcher still cannot infer semantic relations or lifecycle. It loses because direct Git reads already provide the metadata a document index would derive.
- **Move the catalog into `collaboration.db`.** This changes the file that holds the duplicate registry, not the duplication. It also makes document reads depend on collaboration availability and recreates cross-domain transaction pressure. Rejected.
- **Keep plans and workflows as long-term audit authority.** This preserves local process history at the cost of migrations, backups and clone portability for state that is not product knowledge. Audit value belongs in Git history, collaboration issue history and explicit promotion artifacts. Rejected.
- **Keep a read-only catalog cache.** A cache is acceptable only if it is ephemeral, disposable and rebuilt from Git. No current consumer needs a persistent cache to justify its schema, CLI or migration lifecycle, so the simpler direct scan wins.
- **Migrate existing catalog and execution state with compatibility readers.** This preserves the second authority and the recovery surface the refactor exists to remove. The accepted cost is that old execution/catalog state is discarded; Git and collaboration data are preserved.

## Acceptance criteria

- `mstar catalog` is an unknown command, and the execution schema contains no catalog tables or catalog revision counter.
- Adding, editing, moving or deleting a knowledge/spec document changes discovery results without any registration step.
- Plan and workflow inputs freeze a Git commit, repository-relative path and content hash; no catalog pin, binding or relation hash remains.
- A fresh clone recovers documents from Git and issues/milestones from collaboration or the bound provider without catalog export/import.
- A completed plan or workflow can be deleted after promotion without losing any long-term document, issue, milestone or project fact.
- Legacy execution upgrade, migration, backup/restore/export, catalog relocation and catalog journal recovery surfaces are removed.
- Dashboard, dsh, UI, skills and tests no longer consume catalog DTOs, catalog commands or catalog registration rules.
- Tests prove that document edits are visible without registration and that clone recovery uses Git plus collaboration only.

## Risks

- **Catalog-only relations or history may be lost.** Accepted. Any relation or lifecycle meaning that must survive is promoted into tracked document metadata or collaboration records before cutover; the local catalog itself is not preserved.
- **Active execution state can be lost on interruption.** Accepted for temporary state. Git and collaboration are unaffected, and a discarded execution can be recreated from them. This tradeoff is part of making execution disposable.
- **Direct document scans may cost more than a database lookup.** Mitigation: scan only configured roots, read frontmatter incrementally and keep any acceleration cache ephemeral. A persistent registry is not introduced for performance.
- **Remote collaboration fidelity remains a provider concern.** This proposal does not weaken the existing rule that the bound provider is authoritative in `remote` mode or turn the local cache into a fallback.
- **Old stores require an explicit reset.** There is no upgrade path for execution/catalog state. Operators initialize a fresh execution store; Git and collaboration records remain the recovery source.

## Non-goals

- Replacing collaboration storage or the bound provider model.
- Adding a distributed coordinator, queue or cross-repository authority.
- Introducing a replacement document registry or a background indexing service.
