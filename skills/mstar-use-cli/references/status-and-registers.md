# Coordination documents and registers

Harness process authority belongs to the file-native run ledger, the collaboration lane and Git. Recorded document versions are provenance, not replacement credentials. This file records lifecycle verbs, the collaboration issue lane and its reviewed migration lifecycle; legacy file-era registers are historical migration sources only.

Field schemas, section meanings and per-document semantics are owned by `mstar-artifacts`; the capture duty and the historical register's migration mapping by `mstar-collaboration`; phase and close semantics by `mstar-iteration`. What follows is the CLI face.

For ordinary lifecycle intents use the owning public verb rather than replacing a snapshot as a setup step. Preserve an `applied` or `partial` receipt and resolve only its outstanding conflict; do not treat partial success as a mutation-free refusal.

For the collaboration issue lane, discover JSON shapes with `mstar schema CaptureInput`, `OccurrenceInput`, `IssueTriage`, `ClosureEvidence`, and `IssueLink` before `issue add|occurrence|triage|close|waive|duplicate|supersede|link` (the corresponding verb help owns flags). Issue reads/export need no write payload.

## The execution authority and its historical files

File-native run state lives in `{HARNESS_DIR}/runs/<id>/ledger.json`, read through `mstar run status --run <id>` or `mstar status snapshot` (read-only; no path option) and written only through `mstar run init|track|land|archive`. Active run tracks carry worktree, branch, owned paths, PR and landing facts. Issues, milestones and provider bindings live in the collaboration lane (`collaboration.db`, or the bound provider under `remote`).

Root `{HARNESS_DIR}/status.json`, workflow snapshots and legacy `projects/<id>/residuals.json` registers are retained migration history only: no reader or live writer exists. A repository still holding file-era registers uses the published prior release line bridge in `docs/migration-6.0.md` before upgrading; no command maintains them. Public persist and engine `ArtifactKind` accept `review` and `json` only.

## Protection levels

**Protected authority** — raw writes to `store.db` / `collaboration.db` bytes and retired coordination documents are refused by host write gates; use the public verbs. Do not retry via `persist json`.

**Unconditionally retired** — the `residuals` kind is not an input of `mstar store` at all, so admission refuses it with exit `2`, `command.invalid-input`. Open findings use issue verbs.

**Unprotected** — review envelopes and unrelated generic files keep the ordinary put / get / list / delete contract; delete is an idempotent no-op when absent. A review envelope is not a coordination document: its schema and validation belong to the review workflow's owning skill.

## Lifecycle close

Closing one finished run is a single verb:

```sh
mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text> [--harness <absolute-path>]
```

`archive` reads `runs/<id>/ledger.json`, marks the run terminal and writes `ledger.md` atomically. An active live `merge.lock` refuses with `run.merge-lock-active`; inspect the run with `mstar run status --run <id>`. Track scope is recorded with `mstar run track --run <id> --track <track-id> --worktree <abs> --branch <branch>`. The ledger is the authority, never hand-edit it.

## Open items: the collaboration issue lane

Open findings are issues in the repository's collaboration lane (`collaboration.db`, or the verified observation cache under `remote`); legacy project registers are migration history only. The capture contract and its authorization live in **`mstar-collaboration`「Issue capture」** — this file only names the transport.

- **Capture** is unscoped (`mstar issue add`) with explicit `--actor`, `--operation-id` and payload/file; a recurrence appends an occurrence via `mstar issue occurrence` instead of opening a second issue.
- **Close** is a separate authorized act with a terminal disposition: `mstar issue close|waive|duplicate|supersede` (issue CAS `--expect-issue`). Removed plan aliases are absent, not a compatibility path.
- **Reading is not a rollup of the registers.** `mstar issue tech-debt` prints the collaboration lane's open-issue rollup and `mstar issue list` reads open issues; a missing, corrupt or staged lane refuses (exit 1) instead of reporting an empty rollup.

## Store lifecycle: bootstrap, collaboration upgrade, backup and recovery

`mstar store upgrade --operator <name>` advances an admitted older collaboration lane's schema ladder, or establishes the lane for this scope when none exists; it never imports or upgrades execution state. `mstar store backup --out <path>` copies the ACTIVE collaboration lane into a verified image beside its manifest. File-era execution inputs and residual registers use the published prior release line bridge in `docs/migration-6.0.md` before upgrading.

**When no collaboration lane exists**, a consumer command refuses `collaboration.not-initialized` (exit 1) instead of falling back to file state. Recovery names the bootstrap paths: `mstar harness init` then `mstar store upgrade --operator <name>`; a workspace holding file-era inputs uses the published prior release line bridge first. Issue and milestone records and the repository Linear binding are collaboration authority and are recovered only through `mstar store collaboration restore` (a verified collaboration image) or the bound provider under `remote`.

```sh
mstar store backup --out <path>               # verified collaboration image + manifest; store.db is never part of it
```

- **File-era migration verbs are retired** (`store migrate`, `store activate`, `store retire`, `store init` are unknown commands); migrate file-era repositories on the published prior release line described in `docs/migration-6.0.md` before upgrading.
- **`backup`** copies the ACTIVE collaboration lane with `VACUUM INTO` into a verified image beside its manifest and reopens the copy read-only. The image supplies its own identity and row facts. Ordinary docs/logs/notes are neither frozen nor copied as transactional authority.

## Authorization

The protected writes are authorized, not merely gated:

- every collaboration authority mutation uses the transport that owns it (issue CAS and operation ids); a CLI command run from a feature worktree derives the control root through Git; an MCP call must name it explicitly;
- **a reference and a token are not credentials a caller declares or forwards**; never hand a bearer session id or token to a leaf executor;
- coordinator verbs belong to main-worktree residency, or to the recorded delivery worktree for delivery-merge steps; running them from a product checkout is a precondition failure.
