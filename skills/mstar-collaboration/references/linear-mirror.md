# Linear mirror sync

Mode reference for `mstar-collaboration` under a `local`/`mirror` checkout. It requires the host's Linear MCP tools; when the live tool list exposes none, configure the host's Linear connector first. Missing connector → Decision Rules / § Linear MCP setup.

## Workflow

1. `mstar issue-sync pending` — plans the run against this repository's Linear mirror binding with no network (a `local`-mode collaboration store refuses it `collaboration.mode-unavailable`; switching mode is a reviewed authority change, not an `.mstarc` edit on a bound checkout): each item carries `localId`, `operation`, `externalId`, the `payload`, and the `marker`; `skipped` items are unchanged (requestHash equal) and cost no tool call; `unresolved` items need reconciliation first.
2. Create/update each planned item through the host's Linear tools using its payload verbatim, keeping the `marker` as the LAST line of the description.
3. `mstar issue-sync apply --results - --run <runId>` — `--run` is required and must be the `runId` `pending` returned; feed one entry per item: `{localId, outcome: confirmed|refused|ambiguous, externalId?, remoteUpdatedAt?, cause?}`. `confirmed` names the remote issue; `refused` is provably undelivered (retryable); `ambiguous` was sent but unconfirmed — a create keeps its pending residue and the next ingest associates it by marker, never a second create. The report echoes your `outcome` words in `items[]`; `counts` groups the ledger states (`applied`/`unconfirmed`/`refused`).
4. `mstar issue-sync ingest --records -` — feed a listing your Linear tools returned (`[{externalId, url, title, description, state, priority, labels, updatedAt}]`); the marker in each description decides the bucket.

## Decision Rules

- mstar makes no Linear call, holds no Linear credential, opens no socket. You are the transport; tool names and arguments come from the live tool list.
- One run per binding: `pending` holds the run lease until `apply`; a second `pending` is refused `sync.run-held`. Results naming no run, or another run, refuse `sync.run-held` and record nothing — a result from an earlier attempt is reconciled with `ingest` or `--adopt`. `--take-run` replaces a holder you confirmed dead (a live holder's in-flight call cannot be recalled), records no results, and is used with an empty list before re-planning; a cycle that planned nothing (empty `items`, every `skipped`) is completed with `apply --run <runId> --results -` carrying `[]`, and a run opened under another destination or author refuses `collaboration.stale-binding`.
- `ingest` buckets: `associated` (ledger now knows the remote issue), `drift` (remote content no longer matches the confirmed hash, or two remote issues claim one local issue — operator judgement, nothing rewritten), `foreign` (another git author's clone of this repo), `orphan` (local issue absent here), `unmanaged` (no marker / retired marker / another repo — never adopted by title or description). No local issue is ever created, updated or closed.
- `--release <localId>` clears a pending create without a remote id — safe only after an `ingest` showed no issue carrying its marker; the ledger refuses the release only when the row is not such a pending-without-id residue, so it cannot see whether you ran `ingest`; `--adopt <localId>=<issueUrl|externalId>` records an identity the operator confirmed; `--force-adopt <localId>` replaces an established one.
- No Linear tools → DSH: the native `@deepseek-ai/dsh-linear` connector is absent or disabled — install/enable it in the profile, then **Connect Linear** on the Plugins page. With `on-demand` loading, first call `mcp__linear__load_tools`. Other hosts: configure their Linear MCP server. Details → § Linear MCP setup.
- `linear.repo-unresolved` → add an `origin` remote or set `[linear] repo=` in `.mstarc`; `linear.author-unresolved` → set `git config user.name` / `user.email`.

## Evidence

A correct run ends with: every planned item either written through your Linear tools and recorded by `apply` (report outcomes match what you sent), and an `ingest` whose buckets name every remote issue in the listing; no local issue content changed by ingest; unresolved/ambiguous items left as residue with their named recovery, never duplicated by a second create.

## Non-Goals

No remote-to-local field write-back, no import of unmarked Linear issues, no remote deletion — mstar only plans, records, and associates.

## Linear MCP setup

Open when the host's Linear tool set must be configured, or a mirror run reports no `mcp__linear__*` tools even after `mcp__linear__load_tools`.

### The standard server

- Endpoint: `https://mcp.linear.app/mcp` over streamable HTTP; the host's Linear connector owns its authorization.
- The hosted server's read-only variant (`/mcp/readonly`) exists for read-only work; the mirror's create/update steps need the read-write endpoint.
- The tool list is NOT versioned upstream: discover tool names and arguments at runtime from the live tool list; never hardcode them. Tools appear as `mcp__linear__<tool>` on MCP hosts.

### DSH specifics

- dsh ships the native connector `@deepseek-ai/dsh-linear` (bundle patch row `id: linear`), which registers the `linear` server through the shared `mcpManager` with the fixed OAuth credential `mcp-client/linear`. mstar declares no Linear row and holds no Linear token.
- Install it into the profile (`dsh plugin --profile <profile> add @deepseek-ai/dsh-linear`), enable it, then **Connect Linear** on the Plugins page; sign-out lives there too. A profile must hold exactly one `linear` server.
- With `toolLoading: on-demand` (the default), the live list shows only `mcp__linear__load_tools`; load the tools through it before concluding Linear is unconfigured.
- Only an absent or disabled connector means unconfigured: install/enable it and Connect Linear — there is no mstar-owned fallback. A headless profile does not activate it (it needs `mcpManager`).
