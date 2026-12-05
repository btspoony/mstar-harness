# ADR: A store that cannot be inventoried is preserved as evidence and rebuilt on a fresh control root

Status: implemented — no online recovery path exists for a store no reader can inventory, and inventing one would trade evidence for silent data loss.
Date: 2026-11-12
Scope: the `store.corrupt` refusal on the `project` and `status` family surfaces, its separation from `store.schema-unsupported` and `store.schema-drift`, and the execution-store restore path that does not exist.

## Problem

`store.corrupt` is the code for a store that cannot be inventoried — a file no reader can open (a torn copy, a zero-length file, a directory where `store.db` should be), or a store that opens but fails its own verification, whether on a malformed authority row or on a failed integrity check. A *reader-generation* mismatch is a different failure: an unknown or newer generation refuses as `store.schema-unsupported` and a version gap as `store.schema-drift`, never as `store.corrupt` (see `2026-11-08-harness-operational-traps.md`). The refusal text at the time conflated the two and treated both as "restore a backup": it offered an execution restore and told the operator to re-initialize a fresh harness.

Both halves were wrong for the corrupt case. The execution restore of that release (`store.execution.restore-preview` and `store.execution.restore`) built its inventory from the **live** store: the preview compared a backup image against what the live store held row by row. A store that cannot be inventoried has no comparison to make, so there was no online restore to run — the advertised verb refused in turn. And "restore a backup" is the one instruction that destroys the evidence: the store's bytes are the only record of what the authority held, whether for a later salvage attempt or for a report. An operator who follows the text loses the case it was describing.

The remaining question the text never answered: with authority unreachable, what does an operator actually do? A rebuild has to avoid two further hazards — writing a fresh store over the unreadable one, and relocating it so far from the repository that the `.mstarc`-declared corpus paths stop resolving.

## Decision

The unreadable-store boundary is by design, and both refusal surfaces state it:

- **The bytes are preserved, untouched.** The text never instructs deleting or renaming `store.db`, never changes global configuration, and never mentions an execution restore. It names the boundary — corrupt execution state is not restorable online, and execution state has no restore path at all — and leaves the preserved bytes as the only evidence. The only shipped restore is the collaboration lane's `mstar store collaboration restore`, which is create-only into an absent target and never inventories or overwrites an existing store. Preserving the bytes is the accepted answer either way.
- **A generation refusal is not this boundary.** A store written by another build refuses before any restore question: an unknown or newer generation as `store.schema-unsupported`, a version gap as `store.schema-drift`. That refusal names the release that wrote the store and, when the store still holds collaboration rows, the handoff that release must publish first; the answer is the owning build or a fresh execution store, never an in-place execution restore. When the generation is one the published bridge line still reads, the refusal names that bridge — the releases that can open the source and publish its collaboration lane — rather than leaving the operator to test published CLIs until one admits the store. The refused file is moved aside, with its sidecars, only after that handoff is verified; then `store init` creates the fresh execution store — plain when no file-era input remains, otherwise `store init --discard-legacy`, which retires them beside the published lane (step 13 of the [bridge runbook](../../../migration-5.0.md#bridge-from-a-legacy-combined-store)).
- **Continuation happens in a fresh clone of the repository.** The harness root is fixed at `<main worktree>/.mstar`, so one checkout holds one process root and a second harness cannot sit beside `.mstarc` inside the same checkout. Clone the repository and continue there, leaving the unreadable bytes untouched in the original checkout — no rename, no delete, no global configuration change.
- **Bootstrap runs through the public interface, in one published sequence:** create `<new-clone-root>/.mstar`, adopt the published collaboration authority with `mstar store collaboration adopt --harness <new-clone-root>/.mstar --expect-store <store-id>` (adoption precedes `store init`, which never adopts an active authority), then `mstar harness scaffold <new-clone-root>` (the scaffold takes the **repository root**) and `mstar store init --harness <new-clone-root>/.mstar`. Document discovery reads Git directly, so no catalog import runs. There is no launch override: a `.mstarc` `harness_dir`, `MSTAR_HARNESS_DIR` and the `mstar mcp --harness` pin are all retired and ignored, so the fixed root is the only placement.
- **The rebuild recovers no execution history.** The text says plainly that the rebuilt execution store recovers no original execution history, and that the preserved bytes stay evidence while any later salvage is unverified — never "recovered" and never "permanently lost".

No new verb and no product mechanism was added: the whole answer is composed from catalogued commands, so the refusal lint can prove every advertised route exists.

## Alternatives considered

**Name only the release that wrote the store and stop.** This is what the text did, and it sent the operator from one published CLI to the next looking for one that still opens a schema-18 source. Rejected: a refusal with no named compatible release is technically correct and operationally a dead end. The bridge releases are published facts, so naming them costs nothing and adds no reader.

**Permit moving the store aside before the collaboration handoff is verified.** The refused file may be the only copy of the repository's issues and milestones; moving it first and publishing later reverses the one ordering this repository guarantees. Rejected: the move-aside is named as the step that follows a verified handoff, never as the recovery for the refusal itself.

**Keep "restore a backup" and let the operator discover the restore refuses.** Rejected: the text then names a route that cannot run on the very store it describes, and the fallback it implies — delete the unreadable file and re-run — destroys the only evidence of what the authority held.

**Give the store an online recovery verb for an unreadable file.** Rejected: recovery from nothing is fabrication. The inventory that restore path was built on cannot be produced, so any such verb would either report success over an empty store (silent data loss reported as a successful restore) or refuse — a new verb that always refuses is a worse refusal surface than the existing one.

**Preserve the bytes but describe the rebuild free-form ("re-initialize a fresh harness").** Rejected: the previous text did exactly this, and an operator following it lands on the default `<repo>/.mstar` — the directory holding the unreadable store — where scaffold and `store init` collide with the evidence. The fixed root plus the fresh-clone sequence is what keeps the rebuild off the original bytes.

**Put a fresh control root outside the repository.** Rejected by the fixed-root decision: a harness outside the checkout has no Git identity to compare, and the fresh-clone sequence keeps the rebuild inside a repository while leaving the original bytes untouched.

**Nest the fresh root inside the ignored `.mstar` child.** Rejected: `.mstarc` is read only at the harness dir and its parent, so a harness at `<repo>/.mstar/recovered-control` never sees the repository's declaration. The scaffold then writes a second `.mstarc` inside the process root and every declared corpus key — a custom `specs_dir` / `knowledge_dir` above all — silently falls back to the default; the declared layout has to stay on the discovery chain.

## Consequences

- **No history recovery, and that limitation is the answer.** An operator continuing after an unreadable store starts from an empty execution authority, recovers documents from Git and work items from collaboration, and re-establishes whatever else they need. The text states this instead of implying the rebuild restores prior state.
- **Salvage stays an unverified later effort.** The bytes remain where they are for a future attempt; the project claims neither that salvage succeeds nor that the data is gone.
- **Two surfaces must stay in step.** `packages/commands/src/families/project.ts` (`RECOVERY["store.corrupt"]`) and `packages/commands/src/families/status.ts` (`authorityRecoveryHint`) carry the same statement in their own voice; a change to the boundary belongs on both.
- **The text is long, and that is deliberate.** The refusal is the only place an operator meets this boundary, and the ADR is not where they look mid-failure; the operational command forms live in the text, the why lives here.
- **The boundary is covered behaviourally.** `packages/cli/test/unreadable-store-recovery.test.ts` proves, in one isolated fixture, that the refusal keeps its code, names the bootstrap verbs and the direct Git document read, advertises neither `mstar store restore` nor a harness-dir override, and leaves the corrupt store's bytes untouched. Only those contract points are pinned, never the prose around them.
