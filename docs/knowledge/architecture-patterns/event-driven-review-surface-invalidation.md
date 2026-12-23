---
module: view workbench
date: 2026-12-23
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
applies_when:
  - A server pushes file or decision updates to a browser client.
  - The browser can originate the same update it receives.
  - A read model is cached across events.
  - Durable review records carry both identity and revision ordering.
tags:
  - sse
  - event-ordering
  - invalidation
  - review-workbench
  - decision-semantics
related_components:
  - packages/commands/src/view/events.ts
  - packages/commands/src/view/server.ts
  - packages/cli/web-view/app.ts
  - packages/engine/src/domains/view
---

# Event-driven review surfaces need typed invalidation and subscription-before-ready

## Context

A review server can push file updates, decision appends, and connection state to a browser while the browser can also originate decision writes. A single undifferentiated "something changed" event is not enough: a client-wide suppression window can hide a real external update, and a server that flushes readiness before subscribing the client can lose the first update.

Cached read models and append-only decision records add two more boundaries: every event that can change the catalog must invalidate it, and persisted records need explicit identity, receipt, and revision-order semantics rather than positional guesses.

## Guidance

1. **Type events by cause.** Distinguish ordinary content updates from owner-decision appends and connection state. A generic update must never be suppressed; only a self-originated owner-decision event may be ignored by the client that wrote it.
2. **Subscribe before readiness.** Create the client, attach it to the event hub, and only then write and flush the response headers. Readiness is the client's guarantee that it is already listening.
3. **Invalidate every affected read model.** A decision append can change both the decision list and the packet catalog. Wire all relevant event types to the same cache invalidation path.
4. **Keep self-write suppression causal, not temporal.** Prefer an event type or origin marker over "ignore all events for N milliseconds." Time windows swallow unrelated updates and make tests depend on scheduler timing.
5. **Model revision order as a partial order.** Treat a revision as tokens such as `r1` and `p1`. A candidate is newer when its prior tokens are a subset, no prior number is greater, and at least one token or number was added. This handles `r1` → `r1+p1` as well as `p1` → `p2`.
6. **Separate canonical identity from display receipt.** The decision ID is the stable identity used by `supersedes`; the receipt ID is the human-facing audit ordinal. Preserve both and never synthesize a missing receipt from array position.
7. **Fail closed on persisted record shape.** A malformed durable block must not become a live record through a compatibility fallback. Append ordinals derive from valid records only.
8. **Do not manufacture pending work.** A contract whose confirmation status is owner-confirmed, or whose status is locked, is not a pending approval item.

## Why This Matters

Subscription races lose updates silently; broad suppression hides real ones. Both failures look like intermittent UI staleness rather than a deterministic contract violation. Typed events and subscription-before-ready turn the boundary into an invariant that can be tested without sleeps.

Explicit decision identity and revision ordering keep append-only history reversible. Without them, a second approval can appear to replace the first without a `supersedes` link, or an older revision can be treated as current because token comparison only inspected numbers.

## When to Apply

- Adding SSE, WebSocket, or another server-push channel to a review or editing UI.
- Letting a client write the same records it later receives from the server.
- Caching a catalog or index across file/decision events.
- Persisting review decisions with revision approvals, supersession, or receipt ordinals.
- Diagnosing stale banners, lost first events, or cross-revision approval regressions.

## Examples

### Before

```ts
async function handleEvents(req, res) {
  writeHead(res, 200, { "content-type": "text/event-stream" });
  flushHeaders(res);
  hub.subscribe(client); // A client can write after headers and beat subscription.
}

let suppressUntil = 0;
function onOwnerDecision() {
  suppressUntil = Date.now() + 250;
}
function onViewEvent(event) {
  if (Date.now() < suppressUntil) return; // Also swallows unrelated external updates.
  showChangedBanner();
}
```

### After

```ts
type ViewEvent =
  | { type: "update"; paths: string[] }
  | { type: "owner-decision"; receiptId: string; origin: "self" | "external" };

async function handleEvents(req, res) {
  const client = createClient(res);
  hub.subscribe(client); // Listening before the client can observe readiness.
  writeHead(res, 200, { "content-type": "text/event-stream" });
  flushHeaders(res);
}

function onViewEvent(event: ViewEvent) {
  if (event.type === "update") {
    invalidateCatalog();
    showChangedBanner();
    return;
  }
  invalidateCatalog();
  if (event.origin === "external") showChangedBanner();
}
```

A revision comparison that follows the same explicit-order rule:

```ts
function revisionTokens(revision: string): Map<string, number> | null {
  const tokens = new Map<string, number>();
  for (const match of revision.matchAll(/([A-Za-z]+)(\d+)/g)) {
    const tag = match[1]?.toLowerCase();
    if (tag) tokens.set(tag, Number(match[2]));
  }
  return tokens.size > 0 ? tokens : null;
}

function isNewerRevision(prior: string, current: string): boolean {
  if (prior === current) return false;
  const prev = revisionTokens(prior);
  const next = revisionTokens(current);
  if (!prev || !next) return false;

  let advanced = prev.size < next.size; // A newly added tag counts as progress.
  for (const [tag, prevValue] of prev) {
    const nextValue = next.get(tag);
    if (nextValue === undefined || prevValue > nextValue) return false; // Missing prior tag or shrink rejects.
    if (prevValue < nextValue) advanced = true;
  }
  return advanced;
}

// Handles "r1" -> "r1+p1", "r1" -> "r2", and "p1" -> "p2" (all true),
// while "r2" -> "r1", "r1+p1" -> "r1", and equal strings return false.
```
