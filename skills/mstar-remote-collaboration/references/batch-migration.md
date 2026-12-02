# Remote batch migration

Open when `mstar store collaboration migrate-export`, `remote migrate-admit`, `remote migrate-dispatch` or `remote migrate-receipt` is due, or a window refuses. `remote` below means `mstar store collaboration remote`. The document catalog is execution state and is never carried; the manifest carries issues (with their five history members) and milestones. mstar makes no provider call — the host appends and reports.

## Window loop

1. **Export before the bind retires the lane.** In the `local`/`mirror` checkout, `mstar store collaboration migrate-export --harness "$HARNESS" --project "$PROJECT" --migration-id "$MIGRATION" --out "$MANIFEST"` reads one deferred snapshot and publishes create-only; a `remote` checkout refuses `collaboration.mode-unavailable`. Exit 0 and `{manifestDigest, issues, milestones, sourceRevision}` appear only after the publish; an existing `--out` refuses `migration.output-exists` byte-identically, any publish failure refuses `migration.publish-failed`, and a non-zero exit is never a success. Identity, timestamps, revision, milestone ids and history are preserved. `--migration-id` names one migration of one source snapshot, not one attempt: use a new id only for a new export.
2. **Bind and observe.** Nothing is admitted before a reviewed `bind` and one complete, fresh observation of the bound project. Admission re-proves that observation inside its own transaction, so an aged-out observation freezes nothing.
3. **Admit one window.** `remote migrate-admit --harness "$HARNESS" --project "$PROJECT" --input "$MANIFEST" --from "$INDEX"` freezes at most 100 items from that one observation and issues **no permit**. Without milestones the window holds 100 issues (`--from 0`, then `--from 100`, …); with a milestone set present the set counts as one item and rides only with `--from 0`, so the first window is 99 issues + the milestone item and the next starts at `--from 99` (later windows are 100 issues). Keys are `(migrationId, issueRef)` and `(migrationId, milestones)`; the receipt lists every window item as `replayed` or `outstanding` and names the batch. Every outstanding item is `enqueued` with no attempt id, so an item frozen here is provably unsent. Only the window is validated, so earlier windows' bound effects are expected; a foreign binding refuses `remote.scope-mismatch` (an abandoned intent never owns one), and any unsettled intent outside this migration refuses `remote.dispatch-refused` unless its conflict reaches a confirmed repair the observation carries as its single head — or as a confirmed child of that repair.
4. **Dispatch the batch.** `remote migrate-dispatch --harness "$HARNESS" --batch "$BATCH"` issues the window's ONE permit and records a distinct attempt id per item in the same transaction. Perform nothing before it: an `enqueued` item has never been sent. A refused dispatch (`remote.dispatch-refused`, e.g. the observation expired while the window waited) sends nothing and leaves every item `enqueued`.
5. **Host appends.** Perform each permit's frozen request in array order: one `issue-create` per issue carrying its `issueRef` and complete subject (the host creates the native issue and writes the event into its description — no pre-created unmarked issue and no `adopt-issue` round trip), and one `project-replace` for the milestone set carrying no catalog payload. Record identity follows § Provider record handoff.
6. **Receipt.** `remote migrate-receipt --harness "$HARNESS" --input "$RECEIPT"` settles every per-item outcome in one transaction and invalidates the observation base at most once; a partial receipt is legal. Then `observe` once and admit the next window.
7. **Replay.** The same `(migrationId, from)` never freezes a second intent: `confirmed`/`unconfirmed`/`enqueued` replay by state, and only a provably-unsent `abandoned` item is admitted under the SAME key at `attempt + 1` with a fresh operation id and the content present now. A batch dispatch replays the SAME permit and attempt ids while no item of the batch holds a receipt; once one does, it answers state only. `unconfirmed`/`conflict` items are settled through the outbox verbs before a replay reports them.

## Per-item recovery

| Durable state | Recovery |
|---|---|
| `enqueued` (admitted, never dispatched) | provably unsent: `migrate-dispatch --batch <id>` issues the permit, or `outbox-abandon` then re-run the window under the next attempt |
| `confirmed` | none |
| `unconfirmed` | `outbox-reconcile` by the record's unique digest; never a second send |
| `conflict` | `outbox-resolve`, dispatch the replacement with its fork observation, `outbox-receipt` |
| `not-sent` | `outbox-abandon`; re-run the window to admit that item under the next attempt |
| host lost the admission response | re-run the same `migrate-admit --from <i>`: it answers the same batch and item states, and no permit exists yet |
| host lost the dispatch response | re-run `migrate-dispatch --batch <id>` before any receipt → identical permit and attempt ids |
| host crashed after dispatch, before receipt | `outbox-pending`; settle each with `outbox-reconcile` or a partial `migrate-receipt` |
| next window | `observe` once after the invalidation, then `migrate-admit --from <next>` |

## Refusals and prerequisites

- `migration.output-exists` / `migration.publish-failed` — the export published nothing; the existing `--out` is byte-identical and no success receipt exists. Re-run with a free path.
- `remote.scope-mismatch` — the item's `issueRef` is already bound by another operation: the observation is the wrong input. The refusal names the owning operation, or `owner: null` when only an abandoned intent carries the reference. Re-export from the source, or settle the owning operation; no second intent is frozen.
- `remote.dispatch-refused` with `reason: "batch-item"` — `outbox-dispatch` was addressed to a batch item. Dispatch the whole batch with `migrate-dispatch --batch <id>`; a single-item permit never sends it.
- `collaboration.observation-stale` — the observation the window sampled aged out before its transaction committed; re-observe the whole scope and re-run the same window.
- `store.upgrade-composite-open` — `store upgrade` refused a prepared legacy `execution-register`/`execution-import` reservation. Release each named operation with `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>`, then retry `mstar store upgrade --operator <name>`.
- `collaboration.upgrade-required` — this checkout's remote cache predates the batch schema; a remote lane is repaired by a reviewed `remote bind`, never by `store init`/`store upgrade`.
