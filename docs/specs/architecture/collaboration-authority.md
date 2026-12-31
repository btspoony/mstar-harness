# Architecture: collaboration authority

## Scope

This page describes the collaboration domain — issues and findings, their occurrences, transitions, relations and provenance, repository milestones, the optional singleton GitHub/Linear provider binding, the issue-sync ledger, and under `remote` the read-only observation cache — and the one user-level SQLite database per canonical repository that owns it. It covers identity and mode selection, the staged-to-active lifecycle, the lane binding and adoption rules, read completeness and consumer evidence, the remote observation cache, the issue batch, and backup/restore boundaries.

File-native run state (`{RUNS_DIR}/<run-id>/`) and verification evidence live outside this lane and are described in [store-authority.md](store-authority.md). Ordinary run verbs do not open this lane; repository collaboration reads and the issue/milestone commands open it on purpose. Tracked documents are discovered from Git as described in [document-corpus.md](document-corpus.md). The ADRs under `docs/adr/` fix why the domains were split and where provider I/O lives; this page states only the implemented behavior.

## Current state

### Identity, mode and location

`resolveCollaborationLocation` derives a canonical repository key, the configured mode, and the database path. It reads Git and `.mstarc`; it opens no database and creates no SQLite store directory, so an uninitialized scope is still disclosed. Its only write is local evidence: an origin-backed checkout records the selector commit the live lookup saw in `{HARNESS_DIR}/collaboration-selector-observation.json` before the selection is validated, so a later deletion of the ref is never read as a checkout that never saw one.

- **Configuration.** `.mstarc` may carry a `[collaboration]` section: the header alone on its line, then `mode=mirror` or `mode=remote` to leave the default, and `repo_id` only for a genuinely origin-less repository. A declaration is needed only to leave the local default; a local repository writes nothing:

  ```ini
  ; optional — an absent section selects `local`
  [collaboration]
  mode=remote
  ```

  The parser reads `key=value` lines inside the section, so an inline `[collaboration] mode=local` written on one line leaves the mode undeclared and `local` stays selected. An empty `mode=` refuses `collaboration.mode-required`, and a `mode` that disagrees with the origin's published selector refuses `collaboration.stale-binding`. The main checkout supplies both the origin and the `.mstarc` value; a linked worktree cannot answer as its own repository. Provider identity is the provider-discriminated singleton `repository_binding` row under `local`/`mirror` (GitHub or Linear scope), or the selector's one GitHub or Linear scope under `remote`.
- **Origin canonicalization.** Portable `https://`, `http://`, `ssh://` and SCP SSH (`[user@]host:path`) origins are accepted. Userinfo is discarded, the DNS host lowercased with one terminal dot stripped, a scheme-default port elided and any other port retained as `host~port`. One terminal `.git` and trailing slashes are stripped; GitHub owner/repository path segments are lowercased while other hosts keep their case; nested owner segments are preserved. A query or fragment, a literal or percent-encoded dot segment, a backslash, an ASCII control character, an unsafe path segment, a non-portable transport, or several disagreeing fetch origins refuse `collaboration.repo-identity-unresolved`.
- **Key and path.** With an origin the key is `host/owner/repo` and the database is `<user home>/.mstar/repos/<host>/<owner>/<repo>/collaboration.db`. Without an origin the logical key is `id:<repo_id>` but the storage directory is the reserved `_id` rung: `<user home>/.mstar/repos/_id/<repo_id>/collaboration.db`. Directory segments percent-encode uppercase ASCII so case-insensitive filesystems keep distinct repositories apart, and a segment spelling a reserved authority basename (`collaboration.db`, `-wal`, `-shm`, `-journal`) is escaped. Every existing component of that tree is inspected without following a link and must carry no group/other permissions. `MSTAR_COLLABORATION_HOME` overrides the base home for tests and sandboxes so fixtures never touch the real `~/.mstar/repos/`.
- **Modes.** `local` and `mirror` select the same user-level database as the authority. `mirror` adds host-owned GitHub/Linear issue sync: the local database remains authoritative, a local commit and a confirmed remote write are separate outcomes, and importing native records never mutates local authority business fields. `remote` selects the one GitHub repository or Linear project scope named by the protected version-2 Git selector; this checkout's database is then only a verified read-only observation cache (`remote_bindings`, `remote_observations`, `remote_issue_identities`, and a schema-versioned `collaboration-remote-cache` inventory), never authority, and local issue and ledger rows are never read or served for it. Business writes refuse `collaboration.mode-unavailable` under `remote`.
- **Leaving a selector this checkout can no longer confirm.** `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs-receipt>` is CLI-only and refuses `collaboration.withdrawal-refused` in every unprovable state — no origin remote, a selector still published at a commit, a lookup that is unavailable rather than absent, an observation recorded by another repository, a malformed or unreadable binding, and a v3 binding whose cache is not this checkout's active lane or is unreadable.

### Database and lifecycle

The lane is an independent SQLite database with its own `schema_version` ledger and an immutable, forward-only migration ladder; the declared current schema version is `DECLARED_COLLABORATION_SCHEMA_VERSION` in `collaboration-identity.ts` (v14 today). A new version may rebuild a table or retire a column, so an upgrade is not assumed lossless. A lane recorded at a version this build does not admit is not served by an ordinary read or write: it refuses `collaboration.upgrade-required` and names the one explicit upgrade. Fresh initialization applies every supported migration in order before publication, and a remote checkout's cache lane is created complete by the reviewed `remote bind`.

A `remote` cache is the one lane never advanced in place, because it is derived observation state rather than authority: the reviewed `remote bind` replaces a lane below the current version — staging and verifying the successor, preserving the previous bytes during the replacement window, then swapping the name — and keeps the replaced generation's store id and epoch. A cache written by a newer build still refuses `store.schema-unsupported` and is never replaced.

`collaboration_meta` carries `repository_key`, `mode`, `store_id`, `authority_state`, `authority_epoch` and `revision`. The domain tables are `repository_binding`, `milestones`, `issues`, `issue_counter`, `occurrences`, `issue_transitions`, `relations`, `provenance`, `issue_sync_state`, `remote_bindings`, `remote_observations`, `remote_issue_identities`, the effect ledger `collaboration_operations`, the publication ledger `cutover_publications`, and the historical move ledger `issue_moves` (retained in the schema; the cross-authority move stack that wrote it was retired). No catalog or project table lives here. A milestone plans repository work in `effort_sessions` — a count of standard agent sessions, `null` or an integer of at least 1 — and carries no target date; its `name` and `ordinal` are repository-unique.

States and their codes:

- **Missing** — no database at the resolved path: `collaboration.not-initialized`. Nothing is created by a read.
- **Staged** — a complete, verified database whose `authority_state` is `staged`: `collaboration.not-active`. Only adoption's lineage check and the backup/restore validators open it; it is never runtime business data.
- **Active** — the published generation the runtime reads and writes.
- **Unreadable** — present but invalid, corrupt, inaccessible, or foreign: `collaboration.unreadable`.
- **Stale binding** — the checkout's recorded binding, the database's recorded key/mode, or an expected `store_id`/`epoch` disagrees: `collaboration.stale-binding`.

`initializeCollaborationStore` is create-only. A missing database is built complete in a private staging directory whose file carries the reserved basename, verified as this build's own store, folded into one self-contained file, and published with one create-only hard link; a matching record already on disk is reused without clearing it, and a record for another repository, mode, state, store id or schema refuses. Two initializers racing on one scope settle on the first published record.

### Bootstrap, binding and adoption

`mstar store upgrade --operator <name>` is the collaboration lane's single bootstrap and schema route: it advances an admitted older lane's schema, or publishes the lane for this scope when none exists, and it never imports or upgrades execution state. Publishing a missing lane reads a legacy `store.db` only to refuse a combined source (`collaboration.cutover-required`). A combined store that still holds collaboration rows is not a fresh scope and refuses with `collaboration.cutover-required`.

The same verb is the explicit in-place schema upgrade: an admitted older lane runs the remaining ladder to the current version in one `BEGIN IMMEDIATE` (the checkout's finalized binding must name the lane's exact `store_id`/`epoch` first, then re-read the ledger, prove each recorded predecessor checksum against this build's immutable body and, before each remaining step, the exact layout that step starts from, apply each step's DDL with its backfill and append exactly one ledger row for it, prove the resulting shape, then verify the current layout, record the operator's `collaboration_operations` upgrade receipt and re-prove the checked selector before commit), so its idempotent replay and its refusal before any partial DDL are the contract.

Each control checkout's ownership of one generation is recorded in `{HARNESS_DIR}/collaboration-binding.json` (key, mode, store id, epoch, state). A `claim` row is attempt-scoped evidence that readers ignore; `active` is the finalized binding. Consequences:

- A checkout that resolves a different repository key or mode than its active binding refuses `collaboration.stale-binding`; an origin or `.mstarc` change never re-points a bound checkout.
- A checkout with **no finalized binding** may read the resolved authority (a replacement clone reads before it is bound) and the read writes nothing; every write refuses until the checkout is bound. `mstar store collaboration adopt --harness <abs> [--expect-store <store-id>]` is the only supported acquisition: it verifies the canonical scope, the lane metadata and the recorded publication lineage for the exact live store **and** epoch, writes nothing but this checkout's binding, is idempotent for the same binding, and refuses a staged authority, a foreign checkout, a missing/ambiguous/mismatched lineage, or a claim naming another generation.
- A **bound** checkout admits only the generation it recorded: a different key, mode, store id or epoch refuses `collaboration.stale-binding` for reads and writes alike, so a replacement generation published at the same key and mode is adopted deliberately, never read by drift.

**Local/mirror to remote.** A lane the repository already published as `local`/`mirror` is retired only by the reviewed transition: the checked *active* selector must supersede a `local`/`mirror` generation as its `previous` and carry a `cutover` with `sourceFenced: true` and no pending operation. `remote bind` then proves the canonical lane is exactly the checkout's recorded predecessor (key, mode, store id, epoch) inside a `BEGIN IMMEDIATE`, re-proves the checked selector immediately before the rename under the same operator exclusion, renames it to `collaboration.retired-<storeId>-<epoch>.db` beside itself, and only after that creates the verified cache and publishes the v3 binding. The retired rows stay readable to no runtime path.

**Historical lane conversion.** A lane recorded below the current version is advanced in place by `mstar store upgrade --operator <name>`. The v12 preflight refuses before DDL when the v11 ledger is not contiguous, foreign keys are broken, more than one effective Linear binding exists, an issue lacks an occurrence or stable reference, sync rows are duplicated, or the remote cache records sent or unsettled work. Milestones are ordered by `(project_id, old ordinal, milestone_id)` and receive new repository ordinals; NFC-trimmed case-folded name collisions keep the first `(project_id, milestone_id)` name and rename later rows to `<name> [<milestone-id>]`.

**File-era register migration uses the published prior release line bridge.** This build has no live reader or auto-discovery for `projects/<id>/residuals.json` and exposes no file-era migration verbs: `store migrate`, `store activate`, `store retire` and `store init --discard-legacy` are unknown commands. A repository still holding legacy file-era registers follows the published prior release line pre-upgrade bridge in [Migrating to Morning Star 6.0](../../migration-6.0.md).

### Cutover from a combined store

An unfenced combined file that still holds collaboration rows is a legacy owner. Runtime reads, `store upgrade` and a restore all refuse it with `collaboration.cutover-required`; this build exposes no pre-5.0 cutover commands and refuses an earlier execution generation with `store.schema-unsupported` before any verb. Complete that reviewed handoff on the published bridge release line described in [the bridge runbook](../../migration-5.0.md#bridge-from-a-legacy-combined-store); once the handoff is verified, adopt the published lane with `mstar store collaboration adopt` and advance it with `mstar store upgrade --operator <name>`, then move the intermediate execution file aside. This build never reads or retires file-era inputs.

### Read completeness and consumer evidence

Every view returns a `ReadEnvelope<T>` whose `collaboration` member is a scoped `CollaborationObservation`: `scope`, `completeness` (`complete` | `partial` | `unavailable`), `asOf` and, when a generation was observed, the authority stamp plus the collaboration revision. `asOf` is when the local snapshot was established — never file mtime, provider freshness, or a cross-file lock; `unavailable` carries `asOf: null` and `authority: null` with a code. The envelope's `storeRevision` is the collaboration lane revision and is `null` when no source was observed.

Source requirements are declared per view, and a required source that cannot be read refuses rather than answering placeholder data:

- `issues`, `issue-detail`, `milestones`, `issue-flow` and `overview` require collaboration only. They request no documents and no execution state, and no view opens run ledgers; an unavailable collaboration source is reported as an unavailable observation (or refuses when collaboration is required), never as zero or an empty list.
- Execution-only status reads (`mstar run status`, `mstar status snapshot` run listing) read file-native ledgers and never open collaboration.
- Findings evidence must be one complete scoped observation of local open issues through `provenance(kind=plan, origin=scoped, target=<plan>)`; missing scope is `collaboration.observation-incomplete`, and a preflight observation that no longer applies is `collaboration.observation-stale`. Host authority gates probe this lane independently through `probeCollaborationAuthority`: `active` retires the register file route, while `staged`, `absent` and `unavailable` never authorize a raw register write.

A local issue detail read returns the record's stable `issueRef` beside its display id (`getIssue` and the `issue-detail` view alike).

#### The overview aggregate

`overview` states the repository's collaboration picture without a project selector:

- `residuals` — open residuals by severity, all five severities stated and `open` their sum. A terminal disposition counts as retired, so the number is this lane's own open work.
- `milestones` — repository milestones with their linked-issue rollups.
- `issueFlow` — dated issue creation and closure flow.

Each member is answered `read` or `unavailable` on its own, and a typed contract refusal is rethrown instead of being flattened into a member.

### Issue batch

`mstar issue batch --file <manifest|-> --actor <role> [--operation-id <id>]` applies one manifest of `add`/`occurrence`/`triage`/`close`/`reopen`/`link`/`assign-milestone` operations in one collaboration transaction for `local`/`mirror` checkouts; it carries at most 100 operations, each keeping its single-item payload schema, and re-running the recorded operation id with the same manifest answers the recorded batch receipt. A `remote` checkout is a read-only observation cache and refuses the batch, directing the caller to edit the provider issue directly and run `mstar issue-sync ingest --records <file|->` from a local or mirror checkout.

### Mirror delivery and issue sync

Lightweight GitHub/Linear delivery is split by design: the engine records ledger rows in `issue_sync_state` in the collaboration database and the host performs every native GitHub/Linear call. `mstar issue-sync pending [--bundle <bundle.tar.gz>]` plans one-step `create|update|close|reopen` payloads with human-readable Markdown bodies ending in the marker `<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->` (the request hash covers title, normalized body and canonical open/closed state, so a reopen differs from a confirmed close and a create hashes as the open state the host creates); `mstar issue-sync apply --results <file|->` records `confirmed|refused|ambiguous` host receipts; `mstar issue-sync ingest --records <file|->` imports native GitHub/Linear issues and milestones into the local read-only cache and associates marked issues by marker, reporting drift without rewriting local content. Unmarked records are cached without being adopted. A `remote` checkout refuses `issue-sync` with `collaboration.mode-unavailable`.

### Provider binding

The singleton `repository_binding` row records the GitHub repository or Linear project this repository syncs with. `mstar store collaboration bind --harness <abs> --provider linear --workspace-id <uuid> --team-id <uuid> --project-id <uuid> --operation <id>` or `--provider github --owner <owner> --repo <repo> --repository-id <numeric-id> --audience-policy private-required|public-opt-in --operation <id>` (optional `--expect-store <n>`) creates or re-confirms it; `mstar store collaboration show --harness <abs>` reads it and reports `linear.binding-absent` when none exists. A different provider or scope is refused `linear.rebind-refused`. The remote lane adds `mstar store collaboration remote status|bind|observe` for host-mediated `linear | github` providers as a read-only observation cache; the host procedure belongs to the `mstar-collaboration` skill.

### Backup and restore

`mstar store backup --out <abs-manifest>` publishes the collaboration authority's **verified image**, not one image sold as a whole-repository backup: the lane is copied with its own SQLite snapshot into a private, uniquely owned file beside the manifest, re-opened and verified against its own bytes and row counts, and held still across the snapshot window — its store id, epoch and revision are compared against both the live re-read and the verified image. Execution state is not part of the image: it is file-native, disposable, and has no execution backup, export or restore. The point needs a causal boundary: the lane is ACTIVE with no pending cutover claim, and every composite effect recorded in the image is settled.

Image counts follow the tables the recorded version actually declares. An image whose schema or counts do not describe its recorded generation refuses `collaboration.backup-incomplete`.

`mstar store collaboration restore --harness <abs> --backup <abs-manifest> --operator <name> --attestation <abs>` treats the operator-supplied manifest as the image's authority: the supplied receipt must equal it, the image must still describe the generation the manifest records, the same causal and quiescence boundary must hold, and the addressed checkout must be able to own the authority. It then stages a private copy, bumps the restored collaboration epoch, records the restore receipt in the same transaction, and publishes create-only. An absent target is the only admitted destination: a live, corrupt or foreign collaboration authority is never overwritten, quarantined or deleted.

## Invariants

- **One collaboration database per canonical repository per user.** Clones and worktrees of one origin resolve the same database; forks, other repositories, and origin-less repositories without an explicit id do not.
- **Identity is the origin (or an explicit id).** Checkout paths, Git authors, branches, and provider markers never select authority.
- **Mode is explicit and single.** `local` and `mirror` share one local authority; `remote` selects only the verified singleton provider scope as a read-only observation cache, and no unavailable mode selects a local fallback or a second writable copy.
- **Staged is not active.** Only an activation (fresh bootstrap, remote bind, or restore) publishes a generation; staged bytes are never runtime business data.
- **A bound checkout is never retargeted.** A different resolved key/mode, store id or epoch refuses `collaboration.stale-binding` instead of drifting onto another repository's data.
- **Missing or partial evidence is a named refusal.** No consumer turns an unavailable, incomplete or stale collaboration source into zero, an empty list, or a successful gate.
- **Evidence carries its scope and time.** Every observation names what was observed, its completeness, and `asOf`; it never claims a provider lock or an atomic cross-domain predicate.
- **Documents are Git; work items are collaboration; runs are files.** No collaboration table holds a document or run-ledger row, and ordinary run verbs never open this lane.
- **Backup is a verified collaboration image; restore is create-only.** The lane is checked against its own before/after generation and its own image, execution state is never part of a backup, and a restore never overwrites an existing authority.
- **Provider I/O stays in the host.** The CLI and engine hold no GitHub/Linear credentials, transport, or client, so every provider read and write is the host's own call.

## Where it lives

- Identity, mode and path: `resolveCollaborationLocation` in `packages/engine/src/kernel/collaboration-identity.ts`; `.mstarc` parsing (`[collaboration]`) in `packages/engine/src/kernel/mstarc.ts`.
- Schema, admission, probe and binding: `packages/engine/src/kernel/collaboration-store.ts`, `collaboration-baseline.ts`, `collaboration-v14.ts`, `sqlite-runtime.ts`; binding file `{HARNESS_DIR}/collaboration-binding.json`.
- Collaboration authority operations: `packages/engine/src/domains/collaboration/collaboration-authority.ts`, `collaboration-remote.ts`, `collaboration-remote-read.ts`, `repository-binding.ts`, `collaboration-findings.ts`, `planboard.ts`.
- Issue sync and issues: `packages/engine/src/domains/issue/issue.ts`, `issue-sync.ts`, `issue-sync/`, `milestone-store.ts`, `issue-batch.ts`; commands in `packages/commands/src/families/issue.ts`, `milestone.ts`, `issue-sync.ts`.
- Reads and evidence: `packages/engine/src/application/collaboration-read.ts` (`withStoreRead`, `ReadEnvelope`, source declarations), `collaboration-view.ts` (`mstar view` Issues/Milestones panels), `issue.ts`, `issue-batch.ts`.
- Commands: `mstar store upgrade --operator <name>`, `mstar store backup --out <abs-manifest>`, `mstar store collaboration adopt|restore|bind|show|withdraw`, `mstar store collaboration remote status|bind|observe`, `mstar issue add|list|show|occurrence|triage|close|reopen|waive|duplicate|supersede|link|export|batch|tech-debt`, `mstar milestone add|update|assign|list|status`, `mstar issue-sync pending|apply|ingest`.
- Host gates: `evaluateHostWriteGate` and `isStoreAuthorityTarget` in `packages/engine/src/domains/run/host-write-gate.ts` and `host-gate-paths.ts`, imported by `packages/dsh/src/gates/status.ts`, `packages/omp/src/hooks/pre/mstar-gates.ts`, `packages/opencode-v2/src/gates/write.ts`, and `hooks/src/mstar-write-gate.ts`.
- Refusal codes: `collaboration.repo-identity-unresolved`, `collaboration.config-unreadable`, `collaboration.mode-required`, `collaboration.mode-invalid`, `collaboration.mode-unavailable`, `collaboration.not-initialized`, `collaboration.not-active`, `collaboration.upgrade-required`, `collaboration.unreadable`, `collaboration.stale-binding`, `collaboration.cutover-required`, `collaboration.operation-partial`, `collaboration.observation-incomplete`, `collaboration.observation-stale`, `collaboration.backup-incomplete`, `collaboration.withdrawal-refused`, `linear.binding-absent`, `linear.rebind-refused`, `store.schema-unsupported`.

## Change obligations

- **A collaboration schema change** (table, column, migration) → update the table inventory, the admission rules, and `DECLARED_COLLABORATION_SCHEMA_VERSION` in the same change.
- **A new or renamed refusal code** → add it to the code list with its trigger and supported recovery, and update the shared command recovery text.
- **A change to identity, mode, path composition or binding** → update identity/location, the mode table and the migration guide; a behavior change also updates the operator commands here.
- **A new consumer or a changed source requirement** → update read completeness and the view declarations in `collaboration-read.ts` in the same change.
- **A change to the backup image, restore boundary, or receipt ledger** → update that section and the command list.
- **A change to the issue batch or issue-sync** → update "Issue batch" and "Mirror delivery and issue sync" here, and `skills/mstar-collaboration/` together.
- **Provider work or a new remote capability** → an ADR first; this page states only implemented, locally verified behavior. The CLI opens no provider connection, and provider transport is not bundled.
