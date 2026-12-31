---
module: mstar view workbench (owner decisions, catalog refresh and sandboxed iframes)
date: 2026-12-31
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "superseding or re-deciding an Owner decision in a later round or revision"
  - "debugging stale pending decisions after external receipt changes or SSE disconnects"
  - "rendering HTML prototypes or visual-compare/index.html reports inside the mstar view workbench"
tags:
  - mstar-view
  - owner-decision
  - supersession
  - decision-id
  - iframe-sandbox
  - refresh
related_components:
  - packages/engine/src/domains/view/decisions.ts
  - packages/commands/src/view/decisions.ts
  - packages/commands/src/view/server.ts
  - packages/commands/src/view/security.ts
  - packages/cli/web-view/prototype.ts
  - packages/cli/web-view/stage-proto.ts
  - packages/cli/web-view/stage-evidence.ts
  - packages/cli/web-view/app.ts
sync_commit: df2acb7716f286fb6ae131c306e695099d9d4c15
affected_paths:
  - packages/engine/src/domains/view/decisions.ts
  - packages/commands/src/view/decisions.ts
  - packages/commands/src/view/server.ts
  - packages/commands/src/view/security.ts
  - packages/commands/src/view/events.ts
  - packages/cli/web-view/api.ts
  - packages/cli/web-view/prototype.ts
  - packages/cli/web-view/stage-proto.ts
  - packages/cli/web-view/stage-evidence.ts
  - packages/cli/web-view/app.ts
---

# mstar view: cross-round decision supersession and iframe containment

## Context

`mstar view` ([2026-12-23-mstar-view-review-workbench.md](../../adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md)) is a local HTTP workbench over packet bundles (roots `notes`, `iterations`, `evidence`) that serves Owner decisions and renders prototypes/reports in iframes. Two subtle bug classes recur when extending it:
1. Confusing the three different IDs on a decision and mishandling cross-round supersession (`supersedesDecisionId`), or serving cached decision lists after receipts change on disk or the file watcher degrades.
2. Rendering prototype HTML or visual-compare/index.html (report path relative to a packet bundle, not repo root) reports in an iframe that shares the workbench origin/session or lacks server-side path/capability containment.

## Guidance

### 1. Three distinct identifiers — never interchange `decisionId`, `receiptId`, and pending-item `id`

| Name (wire/frontmatter) | Shape and generator | Where it is used |
|-------------------------|---------------------|------------------|
| Receipt `decisionId` (`decision_id`) | `dec-` + UUID, minted by `randomUUID()` when a receipt is written (`packages/engine/src/domains/view/decisions.ts`) | **The identity link for supersession.** Persisted `supersedes` stores this `decisionId` (input.supersedesDecisionId in `packages/commands/src/view/decisions.ts`). |
| Receipt `receiptId` (`receipt_id`) | Ordinal `OD-001`, `OD-002`, ... from `formatReceiptId(existingRecords.length + 1)` | Human/audit receipt number in the bundle owner-decisions.md receipt log file. Used by `ownerWaiverReceipt: receipt.receiptId` when resolving a Steering Memo waiver — never as a supersession target. |
| Pending/client decision item `id` | `${bundleId}::${decisionKey}` via `decisionIdFor` (`DECISION_ID_SEPARATOR = "::"`) in `packages/commands/src/view/decisions.ts` | Client list key for a pending decision card. Contains no revision and is NOT a receipt id — never pass this `::`-joined string as `--supersedes` (it will fail `view.unknown-supersedes` because receipt `decisionId` values are `dec-...`). |

Ground-truth receipt parsing (`parseRecord` in `packages/engine/src/domains/view/decisions.ts`) requires `decision_id`, `receipt_id`, `bundle_id`, `decision_key`, `target_revision`, `action` and `decided_at` all present, and optional `supersedes` is kept only when it is a non-empty string.

### 2. Append-only log + active projection — cross-round supersession rules

Owner decisions are an **append-only** receipt log (the bundle owner-decisions.md receipt log file in the bundle directory). Never rewrite or delete a prior receipt when the owner revises a decision:
- `readOwnerDecisions` (`packages/engine/src/domains/view/decisions.ts`) parses the receipt file fresh and collects `supersedes` values only from the records currently present into a `superseded` set, then computes `active = records.filter(record => !superseded.has(record.decisionId))`. There is no separate tombstone or sticky supersession table: if receipt B supersedes receipt A (`B.supersedes === A.decisionId`) and B's block is later removed from disk — for example via `removeOwnerDecisionReceipt(bundleDir, decisionId)`, the rollback helper that deletes a matching `## Owner decision` block by `decision_id` when a post-append resolution step fails — B's `supersedes` pointer disappears with it and A becomes active again unless another remaining record also supersedes A. Because `active` is a live projection of the remaining log, always recompute it from disk instead of caching, and never assume a superseded receipt stays inactive across receipt removal or rollback.

When building the workbench decision catalog (`buildPacketCatalog` in `packages/commands/src/view/decisions.ts`), cross-round linkage is decorated onto pending cards automatically:
- A card is already matched only when an active receipt has BOTH the same `decisionKey` AND the same `targetRevision` (matched loop keeps the last matching active record).
- For an unmatched (still-pending) card, find `latestSameKey` — the last active receipt with the same `decisionKey` — and attach `supersedesDecisionId: latestSameKey.decisionId` and `priorRevision: latestSameKey.targetRevision` only when `revisesPrior` holds: `latestSameKey.targetRevision === decision.targetRevision` OR `isOlderTargetRevision(latestSameKey.targetRevision, decision.targetRevision)`. A receipt at a newer or unrelated revision does NOT decorate the card as revising that older receipt.

`isOlderTargetRevision` compares letter+number tokens (`revisionTokens` matches `/([A-Za-z]+)(\d+)/g` lowercased into a map — so `r1`/`r2` or `p1`/`p2` style revisions compare numerically per tag, never lexicographically where `r10` < `r2` as strings): `previous === current` returns false; if either side yields no tokens it returns false; any missing next tag or `priorValue > nextValue` returns false; otherwise true if `prior.size < next.size` or any `priorValue < nextValue`. If you introduce revision formats that `revisionTokens` cannot parse (e.g. pure hex or semantic-only words without digits), cross-round `revisesPrior` silently returns false — keep revision spellings tokenizable.

### 3. Write-side validation (`submitViewDecision` / `view decide`) refuses ambiguous or stale supersession

In `packages/commands/src/view/decisions.ts` around lines 730–840:
- **Scope by both `bundleId` and `decisionKey`:** `activeSameKey` filters `readOwnerDecisions(packet.bundleDir).active` by `record.bundleId === input.bundleId && record.decisionKey === input.decisionKey`. Standalone dated notes refuse all Owner decision writes (`view.standalone-browse-only`).
- **Active receipt exists without `supersedesDecisionId`:** refuses `view.unknown-supersedes` with recovery to refresh history and resubmit with `supersedesDecisionId` (`--supersedes <decisionId>`).
- **Revision must still be decidable:** `extractDecisions(packet)` must contain an entry at input.targetRevision or it refuses `view.stale-decision`. If the exact target revision is not among `extractPendingDecisions` and `supersedesDecisionId` was omitted, it also refuses `view.stale-decision` ("decision is already decided at the supplied target revision") — re-deciding an already-decided revision requires explicit supersession.
- **Action legality (`actionAllowed`):** validates `ACTION_RE` and matches offered option ids (with special handling for `lock` direction decisions and `select` + `selectedOption`). Steering `owner-waive` additionally requires a non-empty note (`view.invalid-action`).
- **`supersedesDecisionId` target checks (all three must hold):**
  1. `target = activeSameKey.find(record => record.decisionId === input.supersedesDecisionId)` must exist — must be an ACTIVE receipt for this same bundle + key (not an already-superseded receipt, another bundle's receipt, or a pending item `id`).
  2. `target` must be the **latest** active receipt (`target === activeSameKey.at(-1)`). Never allow superseding an earlier link in the chain while a newer active receipt exists — that would branch history.
  3. `target.targetRevision === input.targetRevision || isOlderTargetRevision(target.targetRevision, input.targetRevision)` — you may supersede a receipt from the same or an older revision, never from a newer one. Any failure returns `view.unknown-supersedes`.
- **Side effects run after the receipt decision is built:** steering dispositions resolve Steering Memos through `resolveSteeringMemo` from @mstar-harness/engine/run (package subpath export); `owner-waive` passes `ownerWaiverReceipt: receipt.receiptId` (note: the `OD-NNN` receiptId here, not `decisionId`!) and `ownerDecisionFile`. Write rollback and multi-step atomicity are guarded here — when modifying `packages/commands/src/view/decisions.ts` write paths, preserve that atomic behavior (see `packages/commands/test/view-decisions-atomicity.test.ts`).

### 4. `?refresh=1` cache bypass and watcher-unhealthy fallback — never serve stale decisions

Decisions and packets are cached server-side in ctx.catalog. Two server mechanisms prevent stale reads (`packages/commands/src/view/server.ts`):
- `refreshCatalogForRead(ctx)` runs before serving read routes and calls `ctx.catalog.invalidate()` when **either** `ctx.url.searchParams.get("refresh") === "1"` **or** `!ctx.hub.isHealthy()`.
- `ViewEventHub.isHealthy()` (`packages/commands/src/view/events.ts`) returns `rootWatches.every(entry => !entry.failed)` — if a recursive filesystem watcher root has failed (inotify limit, directory unlinked, permission loss), the server bypasses its catalog cache on EVERY read rather than trusting a snapshot that may have missed file events.

Client side (`packages/cli/web-view/api.ts` and `packages/cli/web-view/app.ts`):
- `bootPackets({ refresh: true })` and `loadDecisions({ refresh: true })` append `?refresh=1` (or `&refresh=1` when query params already exist, e.g. after `withScopeLockParam`) to `/api/packets` and `/api/decisions`.
- `refreshFromServer()` in `packages/cli/web-view/app.ts` calls BOTH with `{ refresh: true }` — triggered by SSE `onUpdate` and `onOwnerDecision` when `state.autoRefresh` is enabled (debounced 350 ms via `refreshTimer`), by the manual `data-sse-refresh` button shown when `state.sseDirty` is true, and when the user re-enables `autoRefresh` while `state.sseDirty` is set. `onOwnerDecision` suppresses self-echo SSE events inside `selfWriteWindow` so a browser's own submit does not double-refresh.
- On refresh, `applyDecisionRefresh` (`packages/cli/web-view/prototype.ts`) **replaces** `decisions` with incoming.all from the authoritative server response and replaces `records` whenever supplied — never merge local optimistic copies with server receipts by array append. `refreshFromServer` also updates `state.serverPending` from dOutcome.pending ids, runs `pruneStaleDecisionDrafts` so half-typed notes on vanished/stale cards are dropped, and calls `rebuildReceipts(state.records)`.

## Iframe containment: prototypes and visual-compare reports

### 5. Prototype iframe sandbox + capability-scoped `/sandbox/` URLs

- **Sandbox attribute:** `ensureSlotIframe` in `packages/cli/web-view/stage-proto.ts` creates `<iframe class="proto-iframe" sandbox="allow-scripts">` — deliberately WITHOUT `allow-same-origin`, `allow-top-navigation` or `allow-popups`. Omitting `allow-same-origin` forces an opaque origin inside the frame, so prototype scripts cannot read workbench DOM or send same-origin credentialed API requests. Slot iframes are reused while connected (keeping iframe identity and `mountCount` stable across tab/theme/locale switches — see `shouldReuseIframeSlot` and `packages/cli/web-view/embed-chrome.test.ts`) rather than re-created on every render.
- **Client URL builder:** `buildSandboxUrl(capability, relPath)` in `packages/cli/web-view/prototype.ts` returns `/sandbox/<capability>/<encodedPath>` or `null`. It rejects:
  - missing or malformed capability (must match `CAPABILITY_RE`, must not contain `..`);
  - empty, absolute (`/` start) or backslash-containing `relPath`;
  - query strings (`?`), fragments (`#`), URL schemes (`http:` etc.), or control characters (`[\x00-\x1f]`);
  - empty, `.` or `..` path segments — checked BOTH raw and after `decodeURIComponent` on each segment (blocks `%2e%2e`, `%2f`, `%5c` traversal tricks).
  Segments are individually `encodeURIComponent`ed.
- **Capabilities are server-derived, per prototype directory, secret-bound:** `capabilityFor` (`packages/commands/src/view/decisions.ts`) computes `cap-` + first 32 hex chars of SHA-256 over `${secret}\0${bundleId}\0${prototypeDir}` with a server-generated `secret`. Capabilities are scoped per prototype directory (not one token per bundle that could reach sibling directories) and `buildPacketCatalog` exposes them via `state.capabilities`. A client cannot mint a capability for an arbitrary directory without the server secret.
- **Server `/sandbox/` handler (`handleSandbox` + `resolveSandboxPath`):**
  - GET only — non-GET requests on `/sandbox/` refuse with HTTP 403 `view.method-not-allowed`.
  - `resolveSandboxPath` (`packages/commands/src/view/security.ts`) looks up `capability` in the current catalog's `capabilities` list (unknown → refusal `view.out-of-root` for missing capability/segment or malformed capability, and capability lookup refusal for unknown tokens). When the server runs under `--target` scope (ctx.targetLock), a capability belonging to a different bundle refuses with HTTP 403 `view.target-out-of-scope` (`targetOutOfScopeRefusal`).
  - `decodeSandboxRel` validates the relative path; `canonical()` + `isContainedPath` checks prove BOTH that the prototype `base` directory is contained in `rootDir` (the view root) AND that the resolved `candidate` file is contained in `base` — symlink or traversal escapes fail closed.
  - Responses carry `SANDBOX_CSP` plus `frame-ancestors`: `sandbox allow-scripts; default-src 'self'; ...; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'`. `connect-src 'none'` blocks `fetch`/XHR/WebSocket from sandboxed HTML even with scripts enabled; `frame-src 'none'` and `object-src 'none'` block nested frames/plugins. `sandboxCsp` ensures `'self'` is included in `frame-ancestors` (dropping `'none'` and appending `'self'` if needed) so the workbench itself — and approved embed origins from `--frame-ancestors` (such as a same-site DSH sidebar origin) — can frame it. By contrast, `WORKBENCH_CSP` defaults to `frame-ancestors 'none'` and `frame-src 'self'` for the workbench page itself (or `--embed=sidebar` substitutes its explicit frame-ancestors list).

### 6. Non-prototype reports (visual-compare/index.html (report path relative to a packet bundle, not repo root)) render in `#report-frame` with stale-report clearing

visual-compare/index.html (report path relative to a packet bundle, not repo root) files are indexed as non-prototype report files (fix for report-file and blowout handling), NOT prototype slots — they render via `renderReportPane` in `packages/cli/web-view/stage-evidence.ts` into the dedicated `#report-frame` iframe:
- Compute `baseSrc = file ? buildSandboxUrl(file.sandboxCapability, bundleRelative(packet, file.relPath)) : null`. If `file` is missing or `baseSrc` is null (capability/path rejected): call `iframe.removeAttribute("src")`, set `iframe.hidden = true`, show `#report-missing` with the localized `reportMissing` string, and return. Leaving the previous scenario's iframe mounted when the new selection has no report is a real bug fixed here — always clear `src` on missing/stale targets.
- When a valid report is selected: unhide the iframe, hide the missing notice, append `?mtime=<file.mtimeMs>` (when `mtimeMs` is a number) as a cache-buster so updated capture reports reload, set `iframe.title = file.relPath`, and **only assign iframe.src when the attribute value differs** (`if (iframe.getAttribute("src") !== src)`) to avoid needless iframe reloads on unrelated UI state changes.
- Horizontal/layout containment around the evidence stage keeps the comparison curtain and sidebars from blowing out panel widths (fix lineage in `docs/knowledge/testing-patterns/mstar-plugin-browser-harness-verification.md` is browser-harness oriented; for workbench iframe tests use `packages/cli/web-view/interactions.test.ts` and `packages/cli/web-view/embed-chrome.test.ts`).

## Why This Matters

Receipt supersession mistakes corrupt audit history silently (either branching active receipts or failing to link a revised round), stale catalog caches make operators re-decide already-decided items, and a prototype/report iframe with `allow-same-origin` or missing capability scoping turns an untrusted HTML artifact into same-origin access to the local workbench session. The three defenses are independent and all necessary.

## When to Apply

Modifying `packages/commands/src/view/decisions.ts` decision submission/decoration logic, `packages/commands/src/view/server.ts` catalog/caching or sandbox headers, or iframe lifecycle code in `packages/cli/web-view/stage-proto.ts` and `packages/cli/web-view/stage-evidence.ts`.
