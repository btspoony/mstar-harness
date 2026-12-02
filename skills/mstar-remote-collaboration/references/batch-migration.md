# Remote batch migration

Open when `mstar store collaboration migrate-export`, `remote migrate-admit` or `remote migrate-receipt` is due, or a window refuses. `remote` below means `mstar store collaboration remote`. The document catalog is execution state and is never carried; the manifest carries issues (with their five history members) and milestones. mstar makes no provider call — the host appends and reports.

## Window loop

1. **Export before the bind retires the lane.** In the `local`/`mirror` checkout, `mstar store collaboration migrate-export --harness "$HARNESS" --project "$PROJECT" --migration-id "$MIGRATION" --out "$MANIFEST"` reads one deferred snapshot and publishes create-only; a `remote` checkout refuses `collaboration.mode-unavailable`. Exit 0 and `{manifestDigest, issues, milestones, sourceRevision}` appear only after the publish; an existing `--out` refuses `migration.output-exists` byte-identically, any publish failure refuses `migration.publish-failed`, and a non-zero exit is never a success. Identity, timestamps, revision, milestone ids and history are preserved. `--migration-id` names one migration of one source snapshot, not one attempt: use a new id only for a new migration. A live recorded item's changed content refuses `remote.operation-conflict`; a provably-unsent `abandoned` item is recovered under the SAME migration/item key at `attempt + 1` with the content present then (a new `manifestDigest`), never by switching ids.
2. **Bind and observe.** Nothing sends before a reviewed `bind` and one complete, fresh observation of the bound project.
3. **Admit one window.** `remote migrate-admit --harness "$HARNESS" --project "$PROJECT" --input "$MANIFEST" --from "$INDEX"` admits at most 100 items from that one observation. Without milestones the window holds 100 issues (`--from 0`, then `--from 100`, …); with a milestone set present the set counts as one item and rides only with `--from 0`, so the first window is 99 issues + the milestone item and the next starts at `--from 99` (later windows are 100 issues). Keys are `(migrationId, issueRef)` and `(migrationId, milestones)`; the permit lists every window item as `replayed` or `outstanding`, and `{kind: "state"}` means every item already has an outcome. Only the window is validated, so earlier windows' bound effects are expected; a foreign binding collision refuses `remote.scope-mismatch`, and an unsettled intent outside this migration refuses `remote.dispatch-refused` with `ahead`/`aheadState` — except a conflict a confirmed repair has merged.
4. **Host appends.** Perform each permit's frozen request in array order: one `issue-create` per issue carrying its `issueRef` and complete subject (the host creates the native issue and writes the event into its description — no pre-created unmarked issue and no `adopt-issue` round trip), and one `project-replace` for the milestone set carrying no catalog payload. Record identity follows § Provider record handoff.
5. **Receipt.** `remote migrate-receipt --harness "$HARNESS" --input "$RECEIPT"` settles every per-item outcome in one transaction and invalidates the observation base at most once; a partial receipt is legal. Then `observe` once and admit the next window.
6. **Replay.** The same `(migrationId, from)` never sends a recorded item twice: `confirmed`/`unconfirmed`/`enqueued` replay by state, and only a provably-unsent `abandoned` item is admitted under the SAME key at `attempt + 1` with a fresh operation id and the content present now. `unconfirmed`/`conflict` items are settled through the outbox verbs before a replay reports them.

## Per-item recovery

| Durable state | Recovery |
|---|---|
| `confirmed` | none |
| `unconfirmed` | `outbox-reconcile` by the record's unique digest; never a second send |
| `conflict` | `outbox-resolve`, dispatch the replacement with its fork observation, `outbox-receipt` |
| `not-sent` | `outbox-abandon`; re-run the window to admit that item under the next attempt |
| host crashed before receipt | `outbox-pending`; replay the same admission for `{batchId, attemptId}`, then settle each with `outbox-reconcile` or a partial `migrate-receipt` |
| next window | `observe` once after the invalidation, then `migrate-admit --from <next>` |

## Refusals and prerequisites

- `migration.output-exists` / `migration.publish-failed` — the export published nothing; the existing `--out` is byte-identical and no success receipt exists. Re-run with a free path.
- `remote.scope-mismatch` — the item's `issueRef` is already bound by another operation: the observation is the wrong input. Re-export from the source, or settle the owning operation; no second intent is frozen.
- `store.upgrade-composite-open` — `store upgrade` refused a prepared legacy `execution-register`/`execution-import` reservation. Release each named operation with `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>`, then retry `mstar store upgrade --operator <name>`.
- `collaboration.upgrade-required` — this checkout's remote cache predates the batch schema; a remote lane is repaired by a reviewed `remote bind`, never by `store init`/`store upgrade`.
