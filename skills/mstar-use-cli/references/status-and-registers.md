# Coordination documents and registers

Harness process authority belongs to native engine domain writers and their current actor, scope and state contracts. Recorded document versions are provenance, not replacement credentials. This file records lifecycle verbs, the collaboration issue lane (open items) and its reviewed migration/activation lifecycle; legacy file-era residual registers are historical migration sources only.

Field schemas, section meanings and per-document semantics are owned by `mstar-artifacts`; the capture duty and the historical register's migration mapping by `mstar-project-governance`; phase and close semantics by `mstar-iteration`. What follows is the CLI face.

For ordinary lifecycle intents use the owning public verb rather than replacing a snapshot as a setup step. Current authority derives coherent projections and action-local prerequisites; protected documents have no raw byte-version replacement recipe here. Preserve an `applied` or `partial` receipt and resolve only its outstanding conflict; do not treat partial success as a mutation-free refusal.

For the collaboration issue lane, discover JSON shapes with `mstar-harness schema CaptureInput`, `OccurrenceInput`, `IssueTriage`, `ClosureEvidence`, and `IssueLink` before `issue add|occurrence|triage|close|waive|duplicate|supersede|link` (the corresponding verb help owns flags). `ClosureEvidence` has disposition-specific required fields; use the schema rather than guessing from a prior refusal. Issue reads/export need no write payload. Plan-scoped `issue-add` and `issue-close` are separate authority routes, not substitutes for the unscoped actor's explicit operation and issue-revision inputs.

Complete synthetic `CaptureInput` example (adapt evidence, timestamp and semantic keys to the observed finding; do not copy this observation into a live store):

```json
{
  "title": "Example failed boundary",
  "kind": "bug",
  "severity": "medium",
  "impact": "A user cannot finish the example operation",
  "acceptance": "The operation succeeds for the valid boundary input",
  "sourceIdentity": "example-report:case-1",
  "rootCauseKey": "example-boundary-handling",
  "acceptanceKey": "valid-boundary-operation",
  "occurrenceKey": "example-run-1",
  "sourceKind": "review",
  "location": "src/example.ts:42",
  "observedBehavior": "Valid boundary input was rejected",
  "evidence": ["example scoped observation"],
  "discoveredAt": "2026-01-01T00:00:00Z"
}
```

## The execution authority and its historical import sources

ACTIVE root/workflow/plan/merge-exclusion/session authority is `{HARNESS_DIR}/store.db` (`execution_*`), read through `mstar status validate` / `mstar plan status` and written only through public workflow/plan verbs.
The object-first execution entries compose the verbs above: `plan run`, `plan status`, `plan done`, `workflow status`, `workflow resume`, `workflow close` and `workflow cleanup`. The superseded ids are no longer published; `plan prepare`, `workflow evidence`, `workflow.delivery-anchors`, `workflow.compass-ref` and `workflow-note append` stay independently callable. The files below are **read-only history**: execution state is active-only, so no importer reads them. Public persist and engine `ArtifactKind` accept `review` and `json` only.

The two retained import files — root `{HARNESS_DIR}/status.json` and workflow `{WORKFLOW_DIR}/<workflow-id>/snapshot.json` — and what each one holds (root registry; one lifecycle's blocks) → **`mstar-project-governance`** `mstar-project-governance/references/migration-source-shapes.md`.

The root register is a registry, not a plan store: plan rows live in `execution_plans`; open findings live in store issues.

A third legacy shape — legacy `projects/<id>/residuals.json` project registers — is **migration history only**: the 6.0 release candidate rc.2 has no reader or writer for it, so a repository still holding file-era registers migrates them with `mstar store migrate` on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading to the 6.0 release candidate rc.2; no command maintains it (see § Open items and § Store lifecycle).

## Protection levels

**Active file-route guard first** — raw root/snapshot/session-file writes and deletes refuse `execution.direct-write-refused`; reads refuse `execution.consumer-not-ready`, including canonical generic-file aliases. Do not retry via `persist json`; use the public verb.

**Unconditionally retired** — the `residuals` kind is not an input of `mstar persist` at all, so the parser-level admission refuses it with exit `2`, `command.invalid-input`; project residual registers are migration history, not a live persist read/write surface. The root/snapshot file kinds are outside the persist surface entirely — it accepts `review` and `json` only. Open findings use issue verbs.

**Unprotected** — the review envelope kind and unrelated generic files. They keep the ordinary put / get / list / delete contract, delete is an idempotent no-op when absent, and there is no confirmation prompt. A review envelope is not a coordination document: its schema and validation belong to the review workflow's owning skill; the store face only persists and reads it.

Enumeration reflects what exists: listing a kind prints its stored keys, one per line ascending, with no header, and an empty kind prints nothing and exits `0`. A missing backing file lists as empty rather than erroring.

## Protected document writes

Use the supported lifecycle action for the current authority, not a raw protected-document replacement recipe. Root/snapshot/session files and retired residual registers have no live replacement writer. A digest or `absent` is historical information, not a mandatory mutation flag or consumed byte-CAS token. Current semantic validation, native transactions/CAS, numeric revisions, active execution tokens and genuine delivery merge exclusion remain separate requirements; there is no application file/directory mutex.

## Lifecycle close

Closing one finished lifecycle is a single verb whose work has a fixed order:

1. consult the registered delivery kind and its recorded evidence;
2. write terminal workflow state in the ACTIVE execution store;
3. unregister the root entry, idempotently.

```sh
# the coordinator's own reference plus the workflow's full execution token
mstar workflow close --workflow <id> --session-ref <wire> \
  --expect <full-execution-token> --operation <id> --reason <text> [--harness <absolute-path>] [--json]
```

Read the action-local receipt: the close acts on store rows, not file bytes, and a refusal leaves the protected documents unchanged.

- dangling leases or unfinished plan rows refuse;
- incomplete or absent delivery evidence for the registered kind refuses, and the workflow row stays running with its root entry still registered;
- a **coordinated** workflow refuses a session-less close — it reports that the workflow is coordinated and that the close needs the authority that owns it. Only that workflow's own coordinator can close it; a plan session's reference is not sufficient. The close carries its own reason; the retired file-route `--ended-at` input is a usage refusal.
- An uncoordinated workflow closes with or without the coordinator's authority.

Failure between steps 2 and 3 is reported as a partial close. A re-run finishes it, and a fully closed retry rewrites nothing. The close verb is the lifecycle route for a finished workflow: the protected staging files refuse the generic delete face, and the removed residual-archival command fails and names the issue disposition that replaced it.

## Lifecycle reopen

A `failed` or `stopped` lifecycle returns to `running` on the SAME id through `mstar workflow resume`; a `completed` lifecycle is never reopened and keeps `workflow.reopen-completed` with no override:

```sh
mstar workflow resume --workflow <id> --reason <text> [--attestation <absolute-json>] \
  [--expect <terminal-token>] [--operation <id>] [--harness <absolute-path>]
```

The header keeps its identity anchors, plan rows, session rows and retained operation receipts, and the workflow re-enters the ACTIVE registry. Reopening is an explicit operator authorization: `--reason` is recorded, and the recovery-scope document is GENERATED from the reopen's own recorded facts (operator = the calling session, `authorizationRef` = the replay id, an empty `stoppedSessions` because nothing is revoked); `--attestation <absolute-json>` is an optional 1:1 override of that generated document. A supplied override is self-reported operator evidence — its structure is validated, the operator's authorization is never verified against whether the host process was running at that time. `--expect` is the closed header's terminal token; `mstar status validate` publishes that header as an identity row (`data.authority.terminalUnregistered[]`, or `data.authority.terminalAdoptions[]` for an adopted close) carrying only `id`, `status` and `revision`, never the token. Omitting `--expect` is safe: the verb reads the token from the authority and passes it as the CAS itself. The transition binds no coordinator: resume ownership afterwards through the ordinary bind/recover route.

## Lifecycle discard

`mstar workflow cleanup --workflow <id> --reason <text> [--operation <id>] [--expect <revision>]` deletes one terminal lifecycle's execution rows. The header must be `completed`/`failed`/`stopped` and unregistered; a `completed` lifecycle is deleted only after the discard re-reads the promotion its close proved: a `development` plan needs the close's delivery evidence (`consultDeliveryEvidence` returns no violation) plus every row `Done`; an `iteration` needs every row `Done` with a `completion` record (QC + PM Acceptance); a `verification/report-only` plan needs a non-empty registered `completion_policy` plus every row `Done` with a `completion` record; `failed`/`stopped` needs no promotion. The delete and the discard's own replay receipt commit in one transaction, so an identical retry replays and a different operation id answers `workflow.discard-unknown` once the header is gone. Git documents and collaboration work items are untouched. Refusals: `workflow.discard-not-terminal` → finish through `mstar workflow close`; `workflow.discard-promotion-missing` → only a missing `delivery.compound` on a `development` lifecycle is recoverable, recorded with `mstar workflow evidence --workflow <id> --file <absolute-json> --reason <text>` (the payload's `reason` member is required when the outcome is `skipped`); a row `status`/`completion` gap, an unregistered `delivery_kind`, a missing branch anchor and an absent `completion_policy` have no mutating recovery on a terminal header — preserve the header and escalate; `workflow.discard-composite-open` → abandon the listed composite; `execution.header-revision-conflict` → re-read `status validate` and retry with its revision.

## Open items: the collaboration issue lane

Open findings are issues in the repository's collaboration lane (`collaboration.db`, or the verified observation cache under `remote`); legacy project registers are migration history only (the 6.0 release candidate rc.2 has no reader; migrate on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading). The capture contract, its authorization and the migration mapping live in **`mstar-project-governance`「Issue capture」** — this file only names the transport.

- **Capture** is plan-scoped (`mstar plan issue-add`; `--session-ref`/`--operation` under the caller's independently acquired `--session-id`/`sessionId`, the execution token supplied only as an explicit constraint — on plan operations an omitted one is derived by the engine from the plan's own read; the report names the DB-assigned issue ids and revisions) or unscoped (`mstar issue add`). A recurrence appends an occurrence to the existing issue instead of opening a second one.
- **Close** is a separate authorized act with a terminal disposition: `mstar plan issue-close` on the plan's own linked issue (`--issue`, `--disposition`, `--expect-issue`), or `mstar issue close|waive|duplicate|supersede` unscoped. Each mutation is CAS-guarded by the issue revision.
- **Removed plan aliases:** residual-add/residual-close are absent, not a compatibility/refusal path. Use issue-add/issue-close under the coordinator; no second findings store. The retired backlog verbs retain their independently documented refusal surface.
- **Reading is not a rollup of the registers.** `mstar status tech-debt` prints the collaboration lane's open-issue rollup and `mstar status findings-cleanup <plan-id>` enforces the plan's mode over its **linked open issues**; a missing, corrupt or staged lane refuses (exit 1) instead of reporting an empty rollup.

## Store lifecycle: migration, activation, retirement

`store init` creates a fresh active execution store and establishes the repository's collaboration authority. `store upgrade --operator <name>` advances an admitted older collaboration lane's schema ladder, or establishes the lane for this scope when none exists; it never imports or upgrades execution state. Neither verb needs a routine `activate` afterwards. The sequence below is the **staged register-migration** route; `activate` consumes its reviewed apply receipt and its attestation (generated from live facts, or supplied explicitly as an override), not an init receipt. Initialization semantics → `mstar-conventions`.

**When no store exists**, a consumer command refuses `store.not-initialized` (exit 1) instead of falling back to file state. Recovery names the bootstrap paths and the remaining disposition: a genuinely empty workspace runs `mstar harness init` then `mstar store init`; a workspace whose only historical inputs are execution-era (`status.json`, workflow snapshots) retires them and publishes a fresh collaboration lane with `mstar store init --discard-legacy --harness <absolute-path>`; an `iterations/` index is collaboration-bearing and first needs the reviewed legacy-input retirement steps the refusal lists before the same discard; file-era residual registers are not read or moved here — migrate them with `mstar store migrate` on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading to the 6.0 release candidate rc.2; and a workspace without an ACTIVE store cannot execute a plan — it bootstraps one first and the gates still apply.

```sh
mstar store migrate --out <path>              # default: read-only preview manifest (writes no DB)
mstar store migrate --apply --manifest <path> # the explicit reviewed apply → staged store
mstar store backup --out <path>               # verified collaboration image + manifest; store.db is never part of it
mstar store activate --manifest <path> --operator <name>      # the barrier; --attestation is an optional override
mstar store retire --manifest <path>          # moves the reviewed legacy sources under a ledger
```

- **`migrate` auto-discovery/preview of file-era residual registers is retired in the 6.0 release candidate rc.2** (the verb reads no legacy register and returns no manifest; migrate file-era repositories on the 5.0 release line or the 6.0 release candidate rc.1 before upgrading). An already reviewed manifest still applies via `mstar store migrate --apply --manifest <path>` into a staged collaboration lane; ordinary mutations remain refused until activation. Legacy project registers stay migration history and are never a live capture path.
- **`backup`** copies the ACTIVE collaboration lane with `VACUUM INTO` into a verified image beside its manifest and reopens the copy read-only; the execution store's `store.db` is never part of a backup. The image supplies its own identity and row facts; independently sampled live counts do not freeze time. Ordinary docs/logs/notes are neither frozen nor copied as transactional authority.
- **`activate`** is the barrier. It requires the reviewed apply receipt to be the **final** one, a compatible-consumer attestation (generated from the executing consumer's live facts plus the quiesced rows this epoch bump invalidates, or supplied explicitly as an override — never session credentials), the invoking `--operator`, and a verified collaboration backup; the state flip, the epoch increment and the receipt commit in one transaction. Ordinary mutations work only afterwards, and every command checks epoch and state.
- **`retire`** moves the reviewed legacy registers and index sections into `{HARNESS_DIR}/archived/store-migration/<receipt-id>/` under a resumable per-item ledger, checking active identity, epoch, current paths and item state and preserving copy-before-remove ordering. Content-digest changes alone do not refuse retirement or replay. An unreviewed register path still refuses `store.legacy-write-detected`; resume uses current item/path/state facts and archive presence, not recorded-byte equality.

Execution migration apply/activate/retire requests take no `manifestHash`; activation takes no `coverageDigest`. Generated manifest/coverage digests are historical diagnostics only. Use current verb help for the remaining actor, authorization, identity, path, state and numeric revision inputs; no digest-confirmation flag or replacement seal is required.

**Execution state is active-only.** There is no execution import, export, backup, restore or schema upgrade: a discarded execution store is replaced by a fresh `mstar store init`; an unsupported or unreadable store is never repaired in place — preserve its bytes and evidence, then recover in a fresh same-repository clone (create `<clone>/.mstar`, `mstar store collaboration adopt --harness <clone>/.mstar --expect-store <id>`, `mstar harness init <clone>`, `mstar store init --harness <clone>/.mstar`). Issue and milestone records and the repository Linear binding are collaboration authority and are recovered only through `mstar store collaboration restore` (a verified collaboration image) or the bound provider under `remote`. A store that still holds collaboration rows must publish that lane with a release or build compatible with its recorded generation and have the handoff verified before its file is removed. A staged execution store refuses ordinary mutations and authority-shaped reads with `store.not-active`; only its authority state is displayed.

**Fresh-store failure phases.** `store.publication-failed` preserves the OS cause and means no store was published at the canonical path: fix the named filesystem condition (permissions, space or hard-link support) and retry the same entry, or select a supported filesystem with `--harness`. `store.publication-barrier-failed` reports a published, complete store whose name is not confirmed durable, while this attempt's staging name is retained as the fallback reference to those bytes. `store.created-handle-failed` means the store was created and published but opening its handle failed; the diagnostic preserves that actual cause and the authority state and retirement status it published, and the complete store remains. A STAGED discard continues with `mstar store init --discard-legacy`, which reuses the published store and its ledger; a plain ACTIVE initialization cannot repeat create-only `store init` and continues with `mstar status validate`. `store upgrade` advances only the collaboration schema and is never a store-init continuation. Do not delete the published store or retained sources.

**Readiness guidance (not an action).** These are the readiness checks an operator performs *before* a live activation; running a documentation or source task performs none of them, and no stored flag stands in for them. Activation is an authorized ops act under a recorded, bounded authorization covering the affected installed CLI/plugin upgrades or reloads; credentials and unrelated global configuration stay out of scope. Ready means every compatible consumer is quiesced and then reloaded, upgraded or explicitly excluded, and old software is kept out by that operational barrier — a marker, a chmod or a missing register cannot stop an old binary. If a host cannot reload safely, **stop at that host's exact manual-restart step**, have the user restart, then re-check entrypoint, runtime, version and session identity read-only before activating. Execution stays **unavailable** until an ACTIVE authority exists: a staged store serves no ordinary mutation, a workspace without a store bootstraps (`mstar harness init` + `mstar store init`, or `mstar store init --discard-legacy` when only execution-era inputs remain) and a workspace without an ACTIVE store stays non-executable until it publishes one; the historical input files are migration sources, never live execution authority. A below-floor runtime or missing capability refuses actionably rather than falling back to JSON.

## Authorization

The protected writes are authorized, not merely gated:

- every coordinated authority mutation uses the transport that owns it — the scope's execution token plus an independently acquired caller identity — rechecked inside its native transaction;
- **a reference and a token are not credentials a caller declares or forwards.** The active reference is a lookup into stored session rows; it grants nothing without the independently acquired caller the engine compares in its own transaction. Both the reference and every token stay with the coordinator or PM session: handing one to a leaf executor, or restating a token in a leaf's assignment, is a scope violation regardless of intent;
- **no resume stands in for recovery**, and no recovery stands in for a fresh bind: a stopped owner is replaced by the recovery verb that owns its authority, never by a copied id, a restarted launcher or a hand-edited record;
- the store face's own escape hatches are narrowed: an injected store cannot serve the coordinated surface, and the protected kinds refuse the direct faces entirely.
