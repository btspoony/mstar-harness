# ADR: Add GitHub Issues as a host-mediated remote collaboration provider

Status: implemented — the discriminated Linear/GitHub remote provider contract, immutable GitHub identity rules, five-capability mapping, public-repository opt-in policy, host-owned I/O boundary, and v13 collaboration store schema are locked as the standing decision; live GitHub permissions and rate limits remain outside controlled-fixture evidence.
Archived: 2026-12-31 — superseded by lightweight v14 native GitHub/Linear remote collaboration
Superseded-by: docs/adr/implemented/architecture/2026-12-27-lightweight-remote-collaboration.md

Date: 2026-12-22

Scope: `packages/engine/src/kernel/collaboration-identity.ts`, `packages/engine/src/kernel/collaboration-store.ts`, `packages/engine/src/kernel/collaboration-repository-scope.ts`, `packages/engine/src/kernel/move-handoff-document.ts`, `packages/engine/src/domains/collaboration/remote-documents.ts`, `packages/engine/src/domains/collaboration/collaboration-remote.ts`, `packages/engine/src/domains/collaboration/collaboration-remote-read.ts`, and `skills/mstar-collaboration/references/remote-provider.md`.

## Problem

Host-mediated `remote` collaboration currently hard-codes Linear at every boundary:

- `CollaborationSelectorBinding` accepts only `provider: "linear"` with UUID fields (`workspaceId`, `teamId`, `projectId`, `journalIssueId`, `writerId`).
- `remote_bindings` and `repository_binding` enforce `check (provider = 'linear')` in the v12 schema, with Linear-named NOT NULL columns (`workspace_id`, `team_id`, `provider_project_id`).
- `remote-documents.ts` and `move-handoff-document.ts` validate every provider identity with the Linear UUID pattern (`LINEAR_ID`).
- `collaboration-remote.ts` requires `privateAudience: true` unconditionally, leaving no explicit, auditable policy for public or non-private GitHub repositories.

Repositories that track work in GitHub Issues rather than Linear cannot adopt `remote` collaboration without either running a second tracker or falling back to a local database that cannot survive replacement clones or isolated sandboxes. Widening the provider check by overloading Linear columns or accepting mutable issue numbers (`#42`) and titles would break cross-clone identity stability, lose database-level invariants, and blur the distinction between mutable display fields and immutable provider records.

## Decision

The `remote` collaboration lane supports two host-mediated providers through a strict discriminated union (`provider: "linear" | "github"`), with a clean-cut v13 schema, immutable provider identifiers, an explicit public-repository opt-in policy, and unchanged host-owned I/O isolation.

### 1. Discriminated-union provider identity and scope

Every selector binding, provider scope, provider issue identity, and cache binding discriminates on `provider`:

```ts
export type AudiencePolicy = "private-required" | "public-opt-in";

export type LinearSelectorBinding = Readonly<{
  provider: "linear";
  workspaceId: string;     // LINEAR_ID (lowercase UUID)
  teamId: string;          // LINEAR_ID (lowercase UUID)
  projectId: string;       // LINEAR_ID (lowercase UUID)
  journalIssueId: string;  // LINEAR_ID (lowercase UUID)
  writerId: string;        // LINEAR_ID (lowercase UUID)
}>;

export type GitHubSelectorBinding = Readonly<{
  provider: "github";
  owner: string;                 // normalized lowercase GitHub owner login
  repo: string;                  // normalized lowercase GitHub repository name
  repositoryId: string;          // GITHUB_ID (immutable REST numeric id / GraphQL databaseId as decimal string)
  journalIssueId: string;        // GITHUB_ID (immutable issue id, never issue.number)
  writerId: string;              // GITHUB_ID (immutable user/bot/app account id)
  audiencePolicy?: AudiencePolicy; // defaults to "private-required" when omitted
}>;

export type CollaborationSelectorBinding =
  | LinearSelectorBinding
  | GitHubSelectorBinding;
```

Corresponding scopes and issue identities follow the same discriminant:

- Linear scope: `{ provider: "linear", workspaceId, teamId, projectId }`; issue identity adds `issueId` (`LINEAR_ID`).
- GitHub scope: `{ provider: "github", owner, repo, repositoryId }`; issue identity adds `issueId` (`GITHUB_ID`).

Identifier rules separate MStar-owned UUIDs from provider-owned entity identifiers:

| Identifier class | Format rule | Applies to |
| --- | --- | --- |
| MStar-owned UUID | `LINEAR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/` | `operationId`, `eventId`, `migrationId`, `batchId`, `attemptId`, `conflictOperationId`, and the UUID suffix of `issueRef` (`mstar:issue:<uuid>`) |
| Linear entity ID | `LINEAR_ID` | `workspaceId`, `teamId`, `projectId`, `journalIssueId`, `writerId`, `issueId`, `recordId`, and Linear `destinationIssueId` |
| GitHub immutable ID | `GITHUB_ID = /^[1-9][0-9]{0,19}$/` | `repositoryId`, `journalIssueId`, `writerId`, `issueId`, `recordId`, and GitHub `destinationIssueId` (canonical base-10 string of GitHub's globally unique REST `id` or GraphQL `databaseId` — never `#number`, `issue.number`, leading zeros, `node_id` mixed with numeric IDs, or title) |
| GitHub navigation slug | `owner`: `/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/`; `repo`: `/^[a-z0-9._-]{1,100}$/` (rejecting `.`, `..`, and trailing `.git`) | Normalized lowercase display/routing metadata paired with immutable `repositoryId` |

Choosing canonical decimal database IDs as the single GitHub ID format eliminates cross-host mismatch where one host records a REST numeric `id` and another reconciles by a GraphQL `node_id` for the same object. `move-handoff-document.ts` keeps `operationId` and `issueRef` strictly UUID-based while widening `destinationIssueId` to `z.union([uuidId, githubId]).nullable()` so cross-authority moves carry either provider's immutable issue identity unambiguously.

Scope equality (`sameScope`) compares:

- Linear: `provider`, `workspaceId`, `teamId`, `projectId`.
- GitHub: `provider`, `repositoryId` (plus matching normalized `owner`/`repo` during bind verification so a renamed repository is surfaced deliberately rather than silently re-targeted; `repositoryId` remains the authoritative identity key across renames).

### 2. SQLite schema migration v13 (`collaboration-github-provider`)

`COLLABORATION_MIGRATIONS` advances from v12 (`collaboration-repository-scope`) to v13 (`collaboration-github-provider`), and `DECLARED_COLLABORATION_SCHEMA_VERSION` advances in lockstep to `13`. The migration is a clean cut with no compatibility shims and no overloaded columns:

1. **`repository_binding`** — replaces `check (provider = 'linear')` with `check (provider in ('linear', 'github'))`:

```sql
create table repository_binding_v13(
  id integer primary key check (id = 1),
  provider text not null check (provider in ('linear', 'github')),
  workspace text not null,
  team text not null,
  remote_project text not null,
  revision integer not null check (revision > 0),
  updated_at text not null
);
insert into repository_binding_v13(id, provider, workspace, team, remote_project, revision, updated_at)
  select id, provider, workspace, team, remote_project, revision, updated_at
  from repository_binding;
drop table repository_binding;
alter table repository_binding_v13 rename to repository_binding;
create unique index repository_binding_remote on repository_binding(provider, workspace, remote_project);
```

When `repository_binding.provider = 'github'`, the columns record `workspace = owner`, `team = repo`, and `remote_project = repositoryId`. The existing `issue-sync` mirror remains Linear-only until a separate decision expands it.

2. **`remote_bindings`** — widens `provider`, introduces explicit nullable GitHub scope columns, persists `audience_policy`, enforces mutually exclusive per-provider column sets in SQLite, and replaces the single scope index with partial unique indexes per provider:

```sql
pragma defer_foreign_keys = ON;
create table remote_bindings_v13(
  generation integer not null check (typeof(generation) = 'integer' and generation > 0),
  selector_commit text not null,
  provider text not null check (provider in ('linear', 'github')),
  workspace_id text,
  team_id text,
  provider_project_id text,
  github_owner text,
  github_repo text,
  github_repository_id text,
  journal_issue_id text not null,
  writer_id text,
  audience_policy text not null default 'private-required'
    check (audience_policy in ('private-required', 'public-opt-in')),
  verified_at text not null,
  verification_json text not null,
  primary key (generation),
  check (
    (provider = 'linear'
      and workspace_id is not null and team_id is not null and provider_project_id is not null
      and github_owner is null and github_repo is null and github_repository_id is null
      and audience_policy = 'private-required')
    or
    (provider = 'github'
      and workspace_id is null and team_id is null and provider_project_id is null
      and github_owner is not null and github_repo is not null and github_repository_id is not null)
  )
);
insert into remote_bindings_v13(
  generation, selector_commit, provider, workspace_id, team_id, provider_project_id,
  github_owner, github_repo, github_repository_id,
  journal_issue_id, writer_id, audience_policy, verified_at, verification_json
)
  select
    generation, selector_commit, provider, workspace_id, team_id, provider_project_id,
    null, null, null,
    journal_issue_id, writer_id, 'private-required', verified_at, verification_json
  from remote_bindings;
drop table remote_bindings;
alter table remote_bindings_v13 rename to remote_bindings;
create unique index remote_bindings_linear_scope
  on remote_bindings(generation, provider, workspace_id, provider_project_id)
  where provider = 'linear';
create unique index remote_bindings_github_scope
  on remote_bindings(generation, provider, github_repository_id)
  where provider = 'github';
```

All existing v12 `linear` rows upgrade losslessly with GitHub columns `null` and `audience_policy = 'private-required'`. Child tables (`remote_observations`, `remote_issue_identities`, `remote_outbox`, `remote_outbox_batches`) retain their `generation` foreign key to `remote_bindings(generation)` unchanged; `pragma defer_foreign_keys = ON` and a post-copy `pragma foreign_key_check` verify integrity before commit. `CARRIED_BINDING_COLUMNS` in `collaboration-store.ts` carries all v13 columns (`generation, selector_commit, provider, workspace_id, team_id, provider_project_id, github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, audience_policy, verified_at, verification_json`).

In `COLLABORATION_KEY_LAYOUT_V13`:

- `repository_binding.checks`: `check (id = 1)`, `check (provider in ('linear', 'github'))`, `check (revision > 0)`.
- `remote_bindings.notNull`: `generation`, `selector_commit`, `provider`, `journal_issue_id`, `audience_policy`, `verified_at`, `verification_json` (the per-provider scope columns are enforced NOT NULL conditionally by the table `CHECK`).
- `remote_bindings.uniqueIndexes`: `{ columns: ["generation", "provider", "workspace_id", "provider_project_id"], where: "where provider = 'linear'" }` and `{ columns: ["generation", "provider", "github_repository_id"], where: "where provider = 'github'" }`.
- `remote_bindings.checks`: `check (typeof(generation) = 'integer' and generation > 0)`, `check (provider in ('linear', 'github'))`, `check (audience_policy in ('private-required', 'public-opt-in'))`, plus the mutually exclusive provider-column invariant.

### 3. Five-capability mapping onto GitHub Issues

| Capability | GitHub Issues contract | Verification and failure behavior |
| --- | --- | --- |
| `fullRead` | Traverse every issue in the bound repository, every issue's comments, and every comment on `journalIssueId` using complete cursor/page pagination (including closed issues). Record traversal start as `asOf`. | Any incomplete stream submits `coverage: { kind: "partial", stream: "issues" \| "comments" \| "journal", nextCursor, code }`; never truncate silently or treat an incomplete read as zero findings. |
| `appendOnly` | Carry `issue-create` as the genesis canonical `RemoteEvent` JSON in the created issue's body (`recordId === identity.issueId`, preserving the existing `issue-create` receipt invariant). Carry every `issue-adopt`, `issue-replace`, and `repository-replace` as a new append-only comment on the target issue or `journalIssueId` (`recordId === comment.id`). Never rewrite prior comments or use the editable issue body as the sole journal for updates. | Each event records `version`, `repoKey`, `operationId`, sorted SHA-256 `parents`, and `change`. The host verifies immutable comment/issue `id`, author provenance (`author.id`), and edit indicators (`updated_at > created_at` / GraphQL `lastEditedAt`). Any canonical SHA-256 digest mismatch or broken `parents` link invalidates the read with `remote.unsafe-fidelity` or leaves reconciliation `unconfirmed` / `conflict`. |
| `exactLookup` | Enumerate the bound repository's issues and full comment history (including superseded events) by immutable `repositoryId` and match both (a) canonical SHA-256 digest of the stored `RemoteEvent` equals the frozen `event` digest from `outbox-show`, and (b) target binding equals the intent's immutable target (`issueId` or `journalIssueId`). Never fetch only by `#number` or title. | Unique match confirms the attempt with that record's immutable `GITHUB_ID`; zero matches stay `unconfirmed`; multiple matches stay `unconfirmed` (ambiguous, no blind retry). |
| `fieldFidelity` | Carry native GitHub fields (`nativeTitle`, `nativeStatus` such as `open`/`closed`, `providerUpdatedAt`) strictly separate from the `mstar` extension event JSON. Pass the existing `portableValue` credential/path guard unchanged. | GitHub `closed` state never closes or alters an MStar disposition. Unmarked issues stay `mstar: null` (`provider-only`) until explicitly adopted by exact immutable `issueId`. |
| `privateAudience` | A private GitHub repository satisfies `privateAudience: true` natively. A public or non-private GitHub repository reports `privateAudience: false` verbatim. | By default (`audiencePolicy: "private-required"`), `privateAudience: false` refuses `bind` and `observe` with `remote.unsafe-fidelity`. Only the explicit dual-declaration opt-in in § 4 admits a public repository, while `fullRead`, `appendOnly`, `exactLookup`, and `fieldFidelity` remain mandatory `true`. |

**Comment-mutability evaluation.** GitHub issue comments and issue bodies are server-side mutable and deletable by authorized authors and repository administrators. That mutability does **not** irreconcilably break `appendOnly` or `exactLookup`, because Linear's issue descriptions and comments share the exact same third-party mutability boundary (neither platform provides hardware WORM storage). Under MStar's contract, `appendOnly` is a protocol and content-integrity invariant:

- An edited event comment or genesis body changes its canonical SHA-256 digest immediately, so it cannot falsely match `exactLookup` during lost-response reconciliation (fails closed as `unconfirmed`), and any child event citing its original digest in `parents` detects a broken chain.
- Host-side checks on `updated_at > created_at` / `lastEditedAt` and `author.id` surface post-create tampering on unreferenced tips.
- A deleted event comment fails closed: any checkout holding a prior confirmed receipt detects the missing `recordId` on the next `observe`, and any child referencing it fails chain integrity; during reconciliation, a deleted comment yields zero matches (`unconfirmed`), never a false confirmation or blind duplicate send.

The honest limit matches Linear: client-side SHA-256 chains cannot prevent a repository administrator with delete/rewrite access from truncating an unreferenced tail before a brand-new clone with no prior receipt reads it. Mitigating that residual requires platform permissions (dedicated writer bot/app account, restricted repository access, audit logs) — outside the engine itself.

### 4. Explicit opt-in policy for public or non-private GitHub repositories

Public/non-private GitHub repositories are refused by default and admitted only through an explicit, visible, dual-declared opt-in:

1. **Selector declaration.** `authority.json` carries `binding.audiencePolicy: "public-opt-in"` on the reviewed GitHub selector binding (omission means `"private-required"`). Linear bindings accept only `"private-required"` (or omission).
2. **Host acknowledgment.** The `scopeCheck` submitted to `remote bind` and `remote observe` carries optional `audiencePolicy?: "private-required" | "public-opt-in"` alongside `outcome.capabilities.privateAudience: false` (never falsifying `privateAudience: true`).
3. **Dual-declaration gate.**

| Selector `audiencePolicy` | Host `scopeCheck.audiencePolicy` | Host `privateAudience` | Outcome |
| --- | --- | --- | --- |
| `"private-required"` (default) | omitted / `"private-required"` | `true` | Accepted |
| `"private-required"` (default) | omitted / `"private-required"` | `false` | Refuse `remote.unsafe-fidelity` — make the repository private and re-verify, or publish a reviewed selector with `binding.audiencePolicy: "public-opt-in"` and resubmit `scopeCheck` with `audiencePolicy: "public-opt-in"` |
| `"private-required"` (default) | `"public-opt-in"` | `false` | Refuse `remote.unsafe-fidelity` — host opt-in alone never overrides a private-required selector; publish a reviewed selector with `binding.audiencePolicy: "public-opt-in"` first |
| `"public-opt-in"` | omitted / `"private-required"` | `false` | Refuse `remote.scope-mismatch` — resubmit a fresh `scopeCheck` explicitly declaring `audiencePolicy: "public-opt-in"` |
| `"public-opt-in"` | `"public-opt-in"` | `false` | Accepted; persists `audience_policy = 'public-opt-in'` in `remote_bindings` |
| `"public-opt-in"` | any | `true` | Refuse `remote.scope-mismatch` — the repository is now private; rotate the reviewed selector back to `"private-required"` |
| Linear binding with `"public-opt-in"` | any | any | Refuse `remote.unsafe-fidelity` — `public-opt-in` applies only to GitHub bindings |

4. **Persistence and visibility.** `remote_bindings.audience_policy` stores `'public-opt-in'` verbatim alongside the binding row, and `verification_json` retains `audiencePolicy: "public-opt-in"` with `privateAudience: false`. `remote status` surfaces `project.audiencePolicy` (`"private-required" | "public-opt-in"`) and `project.privateAudience` (`boolean | null`) on every call so operators and agents always see when issue content and MStar event JSON are publicly readable. All other four capabilities (`fullRead`, `appendOnly`, `exactLookup`, `fieldFidelity`) remain mandatory `true`, and `portableValue` continues rejecting credentials, tokens, URL userinfo, and filesystem paths.

### 5. Host-owned I/O isolation

This decision preserves the host-owned I/O boundary without exception:

- Zero GitHub token, credential, Octokit dependency, REST client, GraphQL client, or outbound network transport lives in `packages/engine` or `packages/cli`.
- The Host Agent executes every GitHub Issues read and write through its own authorized GitHub tools, feeding validated input documents to `remote bind`, `remote observe`, `remote outbox-*`, and `remote migrate-*`.
- Controlled-host fixture verification matches the bar established for Linear. Live GitHub permissions, organization policies, GraphQL/REST rate limits, and secondary abuse limits remain explicitly disclosed as outside controlled-fixture evidence until an authorized operational acceptance run verifies them.

## Alternatives considered

- **Overload Linear's `workspace_id` / `team_id` / `provider_project_id` columns for GitHub.** Rejected: storing a mutable owner slug in `workspace_id` and a repository ID in `provider_project_id` breaks SQLite-level type/nullability guarantees, invites accidental UUID checks on GitHub records, and obscures which provider owns a row.
- **Accept GitHub `#number` or GraphQL `node_id` interchangeably alongside numeric IDs.** Rejected: `#number` is repository-local and mutable across transfers; mixing numeric `id` and `node_id` breaks deterministic `exactLookup` and `scope-mismatch` comparisons across two hosts addressing the same issue or comment.
- **Store the repository journal and issue updates by editing one issue body.** Rejected: rewriting a single issue body destroys prior event history, weakens append-only conflict detection, and makes concurrent updates overwrite one another without a fork trail.
- **Relax `privateAudience` silently for public GitHub repositories or infer opt-in from repository visibility.** Rejected: silently publishing MStar finding details, stack locations, or provenance links to a public repository is an unacceptable disclosure risk; opt-in must require explicit dual declaration and remain visibly surfaced in `remote status`.
- **Add an Octokit / GitHub REST client inside `packages/engine` or `packages/cli`.** Rejected: duplicates the split credential/transport failure mode previously removed for Linear and breaks the zero-network isolation invariant of the engine and CLI.
- **Reject GitHub Issues outright because comments are mutable on the server.** Rejected: Linear comments and descriptions carry the same server-side mutability; content-addressed SHA-256 `head`/`parents` chains, immutable IDs, edit-timestamp checks, and fail-closed `unconfirmed` reconciliation uphold the same contract.

## Consequences

- **One provider boundary, two adapters.** Both Linear and GitHub share the same selector lifecycle, outbox state machine, canonical event digest chain, batch migration loop, cross-authority move protocol, and zero-network engine boundary; only identity validation, SQLite scope columns, and `audiencePolicy` branch on `provider`.
- **Lossless v12 → v13 upgrade for existing stores.** Every existing local, mirror, and Linear remote store advances cleanly to v13 with `audience_policy = 'private-required'` and `null` GitHub columns. Below-current remote caches continue to follow the existing reviewed `remote bind` replacement rule rather than in-place migration when holding unsettled intents.
- **Implemented surface.** This change implements:
  - `packages/engine/src/kernel/collaboration-identity.ts` (discriminated union binding, `GITHUB_ID`/slug parsing, `audiencePolicy`, `DECLARED_COLLABORATION_SCHEMA_VERSION = 13`),
  - `packages/engine/src/kernel/collaboration-github-provider.ts` (new v13 migration SQL + runner + key layout, registered in `collaboration-store.ts`),
  - `packages/engine/src/kernel/collaboration-store.ts` (`COLLABORATION_MIGRATIONS` v13, v12 historical inventory retention, `CARRIED_BINDING_COLUMNS`),
  - `packages/engine/src/kernel/move-handoff-document.ts` (shared `uuidId` / `githubId` / `remoteProviderRecordId` for `destinationIssueId`),
  - `packages/engine/src/domains/collaboration/remote-documents.ts` (discriminated `providerScope`, `providerIssueIdentity`, `scopeCheck` with optional `audiencePolicy`),
  - `packages/engine/src/domains/collaboration/collaboration-remote.ts` and `collaboration-remote-read.ts` (provider-aware bind/observe/outbox/receipt/reconcile/status, dual-declaration opt-in gate, `audiencePolicy` + `privateAudience` in `remote status`),
  - `packages/engine/src/application/cross-authority-move.ts` and tests (GitHub provider fixtures and `remote.unsafe-fidelity` / `public-opt-in` refusal + recovery tests),
  - `skills/mstar-collaboration/references/remote-provider.md`, `docs/specs/architecture/collaboration-authority.md`, and `.changes/unreleased/<slug>.md`.
- **Accepted limits.**
  - GitHub comments and genesis issue bodies remain mutable/deletable by authorized GitHub users and admins; SHA-256 `head`/`parents` chains, immutable IDs, author checks, and `updated_at`/`lastEditedAt` detect tampering and fail closed, but cannot prevent an admin from truncating an unreferenced tail before a fresh clone with no prior receipt reads it.
  - Public repositories using `public-opt-in` expose issue bodies, comments, and MStar extension JSON to anyone who can read the repository; `portableValue` reduces accidental credential/path leaks but cannot enforce semantic confidentiality of finding descriptions.
  - Live GitHub permissions, fine-grained token scopes, secondary rate limits, and organization audit behavior remain unverified until separately authorized operational acceptance.
  - Repository renames change `owner`/`repo` while keeping `repositoryId` constant; `remote bind` requires a reviewed selector update when normalized `owner`/`repo` diverges so stale navigation metadata is never left behind silently.
