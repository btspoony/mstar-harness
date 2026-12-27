# GitHub and Linear issue sync

Mode reference for `mstar-collaboration` under `local`/`mirror`. mstar plans payloads and records receipts with no network and no credential; the Host Agent performs every GitHub or Linear read/write through its own tools and returns normalized records. Missing host tools → configure the host's GitHub tools / Linear connector (§ Linear MCP setup).

## Workflow

1. **Binding.** `mstar store collaboration show --harness <abs>` reads the singleton binding; absence is `linear.binding-absent`. Bind with `mstar store collaboration bind --harness <abs> --provider linear --workspace-id <uuid> --team-id <uuid> --project-id <uuid> --operation <id>`, or `--provider github --owner <owner> --repo <repo> --repository-id <numeric-id> --audience-policy private-required|public-opt-in --operation <id>` (optional `--expect-store <n>`). One provider/scope per repository; a different one refuses `linear.rebind-refused`. A `remote` checkout refuses `issue-sync` with `collaboration.mode-unavailable`.
2. **Plan.** `mstar issue-sync pending [--bundle <bundle.tar.gz>] [--harness <abs>]` plans one-step `create|update|close|reopen` payloads: `localId`, `action`, `externalId`, `title`, human-readable Markdown `body` (`## Impact`, `## Acceptance`), `marker` as the last line, optional `bundle`, `requestHash`. `skipped` lists unchanged items and unconfirmed-create residue (never a duplicate create). `--bundle` accepts only an existing regular `.tar.gz` from `mstar artifact pack` (symlinks/non-regular/other suffixes refuse `sync.invalid-input`) and computes its SHA-256 locally.
3. **Write natively.** Create/update/close through the host's GitHub/Linear tools using planned `title` and `body` verbatim, keeping `marker` last: `<!-- mstar:issue id=<localId> -->` or `<!-- mstar:issue id=<localId> bundle=<file://uri> sha256=<hex> -->`. Discover tool names/arguments from the live tool list; never hardcode them.
4. **Record results.** `mstar issue-sync apply --results <file|-> [--harness <abs>]` takes `[{localId, outcome: confirmed|refused|ambiguous, externalId?, url?, remoteUpdatedAt?, cause?}]`. `confirmed` needs non-empty `externalId` and marks the ledger row applied; `refused` is retryable; `ambiguous` keeps a create pending without an external id so the next `ingest` associates it by marker. Returns `items` and `counts` (`applied`/`unconfirmed`/`refused`). No run lease, `--run`, `--adopt`, `--release`, `--force-adopt` or `--take-run`.
5. **Ingest native records.** `mstar issue-sync ingest --records <file|-> [--harness <abs>]` takes `[{kind?: "issue"|"milestone", provider?: "github"|"linear", externalId, url?, title, body?, state, updatedAt, labels?, milestoneId?, name?}]` (default `kind: "issue"` and binding provider; milestones need `name`). Issues upsert into the local read-only `issues` cache (`identity_key = <provider>:<externalId>`, provider/external_id/url, mapped title/impact/acceptance/disposition); milestones upsert into `milestones` as `ms-<provider>-<externalId>` with mapped status, free ordinal, provider/external_id/url, readable via `mstar milestone list` and `mstar view`.

## Decision Rules

- mstar makes no provider call, holds no token, opens no socket; you are the transport.
- Marker lives on the LAST body line only. Encode time: `pending` refuses marker fields with whitespace, control characters, `-->`, `<!--` or an invalid SHA-256 (`sync.invalid-input`, writes nothing). Decode time: `ingest` reads the LAST line only and ignores an unparseable marker (bad syntax, duplicate keys, invalid SHA-256), caching the issue as `unmanaged` with no association. Never associate by title or prose.
- `ingest` never mutates `provider = 'local'` business fields or rewrites local content. Buckets: `associated` (marker linked to ledger), `cached` (native issue upserted), `milestones`, `drift` (content differs from confirmed hash, two remote issues claim one local issue, or marker names an absent/non-local issue — operator judgement), `unmanaged` (no marker). Bundle pointers stay readable in cached acceptance text.
- Binding change mid-command refuses `collaboration.stale-binding`; missing binding/store refuses `linear.binding-absent` with bind recovery. `.mstarc [linear]` is not a binding prerequisite.
- `remote` is a read-only observation cache: edit natively and run `issue-sync ingest` from `local`/`mirror`, or switch mode.

## Evidence

A correct cycle ends with planned items written through host tools and recorded by `apply`, an `ingest` whose buckets name every native record, cached issues/milestones readable via `mstar issue list`, `mstar milestone list` and `mstar view`, local content unchanged by ingest, and ambiguous creates reconciled by marker rather than duplicated.

## Non-Goals

No remote-to-local business field write-back, no import of unmarked issues by title, no remote deletion, no outbox or run-lease ceremony.

## Linear MCP setup

Open when Linear tools must be configured or `mcp__linear__*` tools are absent after `mcp__linear__load_tools`.

### The standard server

- Endpoint `https://mcp.linear.app/mcp` (streamable HTTP); the host's Linear connector owns authorization. `/mcp/readonly` is read-only; writes need the read-write endpoint. Tool names are not versioned upstream: discover them from the live tool list (`mcp__linear__<tool>`).

### DSH specifics

- dsh ships native connector `@deepseek-ai/dsh-linear` (bundle patch row `id: linear`), registering `linear` through `mcpManager` with fixed OAuth credential `mcp-client/linear`; mstar declares no Linear row and holds no Linear token.
- Install (`dsh plugin --profile <profile> add @deepseek-ai/dsh-linear`), enable, then **Connect Linear** on Plugins; sign-out lives there too. A profile holds one `linear` server.
- With `toolLoading: on-demand`, only `mcp__linear__load_tools` appears; load tools before concluding unconfigured. Only absent/disabled connector means unconfigured; a headless profile does not activate it.
