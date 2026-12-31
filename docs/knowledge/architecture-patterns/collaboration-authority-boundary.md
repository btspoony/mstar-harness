---
module: collaboration store, execution store, repository identity, host write gates
date: 2026-11-21
last_updated: 2026-12-17
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "adding or changing the collaboration database, its repository identity, or its authority lifecycle"
  - "deciding which domain owns an issue, repository milestone, binding, mirror, or execution fact"
  - "changing host write gates that protect SQLite authority bytes"
tags:
  - collaboration-store
  - execution-authority
  - repository-identity
  - sqlite
  - host-gate
  - remote-batch
  - issue-batch
related_components:
  - packages/engine/src/kernel/collaboration-identity.ts
  - packages/engine/src/kernel/collaboration-store.ts
  - packages/engine/src/kernel/collaboration-repository-scope.ts
  - packages/engine/src/domains/collaboration/repository-binding.ts
  - packages/engine/src/domains/issue/issue-batch.ts
  - packages/engine/src/domains/run/host-gate-paths.ts
  - packages/engine/src/domains/run/host-write-gate.ts
  - packages/commands/src/families/issue.ts
  - packages/commands/src/families/store.ts
---

# Collaboration authority: one repository scope, not a second execution store

## Context

> Historical scope note (reviewed 2026-12-31): the execution store and `domains/workflow/*` execution modules described in the opening paragraphs below (including execution-registration.ts and execution projections) were retired with the execution store in v7.0. Collaboration-database authority, repository scoping, `v13` to `v14` store upgrade, and direct-write protection for collaboration database filenames (still covered by `packages/engine/src/domains/run/host-gate-paths.ts` and `packages/engine/src/domains/run/host-write-gate.ts`) remain live.

Durable harness state has separate owners. Execution state — workflows, plan rows, iterations,
sessions, leases, worktrees, coordinator bindings and projections — lives in `{HARNESS_DIR}/store.db`
under the Git control checkout in every mode. Documents are Git files discovered directly.
Collaboration state — issues and history, repository milestones, the optional singleton Linear
binding, and mirror ledgers — survives checkout replacement in one user-level SQLite database per
canonical repository. A second writable copy is never authority, and a host write gate cannot protect
only the execution filename.

The repository is the only collaboration scope. There is no project row, project command family,
dashboard project selector, or `_default` ownership. Local research and handoff notes belong under
`{NOTES_DIR}/YYYY-MM-DD/<slug>.md`, not a project references tree.

Mode qualifies collaboration authority, never execution authority:

- `local` and `mirror` use the user-level database as authority; `mirror` adds one-way host-owned
  Linear delivery, so a local commit and confirmed delivery remain separate outcomes.
- `remote` uses the singleton Linear scope in the protected version-2 Git selector. The bound
  provider owns issues and repository milestones; collaboration.db is a verified observation cache
  and intent ledger. Execution facts stay in `store.db`.

## Guidance

### Domain ownership

- **Documents are Git files; execution owns only active execution state.** Identity is the
  repository-relative path under a discovered root; title, kind and lifecycle come from the file and
  frontmatter (`listDocuments` / `getDocument`). A prepared plan freezes inputs as a `GitInputPin`
  in execution_inputs.input_pin_json.
- **Collaboration owns issues, repository milestones, at most one Linear binding and mirror ledgers.**
  `repository_binding.id=1` is the only local/mirror binding row. Absence is normal
  (`linear.binding-absent`); `mstar store collaboration bind` creates it and `show` inspects it.
  Rebinding to a different remote project refuses `linear.rebind-refused`.
- **Ordinary execution verbs open `store.db` only.** Repository collaboration reads, issue-writing
  composites (`residual-add`, `residual-close`, `issue-move`) and collaboration `store upgrade` open
  the lane deliberately. Registration commits workflow rows, plan rows, sealed input and receipt in
  one execution transaction; it has no provider intent or collaboration reservation.
- **A milestone is a repository record.** `milestones` has repository-unique `name` and `ordinal`;
  issues.milestone_id is the only assignment. `mstar milestone` and `mstar issue assign-milestone`
  take no project selector.

### Repository identity and mode selection

- Normalize the Git origin to host/owner/repository; preserve nested owners, strip one terminal
  `.git`, elide default ports and keep non-default ports as `host~port`. An origin-less repository
  uses an explicit `[collaboration] repo_id`; paths, authors and provider names never identify it.
- An absent `[collaboration]` section selects `local`; `mirror` and `remote` are explicit. An empty
  `mode=` refuses `collaboration.mode-required`. A published selector that disagrees refuses
  `collaboration.stale-binding`; no local fallback approximates remote authority.
- Version-2 selectors carry one `binding` object with immutable Linear workspace, team, project,
  journal and writer ids. Version 1 and `projects` arrays are retired.
- Once a checkout records collaboration-selector-observation.json, a later absence is not fresh
  absence. `mstar store collaboration withdraw` clears it only after proving the canonical origin
  publishes none and no unsettled intent remains; a `.mstarc` edit alone clears nothing.

### Database, lifecycle and migration

- **The collaboration store has its own staged/active lifecycle.** It has no execution tables or
  document registry. A newer schema is unsupported, not corrupt.
- **Version 12 is a deterministic repository-scope rebuild.** It removes the project tier, creates
  `milestones` and singleton `repository_binding`, drops issues.project_id and
  issue_moves.destination_project, and makes remote-cache tables singleton per generation.
- **Collisions are decided before DDL.** Milestone ordinals follow `(project_id, old ordinal,
  milestone_id)`. The first `(project_id, milestone_id)` keeps a case-folded name; later collisions
  become `<name> [<milestone-id>]` with a numeric suffix only if needed. Issue identity comes from
  the earliest occurrence; the first `(issue_ref, id)` keeps a repeated canonical triple and later
  issues receive an `IssueRef`-derived collision key. No issue is merged or deleted.
- **Unsafe upgrades refuse before mutation.** Multiple effective Linear bindings, non-terminal moves,
  duplicate sync ledgers, missing occurrences/references, broken foreign keys, and remote caches with
  sent or unsettled work name their recovery. The upgrade receipt retains project rows, bindings,
  intra-repository move history and terminal `local-local` moves.
- **A remote cache is never advanced in place.** Below-current derived state is replaced through a
  reviewed bind only after settlement. If sent or unsettled records make rewriting unsafe, stop all
  bound checkouts, settle other intents, retain the old cache under another name as evidence, then
  bind afresh. A rebuild never restores pending intents.
- **Admission is private and non-redirecting.** Refuse symlinked parents and non-private storage.
  **Publication must not leave an alias.** Stage privately, publish create-only, remove staging and
  fsync every new ancestor before success.
- **The guarded callback cannot own the transaction.** `withCollaborationWrite` owns
  `BEGIN IMMEDIATE`, revalidates authority and commits or rolls back; callbacks receive no `exec`.
- **Reads carry source evidence.** Scope, completeness, `asOf` and revision are explicit. Missing or
  incomplete evidence never becomes zero or success.

### Remote authority and bulk

- **Remote evidence is singleton.** One selected provider scope contributes to a repository read;
  there is no project narrowing. Freshness requires a current positive access check and a traversal
  inside the same sixty-second window.
- **Bulk is admission, dispatch and settlement over the per-item outbox.** Export runs in
  `local`/`mirror` before `remote bind`. One admission freezes at most 100 items; a milestone set is
  one `repository-replace` item in the first window, so that window holds 99 issues plus milestones.
- **Admission freezes but issues no permit.** Items classify as `outstanding`, `content-changed`,
  `rebound`, `rebased`, `observed-binding` or `replayed`. Validation is window-scoped.
- **Only first dispatch returns a permit.** Exactly one item becomes `unconfirmed`; later dispatch
  returns durable state without a permit. The suffix stays enqueued.
- **Identity is repository-scoped.** A migration key is `(migrationId, issueRef)` or
  `(migrationId, "milestones")`; operation ids are derived per attempt. Batch membership replaces
  cross-project membership.
- **One receipt invalidates the observation once.** Remaining items are re-admitted from a fresh
  observation; uncertain sends keep ordinary outbox recovery.
- **Local issue batch is one transaction.** `mstar issue batch` composes `add`, `occurrence`,
  `triage`, `close`, `reopen`, `link` and `assign-milestone`. Intra-repository `move` is removed;
  cross-authority move stays single-item. Assignment requires `expectStore`; any item refusal rolls
  back the whole batch.

### Cutover, operations and recovery

- **Cut over as one authority switch.** Stage and verify a transactionally consistent snapshot, keep
  the reviewed manifest as activation identity, and serialize plan/apply/activate/adopt/restore.
- **Fence before publication.** Activation requires an operator attestation for the exact repository,
  mode, control root, source generation and stopped handles. An unprovable outcome refuses; never
  retry blindly or claim the source is unchanged.
- **File-era inputs use a published bridge.** Pre-5.2 combined stores cross through the supported prior release
  line documented in [Migrating to Morning Star 6.0](../../migration-6.0.md); this build reads no legacy file-era residual registers
  and exposes no file-era migration or discard verbs.
- **A backup is one verified collaboration image.** Execution state is disposable and has no backup,
  export or restore. Restore is create-only into an absent target with fresh epoch and lineage.
- **Replacement clones adopt explicitly.** Adoption proves canonical repository/mode and the exact
  live store/epoch; a claim file is not a binding.
- **Cross-domain intents belong only to issue-writing composites.** Reserve execution facts, commit
  the collaboration effect and receipt, then finalize execution. Partial outcomes are never success.
- **Read from the source that owns the fact.** Required sources refuse, optional sources disclose
  absence, and a null revision or stale projection never becomes zero.

## Consumer and host integrity

- **Expose the source.** A domain read attaches its collaboration observation; a refusal keeps the
  cause, scope and supported recovery. Execution-only status never reads collaboration.
- **Dashboard/HTTP:** a missing required source is a typed unavailable response, not 404 or zero.
  Error bodies scrub credentials. Repository overview has no project selector.
- **Findings and aggregates:** completion re-reads a complete plan-scoped observation. A milestone
  may deliver only with a complete zero-open-issue observation.
- **Host authority is an independent probe.** Missing, staged or unreadable collaboration never
  authorizes a legacy register write.
- **The local default is part of install.** No `[collaboration]` section means `local`; a published
  selector refuses a checkout that defaulted to local. Tests isolate and restore `HOME`; never
  write fixture lanes under a real user home.

## Why This Matters

Silent failures here look healthy: a second writable copy, a stale sandbox writing after cutover, a
physical alias bypassing a basename gate, corruption reported as a schema upgrade, or a callback that
commits before its wrapper decides. Flattening project rows adds another: two milestones or issues
can collide only after their owner tier disappears. Deterministic maps, pre-DDL refusal and receipt
archives make that loss visible instead of guessing by title, `_default` or rowid.

## When to Apply

Any change to collaboration identity, schema, binding, host write classification, collaboration
commands, remote migration, local issue batch, or a consumer of repository issues/milestones.

## Examples

```ini
# .mstarc
[collaboration]
mode = local
# repo_id is required only for a genuinely origin-less repository.
# repo_id = example-repository
```

```text
mstar store upgrade --operator <name> --harness <absolute-control-root>
mstar store collaboration show --harness <absolute-control-root>
mstar store collaboration bind --harness <absolute-control-root> --provider github --owner <owner> --repo <repo> --repository-id <numeric-id> --operation <uuid>
mstar issue-sync pending --harness <absolute-control-root>
mstar store collaboration remote status --harness <absolute-control-root>
```

## Related

- [2026-12-17-repository-is-the-project.md](../../adr/implemented/architecture/2026-12-17-repository-is-the-project.md) — why the project tier
  was removed and how collisions and binding cardinality were chosen.
- `docs/specs/architecture/collaboration-authority.md` — current commands, schema and refusals.
- architecture-patterns/store-authority-staged-lifecycle.md (archived) — apply, activate and retire are
  separate acts.
