# ADR: Model bulk explicitly — batch admission over the shared outbox ledger, and one transactional local issue batch
Status: implemented — bounded remote migration admission and settlement reuse the per-item outbox, and `issue batch` composes every single-authority issue mutation in one collaboration transaction.
Date: 2026-12-02
Scope: remote bulk migration, bounded batch admission, and the local issue batch verb.

## Problem

Both sides of the [authority boundary](2026-11-21-collaboration-state-authority.md) had only a single-item protocol, and each broke when the work was genuinely bulk.

Under `remote`, every confirmed receipt discards the whole project observation, and every dispatch needs a fresh traversal within a sixty-second window. Migrating a project of two hundred issues one item at a time therefore costs two hundred observations and two hundred receipts — hours of provider round trips for sixteen adoptions, quadratic in the item count. Milestones lost identity on the way, because the steady-state milestone writer mints a new id and stamps `createdAt` at migration time.

Under `local`, every issue mutation needed its own CLI invocation, although the handle-taking bodies already existed and one composed-transaction precedent showed the shape. Triageing two hundred findings meant two hundred invocations, each its own transaction; there was no way to add an issue and link another to it atomically, and no public verb composed the bodies. Two of them were inline and could not be composed at all.

Stretching the single-item protocol would have made either problem worse: an `outbox-dispatch --batch N` over steady-state intents admits `issue-replace` items whose base is a record head, so one confirmation moves the next item's base; eight separate batch verbs would duplicate one transaction frame eight times and still could not be atomic across mixed operations.

## Decision

**Bulk is modeled, not stretched.** Each side of the boundary gets its own batch, shaped by what that side's authority can admit.

**Remote: batch admission and settlement over the shared per-item outbox ledger.** Every migrated item is an ordinary `remote_outbox` intent with the ordinary states and the ordinary recovery; the batch adds only two things — admission under one observation, and settlement in one transaction.

| Verb | Checkout | Contract |
| --- | --- | --- |
| `mstar store collaboration migrate-export --harness <abs> --project <id> --migration-id <uuid> --out <abs>` | `local`/`mirror`, before `remote bind` retires the lane | One read snapshot of every issue with its five history members and every milestone; published create-only to `--out` (`migration.output-exists` when the path is taken). Exit 0 is reported only after the publish. |
| `mstar store collaboration remote migrate-admit --harness <abs> --project <id> --input <manifest\|-> [--from <index>]` | `remote` | One complete observation authorizes one bounded window: every outstanding item is frozen as its own intent in one transaction, and a batch permit is returned. |
| `mstar store collaboration remote migrate-receipt --harness <abs> --input <batch-receipt\|->` | `remote` | Every per-item outcome is settled in one transaction, and the observation base is invalidated once. |

- **Bounded windows.** `REMOTE_MIGRATION_BATCH_LIMIT` is 100 items per admission. A manifest that carries milestones spends one slot of its first window on the milestone set (it rides only with `--from 0`): that window is 99 issues plus the milestone item and the next starts at `--from 99`. A manifest without milestones fills the first window with 100 issues and the next starts at `--from 100`.
- **Keyed by item, addressed by attempt.** A migration intent is addressed by its key (`<migrationId>:<issueRef>`, or `<migrationId>:milestones`) in `remote_outbox.migration_key`. Its operation id derives from the key and an attempt number, `1 + ` the highest attempt already recorded for that key. An item whose attempt ended `abandoned` was provably never sent (`outbox-abandon` refuses a sent one) and is re-admitted under the next attempt; `unconfirmed`, `confirmed` and `conflict` items are never re-admitted and are reported by their recorded state.
- **Validation is window-scoped.** Admission examines exactly the requested window plus the migration's own recorded rows. An observation that already carries an earlier window's effects is the expected input to the next window. A not-recorded item whose `issueRef` the observation already binds is a foreign identity collision (`remote.scope-mismatch`) and nothing is frozen.
- **Recorded content is immutable for a live attempt.** A manifest that edits an item already recorded under the same key refuses `remote.operation-conflict`; changed content travels under a new `--migration-id`.
- **FIFO holds, with one exemption.** An unsettled intent of the binding outside this migration refuses `remote.dispatch-refused` — unless it is a `conflict` whose `resolved_by` chain reaches a confirmed repair the observation carries as its single current head. A completed repair never blocks a later window; a withdrawn one still does.
- **One receipt, one invalidation.** `migrate-receipt` proves batch membership and the admission attempt, settles each item through the single-item settlement body, and invalidates the observation base once. No fresh observation is required to submit.
- **Identity and history are preserved.** `IssueRef`, timestamps, revision and all five history members are carried, including `issue_project_moves.recorded_at`. Milestones are one `project-replace` whose subject is `{projectId, milestones: observed + source}`, with source ids, timestamps and revision and no document catalog.

**Local: one `issue batch` verb, every composable body.** `mstar issue batch --file <manifest|-> --operation-id <id> --actor <role>` runs `add`, `occurrence`, `triage`, `close`, `reopen`, `move`, `link` and `assign-milestone` in one collaboration `BEGIN IMMEDIATE` with one store-revision advance and one receipt. The manifest is bounded by `ISSUE_BATCH_LIMIT` (100); an item's `id` may be `"$<index>"`, naming the issue an earlier `add` in the same manifest produced. A manifest that moves or assigns a milestone must carry `expectStore`, which CAS-pins the whole batch and is part of the replay identity. Any item refusal rolls back every item and the batch row, keeping the body's own code and gaining the item's `index`. `delete` is not an operation: removing an issue is `{op: "close", disposition: "obsolete", evidence}`, the audited closure the store already defines. The batch is `local`/`mirror` only and refuses `collaboration.mode-unavailable` under `remote`; a cross-authority move stays single-item, because its destination lane cannot be opened inside the transaction.

**Issue payload schemas are engine-owned.** `packages/engine/src/issue-payload-schema.ts` holds the field registry, its zod projection and the batch manifest schema. Every public issue entry — single-item and batch — validates through it before a store opens, and the command package imports and publishes it rather than building its own. A malformed payload is `issue.invalid-payload` with the failing paths; a closure-evidence rule failure keeps `issue.invalid-disposition`.

## Alternatives considered

- **A new `remote_migration_items` table with its own state machine.** It would re-implement the outbox's state machine, exact-event receipt proof, digest-lookup reconciliation and fork resolution, and two recovery rule-sets would drift. Rejected.
- **`outbox-dispatch --batch N` over steady-state intents.** It admits `issue-replace` items whose base is a record head; one confirmation moves the next item's base. Rejected.
- **Per-item admission.** One observation per item is the quadratic cost being removed. Rejected.
- **Whole-manifest admission.** An unbounded lost-response window, one receipt document of unbounded size, and no way to resume partway. Rejected in favour of bounded windows that are each independently recoverable.
- **Caller-minted operation ids, or one derived id per item.** Caller-minted ids re-freeze confirmed items on a re-run; a single derived id replays an `abandoned` row forever and the item never migrates. Rejected for key-plus-attempt ids.
- **A batch limit flag.** A configuration surface nobody asked for. Rejected; the limit is a constant.
- **Eight batch verbs.** They duplicate the transaction frame eight times and cannot be atomic across mixed operations such as moving one issue, obsoleting another and adding and linking a third. Rejected; the single-item verbs remain for one-off writes.
- **A `delete` operation or alias.** A row delete would orphan occurrences, provenance, transitions and relations and erase the audit trail the `obsolete` disposition exists to keep. Rejected.
- **A best-effort batch with per-item savepoints and a partial receipt.** No requirement asks for it, and a partial outcome would have to be reported as something other than success. Rejected; the batch is all-or-none.
- **A commands-owned batch schema.** It leaves every engine-API caller without nested validation and needs a second hand-written validator that drifts from the registry. Rejected.
- **Stretching `issue batch` to `remote` in the same change.** Each remote operation needs its own replacement-event design and `move` needs its own remote event. Deferred as a tracked follow-up; it depends on nothing here being redone.

## Consequences

- **Migration cost is linear in windows, not quadratic in items.** Two hundred issues without milestones fit two windows of 100 — two observations and two receipts. With a milestone set the first window carries the milestone item and 99 issues, so the same project takes three windows (99 + 100 + 1), three observations and three receipts; the provider appends are the work itself either way.
- **Every item keeps its ordinary recovery.** `outbox-reconcile` for an `unconfirmed` item, `outbox-resolve` → `outbox-dispatch` → `outbox-receipt` for a `conflict`, `outbox-abandon` then a re-admitted window for a provably unsent one, and a partial `migrate-receipt` after a host crash. No second recovery rule-set exists.
- **A host may pipeline windows.** Earlier windows do not block later ones, because validation is window-scoped; each batch receipt settles its own members.
- **The first window is one item shorter only when milestones ride with it.** With a milestone set the first window holds 99 issues and operators advance with `--from 99`; without one it holds 100 and operators advance with `--from 100`.
- **A re-export is a new migration.** History event ids are minted per export, so a new export under the same `--migration-id` conflicts by design; changed content travels under a new id.
- **Admission and settlement are synchronous inside one SQLite transaction each.** A full window measures at about a second; the bound is what keeps that true.
- **Remote `issue batch` is not delivered.** Under `remote` the verb refuses by name; the tracked follow-up is the second consumer of batch admission.
- **Retired public helpers.** The hand-written issue validation helpers no longer exist; an out-of-tree consumer validates through `parseIssuePayload` / `issuePayloadSchema`.
- **Admission refusals name their recovery.** A FIFO refusal names the intent to settle, a collision names the `issueRef` and its owner, a content conflict names the recorded operation and the new-id route, and a batch item refusal names its index.
