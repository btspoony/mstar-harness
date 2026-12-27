# Remote provider observation

Mode reference for `mstar-collaboration` under a `remote` provider-authoritative checkout: bind provider scope and observe issues/milestones through host tools as a read-only observation cache. Not for `local`/`mirror` checkouts or GitHub/Linear sync (`references/linear-mirror.md`).

`remote` below means `mstar store collaboration remote`. Pass `--harness "$HARNESS"` with the absolute harness directory of the addressed checkout on every call, and read each envelope before taking the next action. A `local`/`mirror` checkout has no checked remote selector and `remote status` refuses `collaboration.stale-binding`. When this checkout recorded a selector observation and the canonical origin genuinely stopped publishing the selector, the supported exit is the CLI-only `mstar store collaboration withdraw --harness "$HARNESS" --operator <name> --reason <text> --out <abs-receipt>`, which refuses while the selector is published or the origin is unreachable and retires a v3 binding only behind a cache readable at this build's declared schema.

## Workflow

1. **Status and bind.** `remote status` reports the checked selector, singleton binding, `audiencePolicy`, `privateAudience`, revision, completeness, freshness and access verdict. With host provider tools, verify the exact scope (`linear`: workspace/team/project UUIDs; `github`: lowercase `owner`/`repo` + immutable numeric `repositoryId` — never `#number` or `node_id`) and all five capabilities (`fullRead`, `appendOnly`, `exactLookup`, `fieldFidelity`, `privateAudience`). For public GitHub repos (`privateAudience: false`), dual declaration is required: selector `binding.audiencePolicy: "public-opt-in"` AND `scopeCheck.audiencePolicy: "public-opt-in"` (Linear rejects `public-opt-in`). Checks expire after 60 s. Submit `remote bind --input`; run `mstar store init --harness "$HARNESS"` only when this checkout needs an execution store — it never establishes, extends or repairs remote authority. Done when bind is accepted and the private observation cache exists.
2. **Observe.** Traverse the bound scope completely through the provider's pagination, keeping the traversal start (`asOf`), native fields and MStar extension data distinct. Submit the repository scope's access check and snapshot with `remote observe --input`, addressing the revision `remote status` reported; a gap is submitted as `coverage: partial`, never presented as complete. Done when the observation is admitted complete and fresh. Observation never adopts, edits or closes a provider issue.
3. **Read the cache.** Under `remote`, reads are served from the admitted observation (`mstar issue list|show`, `mstar milestone list`, `mstar view` `/api/issues` and `/api/milestones`). A missing, partial, stale or unavailable observation refuses required reads with its named code instead of answering zero rows.
4. **Write through the provider, then re-observe.** `remote` has no business write path: issue capture/occurrence/triage/close/reopen/link, milestone writes, `issue batch`, `issue move` where remote, and `issue-sync` refuse `collaboration.mode-unavailable`. To change work, edit the issue or milestone natively in GitHub or Linear through host tools, then re-verify access and `remote observe` a fresh complete snapshot; or switch this checkout to `local`/`mirror` and run `mstar issue-sync ingest --records <file|->` from the bound checkout. No outbox, adopt, dispatch, receipt, reconcile, resolve, abandon or migration ceremony exists: those verbs are retired and unknown commands.

## Decision Rules

- **This lane performs no provider call itself, and a provider-native state is not a disposition.** mstar holds no credential and opens no socket; every provider read and write is the host's under its own authorization. A Linear `Done` or GitHub `closed` state neither closes nor changes a local finding in `remote` mode; the cache shows the native state as observation evidence.
- **Tool names and documents are discovered, never assumed.** Provider tool names and argument shapes come from the live host tool list at run time; this lane names the CLI verb and the capability it needs, never a provider tool signature. Read `mstar schema --command <verb-id>` and take its `data.descriptor.payloadSchemas.inputDocument`; field lists are never restated here, and `--input` carries a file path or `-`.
- **Read state before the next action.** A refusal names its own recovery in § Refusal recovery; recover along it. Never invent an operation id, fall back to a local writable copy, or answer a required read from local rows.
- **Registration is not lane traffic.** `mstar plan run` and `mstar iteration run` commit workflow rows, their plan rows, the sealed registration input and the receipt in one execution transaction in every mode; no document is registered, so there is no provider intent or remote publication to settle.
- **The remote cache is observation, never authority.** It is derived from the bound provider scope and can be replaced by a reviewed `bind`; a `local`/`mirror` lane remains authoritative only in its own mode, and mode changes are reviewed authority changes, not `.mstarc` edits on a bound checkout.

## Evidence

A correct cycle leaves all of: a binding `remote status` reports with checks covering the selected provider scope and current freshness; one complete, fresh repository observation that a fresh traversal re-materialises; read views answering from admitted evidence; and no write side effect in the cache. A remote-mode write attempt refuses `collaboration.mode-unavailable` and points at native editing plus `issue-sync ingest` or a mode switch.

## Remote host lane

Open when executing one lane step, discovering a verb's input document, or recovering a refusal. `remote` below means `mstar store collaboration remote`; every call carries `--harness "$HARNESS"` with the addressed checkout's absolute harness directory, and every step's envelope is read before the next action.

| Step | Command | What the envelope proves |
|---|---|---|
| Status | `mstar store collaboration remote status --harness "$HARNESS"` | `selector` (`commit`/`generation`/`phase`), this checkout's singleton `binding` state, and the repository scope's `revision`, `completeness`, `freshness`, `scope`, `audiencePolicy`, `privateAudience`, `outcome`; reads nothing from the provider and creates nothing |
| Bind | `mstar store collaboration remote bind --harness "$HARNESS" --input "$BIND"` | One positive access check for the selected provider scope was accepted; an unbound cache was created or advanced; below-current derived cache was replaced by a staged, verified successor |
| Execution lane (only when this checkout needs execution state) | `mstar store init --harness "$HARNESS"` | An execution store for this checkout; it never establishes, extends or repairs provider authority — the accepted bind alone does |
| Observe | `mstar store collaboration remote observe --harness "$HARNESS" --input "$OBSERVATION"` | The repository scope's evidence was replaced atomically; `completeness: partial` stays partial, a negative check records invalidation and returns its named refusal |

## Input documents

The built CLI owns every shape. `remote bind` and `remote observe` take a host document; ask `mstar schema --command store.collaboration.remote.bind` or `store.collaboration.remote.observe` and take `data.descriptor.payloadSchemas.inputDocument`; `--input` carries it as a file path or `-`, and a schema refusal is a usage error, not lane evidence.

## Provider capability mapping

A bind's access check sets all five booleans for the selected provider scope; each is proven by the host with its own provider tools, never assumed.

| Capability | What the host must be able to do | Step that needs it |
|---|---|---|
| `fullRead` | Read the bound scope completely, following pagination, including its issue and milestone state | Bind and observe (the snapshot must cover the whole scope) |
| `exactLookup` | Enumerate the bound scope's issues and return one immutable record by its provider id (Linear UUID or canonical base-10 GitHub numeric id) | Bind and observe evidence resolution |
| `appendOnly` | Record the host's own native provider edits without requiring mstar to rewrite prior history | Bind (capability contract) |
| `fieldFidelity` | Carry native fields and MStar extension data through unchanged | Bind and observe |
| `privateAudience` | Keep the bound scope's audience private to its members | Bind (public GitHub requires dual `public-opt-in` declaration) |

Traversal discipline for an observation: page until the provider reports no next page, begin `asOf` at the traversal start, keep each issue's native identity, title, status and update time separate from its `mstar` subject, and record an extension-less provider issue as `mstar: null` — visible in the snapshot, never counted as an MStar record. Observation never adopts an unmarked issue.

## Refusal recovery

| Refusal | Cause | Recover with |
|---|---|---|
| `remote.selector-unavailable` | The canonical origin or protected selector ref is unreadable | Restore Git access, then `remote status` |
| `remote.unavailable` | No usable admitted observation for the required scope | Reviewed `bind` when the binding is missing, then a complete `observe` |
| `collaboration.observation-incomplete` | The admitted snapshot does not cover the scope completely | Finish the traversal, `observe` again |
| `collaboration.observation-stale` | Access evidence or traversal time is outside its window | Recheck access, traverse afresh, `observe` again |
| `remote.scope-mismatch` | Scope/owner/repo/repositoryId or audiencePolicy disagrees (e.g. selector `public-opt-in` without host ack, or repo became private) | Align scope and `audiencePolicy`, or pass the exact immutable provider scope |
| `remote.denied` / `remote.revoked` | A negative host check reported denied or revoked access | Restore access, re-verify the scope, `observe` |
| `remote.input-invalid` | The document failed its schema | Correct the named field and resubmit to the verb that reads that document |
| `remote.unsafe-fidelity` | Provider cannot preserve required meaning, or public GitHub repo lacks selector `binding.audiencePolicy: "public-opt-in"` | Keep private and re-verify, or publish selector + host `audiencePolicy: "public-opt-in"` (GitHub only); never drop fields |
| `collaboration.mode-unavailable` | A business write, `issue batch`, or `issue-sync` was attempted in the read-only remote cache | Edit natively in GitHub/Linear and run `mstar issue-sync ingest` from a `local`/`mirror` checkout, or switch this checkout's mode; nothing was written |
| `collaboration.stale-binding` | This checkout resolves another collaboration mode, or the selector moved and the binding is stale | Confirm the mode; for a remote checkout `remote status` then a reviewed `bind`. Where the origin genuinely publishes no selector, clear a recorded observation only with `store collaboration withdraw --harness "$HARNESS" --operator <name> --reason <text> --out <abs-receipt>`, never by editing `.mstarc` |
| `collaboration.not-initialized` / `collaboration.upgrade-required` | This checkout's collaboration lane is absent, or recorded at an older version than this build admits | `remote`: the reviewed `remote bind`, whose verified batch creates or replaces the derived cache — `store init` and `store upgrade` never repair a remote cache. `local`/`mirror`: `store init` for an absent lane, `mstar store upgrade --operator <name> --harness "$HARNESS"` for an older one. A lane a newer build wrote refuses `store.schema-unsupported` instead |
| `collaboration.not-active` | The authority this checkout resolves is `staged`, not active | Re-verify the scope — a fresh access check for the selected provider scope, and a fresh complete observation where the scope or revision moved — and run the reviewed `bind` with that current document |

## Stop conditions

Stop the lane, and report the exact leg, when: no authorized provider tool set (`linear` or `github`) is exposed; one of the five capabilities cannot be proven; a scope or `audiencePolicy` disagrees; an observation is incomplete or stale; or a field cannot round-trip verbatim. No REST call, local edit, invented document or retry of a retired outbox/migration verb substitutes for any of these.
