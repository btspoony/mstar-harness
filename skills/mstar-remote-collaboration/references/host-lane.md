# Remote host lane reference

Open when executing one lane step, discovering a verb's input document, or recovering a refusal. `remote` below means `mstar store collaboration remote`; every call carries `--harness "$HARNESS"` with the addressed checkout's absolute harness directory, and every step's envelope is read before the next action.

## Lane commands

| Step | Command | What the envelope proves |
|---|---|---|
| Status | `mstar store collaboration remote status --harness "$HARNESS" [--project "$PROJECT"]` | `selector` (`commit`/`generation`/`phase`), this checkout's `binding` state, and per project `revision`, `completeness`, `freshness`, `scope`, `outcome`; reads nothing from the provider and creates nothing |
| Bind | `mstar store collaboration remote bind --harness "$HARNESS" --input "$BIND"` | One positive access check per selected project was accepted; an unbound cache was created or advanced |
| Execution lane (only when this checkout needs execution state) | `mstar store init --harness "$HARNESS"` | An execution store for this checkout; it never establishes, extends or repairs provider authority — the accepted bind alone does |
| Observe | `mstar store collaboration remote observe --harness "$HARNESS" --input "$OBSERVATION"` | One project's evidence was replaced atomically; `completeness: partial` stays partial, a negative check records invalidation |
| Adopt | `mstar store collaboration remote adopt-issue --harness "$HARNESS" --project "$PROJECT" --issue "$PROVIDER_ISSUE_UUID" --operation "$OPERATION_UUID" --input "$ADOPTION"` | One reviewed intent is frozen under `--operation`; `state: enqueued` is the durable fact, not adoption |
| Pending and show | `mstar store collaboration remote outbox-pending --harness "$HARNESS" --project "$PROJECT"`; `mstar store collaboration remote outbox-show --harness "$HARNESS" --operation "$OPERATION_UUID"` | Pending lists summaries of every current-binding unsettled intent - enqueued, unconfirmed and conflict - with the state that says what each row needs; show adds the intent's binding, state, attempt id, request hash and, while access is current, the frozen request; neither is a permit |
| Dispatch | `mstar store collaboration remote outbox-dispatch --harness "$HARNESS" --operation "$OPERATION_UUID" [--input "$FORK"]` | One permit with `attemptId`, `binding`, `frozenRequest`, `requestHash` and the observed base; the intent is already persisted `unconfirmed`, and a replay returns `kind: state`, which is never a second authorization |
| Receipt | `mstar store collaboration remote outbox-receipt --harness "$HARNESS" --input "$RECEIPT"` | What the dispatched attempt observed; exit 0 means recorded, so read `state` |
| Reconcile | `mstar store collaboration remote outbox-reconcile --harness "$HARNESS" --input "$RECONCILIATION"` | Read-only lookup evidence for one uncertain attempt under its original binding; issues no permit |
| Resolve | `mstar store collaboration remote outbox-resolve --harness "$HARNESS" --operation "$OPERATION_UUID" --input "$RESOLUTION"` | A reviewed replacement event frozen under a new operation id, with every fork head as a parent |
| Abandon | `mstar store collaboration remote outbox-abandon --harness "$HARNESS" --operation "$OPERATION_UUID" --reason "$REASON"` | An explicit abandonment of an enqueued intent, or of one holding pre-send `not-sent` proof |

Batch migration verbs (`migrate-export`, `migrate-admit`, `migrate-dispatch`, `migrate-receipt`) → `references/batch-migration.md`.
## Input documents

The built CLI owns every shape. Bind, observe, adopt-issue, receipt, reconcile and resolve always take a host document; dispatch takes one only for a reviewed resolution, whose document is the host's fork observation — an ordinary intent supplies none and dispatch refuses one — so ask `mstar schema --command <that step's verb id>` and take `data.descriptor.payloadSchemas.inputDocument`, published for dispatch by `mstar schema --command store.collaboration.remote.outbox-dispatch`; `--input` carries it as a file path or `-`, and a schema refusal is a usage error, not lane evidence.

## Provider capability mapping

A bind's access check sets all five booleans for every selected project; each is proven by the host with its own provider tools, never assumed. The capability the step needs decides which call the host makes:

| Capability | What the host must be able to do | Step that needs it |
|---|---|---|
| `fullRead` | Read the bound project completely, following pagination, including its issue history | Observe (the snapshot must cover the whole project) |
| `exactLookup` | Enumerate the bound project's issues and their journal or comment stream, and return the one immutable record an attempt landed on — its record id plus the match criteria that made it unique: the bound project tuple and the event document's digest. Fetching an issue by UUID is not this proof, because a lost-response create may leave the host holding no UUID. | Adopt, and the post-dispatch lookup and reconciliation |
| `appendOnly` | Append a new journal or issue entry without rewriting existing content | Dispatch of an adopt/write intent |
| `fieldFidelity` | Carry native fields and MStar extension data through unchanged | Observe and receipt |
| `privateAudience` | Keep the bound project's audience private to its members | Bind |

Traversal discipline for an observation: page until the provider reports no next page, begin `asOf` at the traversal start, keep each issue's native identity, title, status and update time separate from its `mstar` subject, and record an extension-less provider issue as `mstar: null` — visible in the snapshot, never counted as an MStar record.

## Provider record handoff

An append is interoperable only through this convention; reading a native issue proves that issue exists, never that the append happened.

- **Carrier and record identity.** An `issue-create` writes the frozen `RemoteEvent` into the created issue's native description, so its record id is that issue's UUID; an `issue-adopt` or `issue-replace` appends the event as a new comment on the addressed issue, so its record id is that comment's immutable id; a `project-replace` appends it as a journal entry on the project's bound `journalIssueId`, so its record id is that entry's immutable id. The document stays verbatim on that record — `version`, `repoKey`, `projectId`, `operationId`, `parents` and `change` — and no later step edits or deletes it.
- **Head.** A head is the SHA-256 of that document's canonical JSON: object keys sorted, no insignificant whitespace, absent members omitted. A record's `head` lists its current tips' digests, sorted, and a replacement cites the tips it replaces as its `parents`.
- **Same append.** Prove an append by searching the ORIGINAL binding's whole record history — every issue description and every journal or comment entry, superseded ones included, not just current tips — and keeping the candidates that match on both facts: the canonical digest of their stored event equals the digest of the `event` `outbox-show` reports for the attempt, and they address that intent's target. A unique candidate's immutable record id is the append; a record that later events already reference is still the same append, so never require it to be a current tip. Native title, status and update time are display fields, never identity.
- **Observation.** Write the stored event's `change.issueRef` into the issue's `mstar.issueRef` (it sits beside `change.mstar`, not inside it), render `change.mstar` as the subject and the digest list as `mstar.head`; an issue carrying no event document is `mstar: null`.

## Intent states

| State | Meaning | Next verb |
|---|---|---|
| `enqueued` | One frozen intent is waiting for a permit | `outbox-dispatch` |
| `unconfirmed` | A permit was issued and persisted before the send; the effect is unknown | `outbox-receipt`, then `outbox-reconcile` if the answer is missing |
| `confirmed` | A receipt proved the provider effect | Re-observe, then read the finding |
| `conflict` | The provider held competing records; nothing was overwritten | `outbox-resolve` after a fresh complete traversal |
| `abandoned` | The intent was explicitly given up, with its reason retained | Nothing; a new intent needs a new operation id |

## Refusal recovery

| Refusal | Cause | Recover with |
|---|---|---|
| `remote.selector-unavailable` | The canonical origin or protected selector ref is unreadable | Restore Git access, then `remote status` |
| `remote.unavailable` | No usable admitted observation for the required scope | Reviewed `bind` when the binding is missing, then a complete `observe` |
| `collaboration.observation-incomplete` | The admitted snapshot does not cover the scope completely | Finish the traversal, `observe` again |
| `collaboration.observation-stale` | Access evidence or traversal time is outside its window | Recheck access, traverse afresh, `observe` again |
| `remote.scope-mismatch` | Verified scope disagrees with the binding, or the adoption target is marked or already referenced | Correct the scope, or use the exact unmarked UUID and an unbound reference |
| `remote.denied` / `remote.revoked` | A negative host check reported denied or revoked access | Restore access, re-verify the scope, `observe` |
| `remote.effect-pending` | A business write froze an intent without a confirmed effect | Dispatch, settle the receipt, replay the identical write only after confirmation |
| `remote.effect-mismatch` | The reviewed replacement that resolved this request's fork settled a disposition other than the frozen request's, so this request's business outcome never landed and its composite reservation was declined durably | `outbox-show` the settled replacement; a terminal settlement stands and is never re-sent. A declined reservation releases its business verb: reissue the SAME verb under a NEW operation id against the record's current revision; a closure also waits on its disposition, because a terminal settlement needs a deliberate reopen. Confirmed components are durable and are never re-sent |
| `remote.effect-abandoned` | A provider intent this request reserved was abandoned, so it will never confirm and the reservation is declined instead of retained | `outbox-show` the abandoned intent, then reissue the SAME verb under a NEW operation id with ONLY the entries that did not settle; confirmed components are durable and are never re-sent. A released reservation is final, so nothing is retried under its old id |
| `remote.intent-not-found` | Unknown operation id | `outbox-pending`, then address the id it names |
| `remote.operation-conflict` | The id holds another request, kind or generation | `outbox-show`, then `outbox-resolve` for a conflicted fork |
| `remote.dispatch-refused` | No permit was issued: the checked generation is draining, the intent is not `enqueued`, the evidence is expired or missing, the frozen base moved, another intent stands ahead, a repair's fork observation is missing or insufficient, an ordinary intent carried one, the intent is a migration batch item (`reason: batch-item`), or the intent's owning reservation is declined, confirmed or unprovable | `outbox-show`; for a draining generation reconcile under the previous binding and let the reviewed transition finish; otherwise § Dispatch recovery branches on the cause, on `ahead`/`aheadState`, and on the reservation `reason`; `reason: batch-item` means the item belongs to a migration batch and is dispatched with `migrate-dispatch --operation <uuid>` |
| `remote.input-invalid` | The document failed its schema | Correct the named field and resubmit to the verb that reads that document |
| `remote.unsafe-fidelity` | The provider cannot preserve required meaning | Refuse remote mode for that project; do not drop fields |
| `collaboration.stale-binding` | This checkout resolves another collaboration mode, the selector moved and the binding is draining, or the intent belongs to another generation | Confirm the mode; for a remote checkout `remote status` then a reviewed `bind`; a draining generation is recovered, never resent. Where the origin genuinely publishes no selector, a recorded observation is cleared only by `store collaboration withdraw --harness "$HARNESS" --operator <name> --reason <text> --out <abs-receipt>`, never by editing `.mstarc` |
| `collaboration.not-initialized` / `collaboration.upgrade-required` | This checkout's collaboration lane is absent, or recorded at an older version than this build admits | `remote`: the reviewed `remote bind`, whose verified batch replaces an older cache — `store init` and `store upgrade` never repair a remote cache. `local`/`mirror`: `store init` for an absent lane, `mstar store upgrade --operator <name> --harness "$HARNESS"` for an older one. A lane a newer build wrote refuses `store.schema-unsupported` instead, and only that newer build opens it |
| `collaboration.not-active` | The authority this checkout resolves is `staged`, not active — an interrupted reviewed bind that published a staged authority without an active one, or a scope whose authority was never published — so `remote status` reports it and the other lane verbs refuse it | Recovery must carry current verification, never a stale document. Where an interrupted first bind published no checkout binding at all, `remote status` reports `collaboration.stale-binding` rather than this code, and an identical `bind` also refuses once its verification expires. So re-verify the scope — a fresh access check per selected project, and a fresh complete observation where the scope or revision moved — and run the reviewed `bind` with that current document, which publishes a fresh staged lane and resumes its own interrupted one. Where the scope was never published at all, run the reviewed `mstar store collaboration apply` then `activate` sequence for that manifest, then `bind`. `store init` never publishes an authority |

### Dispatch recovery
The refusal's message names its cause, and its details add `operationId`, a reservation `reason` when one owns the intent, and, when another intent stands ahead, `ahead` and `aheadState`; branch on those, never on a guessed state. No branch sent anything.

1. Expired or missing evidence: the access check is not current, no complete observation exists, its traversal began outside the freshness window, or the writer is unverified. Re-verify access, `observe` again, then retry the SAME operation id, which is still `enqueued`, while its recorded base still holds.
2. Moved frozen base: the addressed record's observed head no longer equals the intent's `expectedHeads`, or the adoption target is now marked, already bound or absent from the snapshot. `outbox-abandon` the still-`enqueued` intent with its reason, then freeze a fresh intent under a new operation id against the new observation.
3. `aheadState: "enqueued"`: that older ordinary intent goes first — dispatch it, make its one provider call, settle its receipt, then retry this one.
4. `aheadState: "unconfirmed"` or `"conflict"`: settle that attempt — `outbox-reconcile` under its original binding when the effect is unknown, a reviewed `outbox-resolve` when competing records exist — unless a `conflict` is one this repair chain repairs.
5. A reviewed repair is exempt only from the enqueue order in 3 and from the fork chain it repairs (a repair can itself conflict); a later ordinary intent still waits behind it, and every other `unconfirmed` attempt or un-repaired unresolved `conflict` still refuses it. When it is still `enqueued` and refused for its dispatch document, traverse the fork completely (starting after the conflict evidence, ending on every recorded fork head) and resubmit it with `--input` for the same operation id.
6. `reason` is `reservation-declined`, `reservation-confirmed` or `reservation-absent`: the intent's owning composite was released, completed, or cannot be proved by this store. A released owner means the intent is never sent — `outbox-abandon` it directly; a completed owner needs no send; nothing sends under an unproven owner. Inspect with `outbox-show`; confirmed components are durable and are never re-sent.
## Lost response, ambiguity and conflict

1. Read the attempt with `outbox-show --operation`; it names the attempt id, request hash and, while access is current, the frozen request to look up.
2. Look the attempt up on its **original binding** — the project and scope in the permit, not the current one — by searching that scope's whole record history for a candidate whose stored event digest equals the digest of `outbox-show`'s frozen `event` and whose target is the intent's, then take the unique candidate's immutable record id; a record later events already reference still counts, so never require the current tip. § Provider record handoff holds the full test.
3. Submit that lookup as `outbox-reconcile --input`. Exact, unique evidence can confirm the attempt; missing evidence leaves `unconfirmed`, and ambiguous evidence (two plausible provider records) stays `unconfirmed` with no second send.
4. A `conflict` outcome proves competing records. Traverse the fork completely, then freeze a reviewed replacement with `outbox-resolve --input` under a new operation id, and dispatch it with the fresh complete fork observation through `outbox-dispatch --input`.
5. Abandonment is only for an intent that is still `enqueued`, or one holding the original host's own pre-send `not-sent` receipt. It is never the recovery for a lost response.

## Stop conditions

Stop the lane, and report the exact leg, when: no Linear MCP tool set is exposed; one of the five capabilities cannot be proven; a scope the host verifies is not the bound one; an adoption target is marked or its identity is ambiguous; a permit was not returned for a time-sensitive intent; or the provider answer cannot be represented without dropping fields. No REST call, local edit, retry of a dispatched intent, or invented operation id substitutes for any of these.
