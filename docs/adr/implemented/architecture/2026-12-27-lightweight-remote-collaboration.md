# ADR: Lightweight native GitHub and Linear remote collaboration (v14 clean cut)

Status: implemented — v14 clean-cut schema, retired SHA-256 comment-chain journal/outbox/migration ceremony, provider-discriminated repository binding, marker-based GitHub/Linear issue-sync with an optional Artifact Bundle pointer, and host-owned I/O are the standing decision; live smoke verified one GitHub issue and one Linear issue end to end and closed/canceled both immediately.
Date: 2026-12-27
Supersedes: docs/adr/archived/architecture/2026-12-22-github-issues-remote-collaboration.md, docs/adr/implemented/architecture/2026-12-02-batch-admission-over-shared-ledger.md (remote-outbox portion)

Scope: `packages/engine/src/kernel/collaboration-v14.ts`, `packages/engine/src/kernel/collaboration-store.ts`, `packages/engine/src/kernel/collaboration-identity.ts`, `packages/engine/src/kernel/move-handoff-document.ts`, `packages/engine/src/domains/collaboration/{collaboration-remote.ts,collaboration-remote-read.ts,remote-documents.ts,repository-binding.ts}`, `packages/engine/src/domains/issue/issue-sync.ts` with `issue-sync/*`, `packages/engine/src/application/cross-authority-move.ts`, `packages/commands/src/families/{issue-sync.ts,store.ts}`, `packages/cli/src/mcp/fold.ts`, and `skills/mstar-collaboration/**`.

## Problem

The v13 collaboration lane made remote collaboration a machine-only protocol:

- `remote` mode depended on a SHA-256 comment-chain journal, a durable `remote_outbox` / `remote_outbox_receipts` / `remote_outbox_batches` intent ledger with send permits and conflict-resolution state, and an adoption/migration ceremony that required a host to freeze intents, dispatch them one at a time, record receipts, reconcile uncertain sends, resolve forks, and abandon provably unsent work. Operators could not simply edit a native GitHub or Linear issue and let mstar observe it.
- The migration path added `migrate-export`, `remote migrate-admit`, `remote migrate-dispatch` and `remote migrate-receipt`, plus a ten-step window loop whose failure recovery required the outbox verbs.
- `issue-sync` was Linear-only and carried its own run lease (`sync_runs`/`sync_cursor`), `--adopt`/`--release`/`--take-run` ceremony, `.mstarc [linear]` prerequisites, and a machine-oriented `<!-- mstar-sync: repo=...; local=...; author=... -->` marker.
- `repository_binding` stored Linear-shaped columns (`workspace`, `team`, `remote_project`) even for GitHub, while `remote_bindings` carried `journal_issue_id` and `writer_id` that only served the retired journal protocol. `issue_moves.payload_digest` and `issue_sync_state.last_kind_label` were likewise tied to retired ceremony.
- GitHub and Linear were not peers: GitHub existed only as a remote-provider adapter, and lightweight sync could not target it.

Keeping the machine protocol and adding another provider would multiply state machines, keep native issues unreadable to humans, and preserve a large surface that the host could own directly.

## Decision

The collaboration lane moves to schema version `14` (`DECLARED_COLLABORATION_SCHEMA_VERSION = 14`) and treats GitHub Issues and Linear as first-class peers through a lightweight, host-mediated issue-sync flow.

### 1. v14 clean-cut schema

The `collaboration-lightweight-remote` migration (`packages/engine/src/kernel/collaboration-v14.ts`, `applyCollaborationLightweight`) advances v13 to v14 in one transaction:

- Drops `remote_outbox_receipts`, `remote_outbox`, `remote_outbox_batches`, `sync_runs` and `sync_cursor`.
- Drops `remote_bindings.journal_issue_id` and `remote_bindings.writer_id`.
- Rebuilds `repository_binding` as a provider-discriminated singleton with `provider in ('linear', 'github')`, Linear columns (`workspace_id`, `team_id`, `project_id`), GitHub columns (`owner`, `repo`, `repository_id`), `audience_policy` (`private-required` default, `public-opt-in` GitHub-only), `revision` and `updated_at`, a CHECK enforcing mutually exclusive per-provider columns, and the `repository_binding_scope` unique index. Existing rows migrate their Linear text values into the new columns; GitHub columns start null.
- Drops `issue_moves.payload_digest` and `issue_sync_state.last_kind_label`.
- Adds nullable cache columns `provider`, `external_id` and `url` to `milestones` with a partial unique index on `(provider, external_id)`.
- Verifies `pragma foreign_key_check` and pre/post row counts for `repository_binding`, `remote_bindings`, `remote_observations`, `remote_issue_identities`, `issue_moves` and `milestones`; a mismatch refuses `store.corrupt` and rolls back.

The closed table and column inventory in `collaboration-store.ts` matches v14 exactly; no compatibility view, alias or legacy reader is kept for the retired tables or columns.

### 2. Remote outbox, adoption and migration ceremony retired

- `packages/engine/src/domains/collaboration/collaboration-migration.ts` and `collaboration-manifest.ts` are deleted, along with `packages/commands/src/families/store-remote-outbox.ts`.
- The command catalogue registers only `store collaboration remote status`, `bind` and `observe`, plus the local collaboration verbs `restore`, `adopt`, `bind`, `show` and `withdraw`. `outbox-*`, `migrate-export`, `remote migrate-admit|migrate-dispatch|migrate-receipt` and `remote adopt-issue` are gone from CLI help, MCP discovery, schema and navigation; there is no compatibility alias.
- `remote` mode is a read-only provider observation cache: `remote status` reports the checked selector, binding, revision, completeness, freshness, provider scope, audience policy and access verdict; `remote bind` verifies one host `ScopeCheck` and creates or advances the cache; `remote observe` accepts a verification plus at most one whole-project snapshot and replaces cache evidence atomically. Observations never adopt or edit issues.
- Business writes in a `remote` checkout (issue capture/occurrence/triage/close/reopen/link, milestone writes, `issue batch`, and `issue-sync`) refuse `collaboration.mode-unavailable` with recovery pointing to native GitHub/Linear editing plus `mstar issue-sync ingest --records <file|->` from a `local`/`mirror` checkout, or to switching mode. When a `remote` checkout has no readable selector, `issue-sync` refuses `remote.selector-unavailable` instead, with recovery naming `mstar store collaboration remote status --harness <abs>` to inspect, restoring canonical origin/selector access or using a `local`/`mirror` checkout to edit natively and run `mstar issue-sync ingest --records <file|->`.
- A remote cache recorded below the current schema is derived observation state; the reviewed `remote bind` replaces it with a staged and verified successor, preserving the previous bytes only inside the replacement window and keeping the replaced generation's store id and epoch. A cache written by a newer build still refuses `store.schema-unsupported`.
- Cross-authority moves compare the frozen `payloadJson` strings directly; the SHA-256 payload digest and `payload_digest` column are retired. `sha256Digest` remains only for non-chain uses such as provenance `sourceHash` and issue-sync request hashing.

### 3. GitHub and Linear as first-class providers

- `repository_binding` is a discriminated union on `provider`. `mstar store collaboration bind` accepts either Linear scope (`--provider linear --workspace-id <uuid> --team-id <uuid> --project-id <uuid>`) or GitHub scope (`--provider github --owner <owner> --repo <repo> --repository-id <numeric-id> --audience-policy private-required|public-opt-in`), always with `--operation <id>` and optional `--expect-store <n>`. `show` reads the binding; absence is `linear.binding-absent`.
- A repository holds one provider binding. Re-confirming the identical scope is a no-op; a different provider or scope refuses `linear.rebind-refused`, so two providers use separate repositories or checkouts. Binding and sync no longer require a `.mstarc [linear]` block.
- Public or non-private GitHub repositories require the existing dual declaration: selector `binding.audiencePolicy: "public-opt-in"` and host `scopeCheck.audiencePolicy: "public-opt-in"`; Linear accepts only `private-required`.
- Remote provider identity remains discriminated: Linear uses lowercase UUIDs; GitHub pairs normalized lowercase `owner`/`repo` slugs with the canonical base-10 numeric `repositoryId` (never `#number`, leading zeros or `node_id`).

### 4. Human-readable issue-sync with a compact marker and optional Artifact Bundle pointer

`mstar issue-sync pending|apply|ingest` is provider-neutral and works for both GitHub and Linear from a `local`/`mirror` checkout:

- **Marker.** Native issue and milestone bodies are human-readable Markdown (keeping semantic sections such as `## Impact` and `## Acceptance`) and end with one last-line metadata marker: `<!-- mstar:issue id=<localId> -->`, or `<!-- mstar:issue id=<localId> bundle=<file://abs-path-or-uri> sha256=<hex> -->` when a bundle pointer is supplied. The codec rejects whitespace, control characters, `-->`, `<!--`, duplicate keys and malformed SHA-256 values with `sync.invalid-input` rather than emitting ambiguous metadata.
- **`pending [--bundle <bundle.tar.gz>]`** reads the binding and local issues, plans one-step `create`, `update`, `close` or `reopen` payloads with title, body, marker, optional bundle pointer and a request hash covering title, normalized body and canonical open/closed state (so a reopen differs from a confirmed close and settles unchanged after a confirmed reopen), and lists unchanged or unconfirmed-create items under `skipped`. `--bundle` accepts only an existing regular `.tar.gz` file produced by `mstar artifact pack` (symlinks, non-regular files and other suffixes are refused) and computes its SHA-256 locally.
- **`apply --results <file|->`** records host-reported `confirmed`, `refused` or `ambiguous` outcomes in `issue_sync_state`; `confirmed` requires a non-empty `externalId`, `refused` stays retryable, and `ambiguous` leaves a create pending with no external id so the next ingest associates it by marker and never plans a duplicate create. There is no run lease, `--run`, `--adopt`, `--release`, `--force-adopt` or `--take-run`.
- **`ingest --records <file|->`** accepts native issue and milestone records. Native issues are upserted into the local read-only cache (`issues` with `identity_key = <provider>:<externalId>`, `provider`, `external_id`, `url`, mapped title/impact/acceptance and disposition); `provider = 'local'` business fields are never mutated. Native milestones are upserted into `milestones` with derived id `ms-<provider>-<externalId>`, mapped status, provider/external_id/url and a free ordinal. A valid last-line marker associates the native issue with its local ledger row and reports content drift without rewriting local content; bundle pointers stay readable in the cached acceptance text. Results are bucketed into `associated`, `cached`, `milestones`, `drift` and `unmanaged`.
- Cached rows are readable through `mstar issue list`, `mstar milestone list` and the unified `mstar view` read-only APIs (`/api/issues`, `/api/milestones`).

### 5. Host-owned I/O boundary

- `packages/engine` and `packages/cli` contain no GitHub or Linear client, token, credential lookup, socket or outbound network request. mstar plans payloads, validates inputs and records receipts; the Host Agent performs every native read and write through its own authorized tools (`gh`, GitHub tools, Linear MCP) and supplies normalized records to `ingest`.
- `issue-sync.*` remains in the maintenance tool profile and the full CLI catalogue; `packages/cli/src/mcp/fold.ts` describes GitHub and Linear coverage.

### 6. Live smoke verification (sanitized)

Owner-authorized live smoke on 2026-12-27 used isolated temporary git repositories and harnesses, a synthetic `mstar artifact pack --role owner-full` bundle (`sha256 d21b6a3e84181a6e2861ba903dcd2511b0efde110135e1d830739d081c9a37ec`), and host-side `gh` / Linear MCP writes:

- **GitHub** `btspoony/mstar-harness` issue `#1461` — `https://github.com/btspoony/mstar-harness/issues/1461` — was created from the pending payload with the marker and bundle pointer, recorded by `apply` as confirmed, read back by `ingest` into the local cache (`provider=github`, bundle pointer retained), and verified through `mstar issue list` and `mstar view` `/api/issues` + `/api/milestones`. It was immediately closed and read back as `CLOSED`; a post-close ingest updated the cached row to its terminal state. Initial ingest reported one content drift because GitHub returned the body with an extra trailing newline (401 vs 402 bytes); request-hash comparison now normalizes trailing newlines/CRLF.
- **Linear** Team `Dev` / Project `mstar-harness` (`P-DEV-4`) issue `DEV-283` — `https://linear.app/42ch/issue/DEV-283/smoke-test-wave-2-lightweight-remote-collaboration-live-check` — was created through the connected Linear MCP with the same marker and bundle pointer, recorded by `apply` as confirmed, read back by `ingest` (`associated: 1`, `cached: 1`, `drift: 0`), and verified through `mstar issue list` and `mstar view`. It was immediately canceled and read back as `Canceled`.
- No other GitHub issue/repository or Linear project/team was touched. The sanitized receipt is stored outside the tracked tree.

## Alternatives considered

- **Keep the SHA-256 comment-chain journal and remote outbox, and add a GitHub adapter.** Rejected: the machine-only journal, send permits, receipts, reconciliation, fork resolution and abandonment states duplicated work the host can own directly, and kept native issue bodies unreadable to humans.
- **Keep the remote outbox and ten-step migration ceremony with only a schema tweak.** Rejected: three outbox tables, migration manifests, window admission and batch settlement preserved a second state machine for a workflow that `issue-sync pending|apply|ingest` now covers in three verbs.
- **Overload Linear columns for GitHub or keep `issue-sync` Linear-only.** Rejected: storing GitHub owner/repository ids in Linear-named columns hides provider discrimination and weakens SQLite constraints; keeping Linear-only sync leaves GitHub as a second-class remote adapter.
- **Embed a full JSON or HTML metadata block in native issue bodies.** Rejected: a compact last-line marker keeps the body human-readable and editable while still carrying the local id and optional bundle pointer; structured JSON in the body would duplicate fields and make manual editing error-prone.
- **Let the engine or CLI call GitHub/Linear APIs directly.** Rejected: credentials, transport and retry policy in the engine violate the host-owned I/O boundary and break zero-network isolation.
- **Keep run leases, `--adopt`/`--release`/`--take-run` and `.mstarc [linear]` prerequisites.** Rejected: a single `issue_sync_state` row per local issue plus marker-based ingest association is sufficient; ambiguous creates are reconciled by marker and never duplicated.
- **Store bundle bytes inside the issue or fetch bundles over the network.** Rejected: a pointer to the existing `mstar artifact pack` `.tar.gz` with a locally computed SHA-256 keeps issues lightweight and verifiable without adding artifact transport to the collaboration lane.

## Consequences

- **Breaking surface.** Schema version advances to `14`; the v13→v14 migration drops the remote outbox, sync run/cursor tables and retired columns. `outbox-*`, `migrate-export`, `remote migrate-admit|migrate-dispatch|migrate-receipt`, `remote adopt-issue`, the `mstar-sync` marker, run leases and `.mstarc [linear]` sync prerequisites are removed with no compatibility aliases. Operators move to `mstar issue-sync pending|apply|ingest` and the provider-discriminated `store collaboration bind` flags.
- **Smaller remote surface.** `remote` keeps only `status`, `bind` and `observe` as a read-only observation cache; all sync writes happen in `local`/`mirror` through `issue-sync`, with the host as the only I/O actor.
- **Human-readable native issues.** Issue bodies remain readable and editable in GitHub/Linear; the marker occupies one last line and carries only the local id plus an optional bundle URI and SHA-256.
- **Accepted limits.**
  - The marker must remain the last line; moving or rewriting it breaks association and surfaces as drift or `unmanaged` rather than guessing by title.
  - Bundle pointers are informational: mstar computes the SHA-256 and records the URI, but does not upload, fetch or verify that the host can resolve the URI later.
  - `ingest` is a one-way read-only cache import and drift report; it never writes remote changes back into local issue business fields.
  - Provider permissions, rate limits, authentication and concurrent-edit behavior remain the host's responsibility. Live smoke proves one issue per target only; it does not establish long-lived permissions, rate limits or concurrent-write behavior.
  - A repository holds one provider binding, so using both GitHub and Linear requires separate repositories/checkouts; changing provider or scope refuses `linear.rebind-refused`.
  - Request-hash comparison normalizes trailing newlines/CRLF to absorb common provider body formatting, but other provider-side normalization still surfaces as drift for operator judgement.
- **Implemented surface.** `packages/engine/src/kernel/collaboration-v14.ts`, `collaboration-store.ts`, `collaboration-identity.ts`, `move-handoff-document.ts`; `packages/engine/src/domains/collaboration/{collaboration-remote.ts,collaboration-remote-read.ts,remote-documents.ts,repository-binding.ts,index.ts}`; `packages/engine/src/domains/issue/issue-sync.ts` and `issue-sync/*`; `packages/engine/src/application/{collaboration-operations.ts,cross-authority-move.ts,issue-batch.ts,issue-use-cases.ts}`; `packages/commands/src/families/{issue-sync.ts,store.ts}` and registration tables; `packages/cli/src/mcp/fold.ts`; `skills/mstar-collaboration/**`; `docs/commands.md`; `docs/specs/architecture/collaboration-authority.md`; `docs/migration-6.0.md`; and `.changes/unreleased/wave2-lightweight-remote-collab.md`.

## Addendum (2026-12-31)

- **Deleted application modules.** `packages/engine/src/application/cross-authority-move.ts` and `packages/engine/src/application/collaboration-operations.ts`, named in the Scope and "Implemented surface" lines above, no longer exist; they were removed with the cross-authority move/cutover and execution-store coupling. The surviving application-layer issue batch and use-case modules are `packages/engine/src/application/issue-batch.ts` and `issue-use-cases.ts` (alongside `issue.ts`, `collaboration-read.ts`, `collaboration-view.ts` and `scaffold.ts`). The v14 collaboration schema, remote `status`/`bind`/`observe` read-only cache boundary, marker-based `issue-sync pending|apply|ingest`, and host-owned provider I/O rules remain standing.
- **Supersession links.** The `Supersedes:` header now points to `docs/adr/archived/architecture/2026-12-22-github-issues-remote-collaboration.md` (archived with this record's `v14` clean cut as replacement) and to the remote-outbox portion of `docs/adr/implemented/architecture/2026-12-02-batch-admission-over-shared-ledger.md` (which stays in `implemented/` for local `issue batch`). `docs/migration-6.0.md` cited above is historical; `v13` → `v14` upgrades follow `docs/migration-7.0.md` (`mstar store upgrade --operator <name>`).
