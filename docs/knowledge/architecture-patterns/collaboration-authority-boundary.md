---
module: collaboration store, execution store, repository identity, host write gates
date: 2026-11-21
last_updated: 2026-12-14
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "adding or changing the collaboration database, its repository identity, or its authority lifecycle"
  - "deciding which domain owns an issue, project, milestone, mirror, or execution fact"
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
  - packages/engine/src/domains/collaboration/collaboration-migration.ts
  - packages/engine/src/domains/workflow/execution-registration.ts
  - packages/engine/src/domains/issue/issue-batch.ts
  - packages/engine/src/domains/workflow/host-gate-paths.ts
  - packages/commands/src/families/issue.ts
  - packages/commands/src/families/store.ts
---

# Collaboration authority: a separate repository-scoped store, not a second execution store

## Context

Durable harness state has two owners. Execution state — workflows, plan rows, iterations, sessions,
leases, worktrees, coordinator bindings and projections — lives in `{HARNESS_DIR}/store.db` under the
Git control checkout in every mode; documents are Git files discovered directly, not execution state.
Collaboration state — issues and their history, milestones, project identity
with its provider bindings, and the mirror ledgers — must survive a replaced checkout, so it lives
in one user-level SQLite database per canonical repository. The split cannot be a second writable
copy of the same authority, and a host write gate cannot protect only the execution filename.

Mode qualifies collaboration authority, never execution authority:

- `local` and `mirror` select the user-level database as the collaboration authority; `mirror` adds
  only the pre-existing one-way host-owned Linear delivery, so a local commit and a confirmed
  delivery remain separate outcomes.
- `remote` selects the verified provider project set named by the protected Git selector. The bound
  provider project is authoritative for issues and milestones; the checkout's `collaboration.db` is
  then only a verified observation cache and intent ledger. Execution facts stay in `store.db` and
  never enter the provider journal or outbox.

## Guidance

### Domain ownership

- **Documents are Git files; the execution store owns only active execution state.** Documents are
  not registered: a document's identity is its repository-relative path under a discovered root,
  and title, kind and lifecycle come from the file and its frontmatter (`listDocuments` /
  `getDocument`). A prepared plan freezes its inputs as a `GitInputPin` in
  `execution_inputs.input_pin_json`, so a document edit never invalidates a coordinator token or a
  plan CAS.
- **Collaboration owns issues, findings, milestones, project identity and the mirror ledgers.**
  Project identity stays in the collaboration `projects` table even for execution callers:
  `mstar project register|update` are collaboration writes and are the only registration surface;
  no other verb registers a project.
- **Ordinary execution verbs open `store.db` only.** `plan prepare|progress|complete|bind|show`,
  `workflow|iteration register`, `session *` and `worktree *` never open `collaboration.db`. Three
  operation classes open the lane on purpose: read-only project-existence lookups, the issue-writing
  composites (`residual-add`, `residual-close`, `issue-move`) and `store upgrade --operator <name>`,
  which advances only the lane's own schema ladder and never reads or upgrades execution state.
- **Registration is one execution transaction, not a cross-domain composite.** A workflow or
  iteration registration commits its workflow rows, plan rows, the sealed registration input and the
  receipt in one ACTIVE `store.db` transaction; document inputs are frozen by prepare as a
  `GitInputPin` later. There is no registration reservation, split journal, prior-release resume path
  or provider intent in any mode. Only the issue-writing composites carry a durable execution intent
  plus a separately confirmed collaboration effect; a half-finished one reports
  `collaboration.operation-partial`, never success.

### Repository identity and mode selection

- **Repository identity comes from Git origin, not from the checkout.** Normalize the origin to
  `host/owner/repository`; preserve nested owners, strip one terminal `.git`, elide scheme-default ports, and
  keep non-default ports as `host~port`. An origin-less repository may select an explicit `[collaboration]
  repo_id`; a path, Git author, `store_id`, or project name is never storage identity. Different origins and
  forks must not converge.
- **The mode is explicit for every non-default authority.** An absent `[collaboration]` section selects `local`;
  `mirror` and `remote` are declared, and an empty `mode=` refuses `collaboration.mode-required`. Only the resolved
  mode counts — the declared value, or the `local` default — so an origin-backed checkout that leaves the section out
  and meets a published selector refuses `collaboration.stale-binding` instead of reading it as its own local lane. A
  published selector is never approximated by a local read.
- **A recorded observation is cleared only by an explicit withdrawal.** Once an origin-backed checkout has recorded
  `collaboration-selector-observation.json`, a later absence of the selector ref is never read as a fresh absence:
  `local`/`mirror` and an unbound remote checkout refuse `collaboration.stale-binding` until an operator runs
  `mstar store collaboration withdraw` with `--operator`, `--reason` and a create-only `--out` receipt. The verb is
  CLI-only, proves the canonical origin is reachable and publishes no selector, proves the observation belongs to this
  repository, and refuses every unprovable state as `collaboration.withdrawal-refused`: a still-published selector, an
  unreachable origin, a foreign observation, a malformed binding, and a v3 binding whose cache is not the active lane or
  still holds an unsettled outbox intent. The receipt lands before the first removal, the observation is removed, and
  only that proven-settled v3 binding is retired; a `.mstarc` edit alone never clears either file.

### Database, lifecycle and admission

- **The collaboration store has its own schema and staged/active lifecycle.** It contains no `execution_*`
  tables, workflow plans, sessions, leases, or coordinator rows, and no document-registry table. Creation is staged, verified,
  and only then active. A newer schema must be reported as an unsupported version, not as corruption: read the
  migration ledger before applying this version's inventory.
- **A `remote` cache is the one lane never advanced in place.** Because it is derived observation state rather
  than authority, a reviewed `remote bind` replaces a below-current lane — staging and verifying the successor,
  preserving the previous bytes, then swapping the name — and refuses `remote.effect-pending` while any intent is
  `enqueued`, `unconfirmed` or an unresolved `conflict`: those rows are the only evidence of a send that may have
  landed at the provider.
- **Admission is private and non-redirecting.** Validate every component beneath the trusted home anchor with
  `lstat` and refuse symlinked parents. Require private directories/files for existing storage. This store uses
  DELETE-journal mode; refuse a WAL layout before opening so a read probe cannot create `-wal`/`-shm` or change
  the journal mode of a refused store.
- **A host write gate must see the reserved filename everywhere.** `collaboration.db` and its
  `-wal`/`-shm`/`-journal` sidecars are reserved basenames at any path. Do not depend on a mutable marker file
  or an unbounded reverse scan: a marker can be removed or raced, and a scan cannot simultaneously prove a
  physical alias and allow an unrelated same-named file. The accepted trade-off is a fail-closed denial of any
  unrelated file with that reserved basename.
- **Publication must not leave an unprotected alias.** Stage under a private staging directory using the
  reserved database basename, publish the canonical entry, remove the staging alias on success and on failure,
  and fsync every new directory ancestor and parent entry before reporting success. A retry must re-run the
  complete ancestor barrier chain, not only the final directory.
- **The guarded write callback cannot own the transaction.** `withCollaborationWrite` opens `BEGIN IMMEDIATE`,
  revalidates the current authority/stamp, and commits or rolls back. The callback sees no `exec`; its `prepare`
  path rejects transaction control even after leading whitespace, comments, or empty statements. A refused
  callback must leave no effect and no side effect on the filesystem.
- **Reads and gates carry source evidence.** A collaboration observation records scope, authority stamp,
  revision, `asOf`, and completeness. Missing or incomplete collaboration data never becomes zero or success.
  A cross-domain completion gate records the observed facts and refuses known drift; it does not claim an
  atomic predicate across two SQLite files.

### Remote authority and bulk at the boundary

- **Remote authority is bounded to issues and milestones.** With `mode=remote` a read is answered from the
  generation's admitted observation cache, and the observation's aggregate `asOf` is the oldest contributing
  observation. Freshness requires both a current positive access check and a traversal inside the same
  sixty-second window; a required view refuses a missing, partial, stale or unobserved selected project instead
  of answering zero rows. Execution-only status and authority probes open no cache lane; a
  collaboration project or milestone view consults the admitted selection, read-only.
- **Bulk migration is admission, dispatch and settlement over the shared per-item outbox.** Each migrated item
  is an ordinary `remote_outbox` intent with the ordinary states and recovery; the batch adds only a bounded
  admission, one permit per admitted item and settlement in one transaction.
  - **Export before bind.** `migrate-export` runs in the `local`/`mirror` checkout before `remote bind` retires
    the lane. It reads one snapshot of every issue with its five history members and every milestone, and
    publishes the manifest create-only.
  - **Bounded windows.** One admission freezes at most `REMOTE_MIGRATION_BATCH_LIMIT` = 100 items. A milestone
    set is one `project-replace` item that rides only in the first window, so a manifest with milestones admits
    99 issues plus the milestone item and the next window starts at `--from 99`; a manifest without milestones
    admits 100 issues and the next starts at `--from 100`.
  - **Admission classifies and freezes, but issues no permit.** Under one complete observation a window's items
    become `outstanding`, `content-changed` (the provably unsent row is abandoned and the new content frozen at
    attempt + 1), `rebound` (an unchanged `enqueued` row from an older observation moves into this batch with its
    operation id, attempt and frozen request intact), `rebased` (a milestone whose frozen journal head moved is
    re-frozen against the current head) or `replayed`. Validation examines exactly the requested window plus the
    migration's own recorded rows.
  - **Every dispatch is state-only after the first, and the suffix stays enqueued.** `migrate-dispatch` marks
    exactly ONE item `unconfirmed` under its own attempt id and returns that item's single-item permit; any later
    dispatch of the same item answers its durable state and no permit, even inside the window. The rest of the
    window remains `enqueued`, so a crash loses at most the item whose permit the host already holds, and a lost
    dispatch response is answered by re-reading state rather than re-sending. A permit is never reproduced.
  - **Rebind the suffix from a fresh observation.** A receipt submitted mid-window invalidates the observation
    base once, so every remaining item is re-admitted from a new observation and `rebound` into the new batch
    rather than dispatched under a stale one. The batch receipt proves membership and the admission attempt,
    settles each item through the single-item settlement body, and invalidates the base once.
  - **Migration identities are project-scoped.** The derived operation id includes `projectKey`, as does every
    `migration_key` read, abandonment, rebind, refreeze and settlement. Two projects sharing a `migrationId` and
    `issueRef` therefore keep independent intents, attempts and batches, and dispatch/`--next` prove
    batch-and-project membership; a cross-project or non-member envelope refuses.
- **A local issue batch is one collaboration transaction.** `mstar issue batch` composes `add`, `occurrence`,
  `triage`, `close`, `reopen`, `move`, `link` and `assign-milestone` in one collaboration `BEGIN IMMEDIATE`
  with one store-revision advance and one receipt. The manifest is bounded at `ISSUE_BATCH_LIMIT` = 100; an
  item's `id` may be `"$<index>"` naming the issue an earlier `add` produced. A manifest that moves or assigns
  a milestone must carry `expectStore`, which CAS-pins the whole batch and is part of the replay identity. Any
  item refusal rolls back every item and the batch row while keeping the body's own code and gaining the item's
  `index`. The verb is `local`/`mirror` only and refuses `collaboration.mode-unavailable` under `remote`;
  single-item verbs remain for one-off writes.

### Cutover, operations and recovery

- **Cut over as one authority switch.** Stage a transactionally consistent snapshot, verify stable IDs, foreign-key
  closure and revisions through the copied image, and keep the reviewed manifest bytes as
  the activation identity. No document registry is part of the cutover: a manifest that still names
  retired registry tables is refused rather than staged. Serialize
  plan/apply/activate/adopt/restore through one local lock; a stale same-host
  lock is recoverable only from a dead PID, never by an elapsed-time takeover.
- **Fence the source before publishing.** A reviewed activation requires an operator attestation bound to the exact
  repository, mode, control root, source store/epoch and stopped handles, plus an explicit `allHandlesStopped`
  assertion. The fence transaction moves collaboration tables out of the live schema so an old reader cannot reopen
  what it removed. It does NOT advance the source schema: extraction copies the collaboration tables' exact current
  columns, so the source floor IS this build's current schema, a source at it enters and leaves unchanged, and an
  older one is refused with the `store upgrade` recovery instead of being silently brought forward inside the fence.
  A rollback or commit whose outcome is unprovable reports `collaboration.cutover-unconfirmed`; it never claims the
  source is unchanged or retries blindly.
- **A pre-5.2 combined store crosses through the published bridge, not a live legacy reader.** The 5.0.0/5.0.1/5.1.0
  line admits the old execution generation; the active-only build refuses it and continues from the published lane.
  The operator runbook is `docs/migration-5.0.md`.
- **The cutover manifest covers the collaboration projection, not disposable execution rows.** A single foreign-key
  violation confined to `execution_*` can therefore be removed on the isolated copy without changing the reviewed
  manifest. The delete stays guarded: one named row, no count delta elsewhere, zero remaining foreign keys, and
  `integrity_check = ok` before commit. Collaboration or unknown corruption is never cleaned by this route.
- **A refused pre-fence image always leaves the target claim retained.** Distinguish a fresh snapshot that verification
  removed from a bad image still on disk. Re-run read-only preflight on the isolated source before any delete: a clean
  source replaces only the image, one confirmed disposable source row may be cleaned, and anything else preserves the
  image, claim and artifacts for escalation. An image diagnostic never proves which source row is safe to delete.
- **A shipped lane generation is immutable; a new one appends.** Each collaboration generation body is recorded in the
  lane with its compiled checksum, and a mismatch refuses `store.corrupt` rather than re-running the body. So a new
  generation is appended and the ladder proves the predecessor's shape before applying it — and a replacement of a
  derived cache carries the settled ledgers forward (confined outbox rows with their receipts, and the cross-authority
  move rows) instead of re-deriving them, with its own final comparison aborting the swap when the carried ledger
  differs.
- **A derived cache is replaced only when it holds nothing unsettled.** A pre-current cache whose outbox still holds an
  `enqueued`, `unconfirmed` or `conflict` intent refuses `remote.effect-pending` and is left untouched: replacing those
  bytes would leave the only copy of an effect that may already have landed at the provider. The recovery is to settle
  the listed states through the one write lane that still admits a below-current cache, each by the verb its own state
  names, and to rerun the same bind; only a row whose recorded state contradicts its recorded evidence, or a damaged
  repair link, takes the retained-predecessor rebuild.
- **Cross-domain intents and receipts belong to the issue-writing composites only.** Reserve the execution facts and
  frozen payload first, commit the collaboration effect with one durable receipt, then finalize/release execution.
  Replay reads receipts before CAS. A failed acknowledgement or decline settlement is an explicit
  `operation-partial` with the original cause and a same-identity recovery; it is never a clean terminal result.
  Keep operation-id namespaces and revision/CAS lanes separate; a shared `store_meta.revision` is not a cross-domain
  token. A registration is not one of these composites: it commits execution rows in one transaction and reserves no
  collaboration intent.
- **A backup is one verified collaboration image.** `mstar store backup --out <abs-manifest>` publishes the lane's
  image and a manifest only after the image is re-verified against its own bytes and row counts and the causal
  boundary is quiescent (an ACTIVE lane with no pending cutover claim, no prepared intent, no unacknowledged effect
  and no lane mutation during the copy). Execution state is not part of the image: it is disposable, and this build
  has no execution backup, export or restore. Attempt-owned create-only credentials and a private image prevent a
  failed attempt from deleting or adopting a winner's files; resume reuses a verified private image and never
  re-copies an unpublished side from the live authority. A missing original refuses rather than inventing an image.
- **Restore is scoped and create-only.** Restore only into an absent target, verify the runtime's exact schema,
  migration inventory and lineage before staging, run the target checkout/canonical private-path guard first, and
  publish with a fresh authority identity/epoch. A post-publication binding/sync failure returns a named partial
  with the published authority and a resumable instruction. The same request repairs it without issuing a second
  generation.
- **Replacement clones adopt explicitly.** A checkout with no binding does not silently adopt an active lane. The
  supported `store collaboration adopt` verb verifies canonical repository/mode, lane metadata, an ordinary-init
  creation receipt, reviewed-cutover activation or restore lineage, and the exact live store/epoch; only a unique
  match writes the active binding. Missing, mismatched, ambiguous or foreign lineage refuses. Ordinary reads and
  writes remain `collaboration.stale-binding` until adoption; a claim file is never a binding and never promotes
  without a recorded publication. Any historical lane generation this build can upgrade may be adopted first, then
  advanced with `store upgrade`; the provenance and scope checks are unchanged.
- **Read from the source that owns the fact.** Execute and collaboration reads use separate source-local snapshots
  and keyed composition; required sources refuse, optional sources disclose absence, and neither null revision nor
  stale projection becomes zero or success. Timestamp each source at its own snapshot, not before either open.

## Consumer and host integrity

- **Expose the source that produced the data.** A successful domain read attaches its collaboration observation;
  a refusal carries the same causes, scope and supported recovery in `details`, never a fake empty object or a
  second probe. Execution-only status must not read collaboration.
- **Dashboard/HTTP:** a missing required source is a typed service-unavailable response, not 404 or zero. Error bodies
  scrub credentials case-insensitively, including unlabelled and mixed-case Bearer/Basic/Token/Digest values.
  Multi-page assembly compares source identity/epoch/revision plus projection freshness, excluding page offset;
  it restarts/refuses on an incompatible observation and reports the assembled bounds honestly.
- **Findings and aggregates:** a completion gate re-reads a complete plan-scoped observation, rejects incomplete or
  stale evidence, and keeps policy thresholds unchanged. An open-issue rollup is one source-local aggregate with
  distinct repository vs project scope proofs; the preview is a bounded row set, not the count source. A milestone
  with a complete zero-issue observation may deliver; an unavailable/staged observation must refuse, not treat zero
  as success.
- **Host authority is an independent probe.** Missing, staged or unreadable collaboration never authorizes a legacy
  register write and never makes a path check depend on a business read. The probe distinguishes a genuinely absent
  store from a rejected storage path (symlink/permission/canonical-private failure) and gives the correct recovery.
  dsh and the host gates consume the same probe; dsh aggregate facts disclose completeness and `asOf`, not
  projection health as authority.
- **The local default is part of the install.** A repository's own `.mstarc` leaves the `local` authority only by
  declaring `[collaboration] mode=mirror|remote`; an absent section selects local, an empty `mode=` refuses
  `collaboration.mode-required`, and a published selector refuses a checkout that defaulted to local.
  Test fixtures must isolate
  `homedir`/HOME and restore spies before deleting their temp roots; never write test lanes under a real user HOME.

## Why This Matters

The failure modes are silent: a second writable copy, a stale sandbox writing after cutover, a physical alias
that bypasses a basename-only host gate, a schema upgrade reported as corruption, a refused write that changes
journal state, or a callback that commits before the wrapper decides. Each looks healthy on the happy path.
A bulk lane adds its own silent failures — a re-sent permit, a suffix dispatched under an observation the receipt
already invalidated, or two projects settling each other's intents — so bulk keeps the per-item outbox rather than
inventing a second state machine. The rules above make the authority boundary observable and fail-closed instead
of relying on an implicit single-file assumption.

## When to Apply

Any change to the collaboration store, identity resolver, host write classifier, collaboration command family,
the remote migration lane, the local issue batch, or a consumer that reads issues/projects/milestones/mirror
state. Use the rules when planning a cutover from the combined store, adding a new domain to the collaboration
side, or modeling new bulk work on either side of the boundary.

## Examples

```ini
# .mstarc
[collaboration]
mode = local
# Required only when the checkout has no usable origin:
# repo_id = example-repository
```

```ts
const location = resolveCollaborationLocation({ harnessDir });
// { repoKey: "github.com/acme/repo", mode: "local", dbPath: ".../collaboration.db" }
```

A bulk operation is a sequence, not one giant call:

```text
# local/mirror checkout, before remote bind
mstar store collaboration migrate-export --project <id> --migration-id <uuid> --out <abs>
# remote checkout, after one observe
mstar store collaboration remote migrate-admit --project <id> --input <manifest> --from 0
mstar store collaboration remote migrate-dispatch --batch <id> --next   # one item, one permit
mstar store collaboration remote migrate-receipt --input <batch-receipt>
```

## Related

- `docs/adr/implemented/architecture/2026-11-21-collaboration-state-authority.md` — the collaboration /
  execution domain split this guidance implements.
- `docs/adr/implemented/architecture/2026-12-02-batch-admission-over-shared-ledger.md` — bounded remote batch
  admission and the local issue batch.
- `docs/specs/architecture/collaboration-authority.md` — the implemented collaboration surface and its refusals.
- `architecture-patterns/store-authority-staged-lifecycle.md` — apply, activate and retire are separate acts;
  this document adds the repository-scoped split and the host-gate/publication rules that follow from it.
- `testing-patterns/store-bytes-are-not-a-write-proof.md` — do not assert a refusal by hashing a live WAL
  store; use the store's own state and receipts.
