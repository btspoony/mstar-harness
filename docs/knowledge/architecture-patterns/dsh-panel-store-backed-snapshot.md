---
module: @mstar-harness/dsh
date: 2026-10-22
last_updated: 2027-01-02
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: "<plan-id>"
tags:
  - "dsh"
  - "panel"
  - "view-mount"
  - "typert"
  - "iframe"
  - "typed-absence"
  - "thin-shell"
sync_commit: c717c6106a54f49f0cf0a16319b5395d2685ba05
affected_paths:
  - packages/dsh/src/panel/view-mount-endpoint.ts
  - packages/dsh/src/engine-status-endpoint.ts
  - packages/dsh/src/engine-status-wire.ts
  - packages/dsh/src/gates/_shared.ts
  - packages/dsh/src/client/panel/PanelView.tsx
  - packages/dsh/src/client/panel/view-mount-client.ts
  - packages/engine/src/application/collaboration-view.ts
  - packages/commands/src/view/unified.ts
  - packages/commands/src/view/server.ts
---

# dsh sidebar mount endpoint: thin iframe shell over shared view routes

## Context

The dsh sidebar used to compose a store-backed multi-view dashboard snapshot over its own RPC panel surface. That panel-era RPC surface, its per-view readers and the execution projection layer are retired. Today the DSH right sidebar is a **thin iframe shell**: the host service answers one mstar/viewMount request with a workbench URL, and `packages/dsh/src/client/panel/PanelView.tsx` renders `mstar view serve --embed=sidebar` inside an iframe (see `packages/dsh/README.md` and the single-UI clean-cut ADR [2026-12-27-single-ui-clean-cut.md](../../adr/implemented/architecture/2026-12-27-single-ui-clean-cut.md)).

The panel-specific snapshot machinery is gone, but the reusable transport-composition lessons survived and are visible in the current mount endpoint (`packages/dsh/src/panel/view-mount-endpoint.ts`). Workflow-gate configuration keys were removed from the shared plugin config; `normalizeWorkflowName` remains there as the display-name sanitizer, not as a live workflow authorization policy.

## Guidance

### 1. One typert contribution per package-and-face pair — a new endpoint rides the existing one

typert admits exactly one contribution per package-and-face pair (`<package>#<face>`). A second `ctx.typert.register` for the same pair throws, so the mstar/viewMount descriptor rides the existing engine-status contribution's `invocations` array in `packages/dsh/src/engine-status-endpoint.ts` (see `mstarEngineStatusContribution` around line 253), while its own cordis service stays separate under service key `mstarViewMount` (`VIEW_MOUNT_SERVICE` in `packages/dsh/src/panel/view-mount-endpoint.ts`). Wire constants live in one place (`packages/dsh/src/engine-status-wire.ts`: namespace `mstar`, method `viewMount`, joined path constant `VIEW_MOUNT_ENDPOINT`).

Consequences:

- **Descriptor list and service install are separate installs with separate optionality.** The descriptor is added to the `invocations` array; the service is installed via `installServiceOnce` (`packages/dsh/src/gates/_shared.ts`), which probes `ctx.get(key)` before constructing. Endpoint registration inside `ctx.inject(['typert'], ...)` catches only errors whose message includes `already registered` and rethrows anything else (`packages/dsh/src/engine-status-endpoint.ts` around line 331).
- **A spec that hand-mounts one service does not prove wire registration.** Assert the composed plugin registers every descriptor on the shared contribution, because a duplicate contribution fails at plugin apply/boot.

### 2. Share the generic read layer; keep transport code thin

Validation belongs in the shared layer, not duplicated per transport:

- `packages/engine/src/application/collaboration-view.ts` — validates dashboard filters (`dashboardFilters`) and reads views through `readDashboardView` over the shared `withStoreRead` envelope (`packages/engine/src/application/collaboration-read.ts`), returning a uniform failure shape (`dashboardFailure`).
- `packages/commands/src/view/unified.ts` and `packages/commands/src/view/server.ts` — own the HTTP workbench route table and query handling, calling the shared engine view functions rather than restating their validation rules.
- `packages/dsh/src/panel/view-mount-endpoint.ts` — owns only the sidebar mount contract: validate mount inputs, start or reuse the embedded `mstar view serve` listener, and return its URL. It delegates listener startup to `startView` from @mstar-harness/commands.

The test of the split: adding or adjusting a transport requires zero duplicated domain-validation code in the transport file.

### 3. Resolve workspace, session and harness root server-side — never trust client-asserted ids

`packages/dsh/src/panel/view-mount-endpoint.ts` answers its validation chain **entirely before starting or reusing a listener**:

1. Argument shape: non-empty `sessionId` and an absolute, traversal-free `cwd`.
2. Session resolved on the server: live `ctx.sessions.get(id)` first, then the session controller's persisted `inspect(id)` fallback.
3. Client-asserted `cwd` must equal the resolved session cwd (`cwd-mismatch` refusal otherwise).
4. Client-asserted `origin` must be a bare `http(s)` origin — no wildcard, path, query, fragment, credentials or non-http scheme — and must be **same-site** with the workbench origin (`isSameSiteOriginPair`), because cross-site frames cannot send the `SameSite=Lax` session cookie (`cross-site-origin` refusal with explicit local-host recovery instructions).
5. Harness directory comes from the server-resolved session cwd (via the workspace resolver) or the boot-resolved config root — never from a client-asserted harness path. Absence is a typed `no-harness` result, not a guessed workspace.

### 4. Use explicit ready/unavailable unions with recovery text — never an ambiguous null

`ViewMountResult` is a discriminated union:

- `ViewMountReady`: `{ status: 'ready', url }`
- `ViewMountUnavailable`: `{ status: 'unavailable', reason, recovery }`

Every refusal reason (`invalid-session-id`, `invalid-cwd`, `cwd-refused`, `session-not-found`, `session-inspect-failed`, `cwd-mismatch`, `invalid-origin`, `cross-site-origin`, `no-harness`, `start-failed`, `internal-error`, etc.) maps through one `RECOVERY` table to operator-actionable recovery text (`refused(reason)` helper). A collapsed `null` or `undefined` cannot tell a user apart "not a dsh session", "cwd does not match", "cross-site origin blocks the cookie", and "listener failed to start".

The client side mirrors this honesty: `packages/dsh/src/client/panel/view-mount-client.ts` parses the answer and returns a typed failure rather than trusting arbitrary shapes, and `packages/dsh/src/client/panel/PanelView.tsx` renders a retry affordance when the mount is unavailable or the frame is unreachable. A stale or missing target must clear or hide the frame rather than leaving a dead iframe visible.

### 5. Bound and deduplicate host resources, and cache listeners safely

The endpoint caches running workbench listeners (`VIEW_MOUNT_CACHE_CAPACITY = 32`), keyed per target, with FIFO eviction by first start that closes the oldest settled listener — and when every cached entry is still in flight, waits for the oldest pending start to settle before evicting. Concurrent mount requests therefore do not leak unbounded HTTP servers.

On the client, `packages/dsh/src/client/panel/view-mount-client.ts` is a one-shot request per mount or explicit retry (no polling timer): the current thin shell does not run a background snapshot scheduler at all. If you add any future async refresh loop on top of a cached read, the older scheduler lesson still applies: a refresh demand raised while one is already outstanding must be coalesced into a remembered follow-up demand, never silently dropped.

## What Didn't Work

- **A second typert.register for the new endpoint on the same package face.** Throws one-contribution-per-face; ride the existing contribution's `invocations` array.
- **Letting the client assert the workspace/harness root without server-side session binding.** A client-supplied `cwd` or harness path could redirect the listener to another workspace; `packages/dsh/src/panel/view-mount-endpoint.ts` refuses unless it equals the server-resolved session cwd.
- **Collapsing unavailable reasons into `null` or a generic error string.** Loses the machine-readable `reason` and specific `recovery` that `packages/dsh/src/client/panel/PanelView.tsx` needs to guide the operator.
- **Assuming cross-site origins work for the embedded workbench.** They break `SameSite=Lax` cookie auth; enforce same-site origin pairing at mount time and return the local-host recovery text.

## Why This Matters

A host sidebar that mounts a shared workbench should be a narrow, auditable adapter, not a second application server. Keeping typert contribution topology single, resolving identity and paths on the server, and returning explicit ready/unavailable unions makes failures diagnosable instead of rendering as a blank or silently wrong panel.

## When To Apply

Adding a method to an existing dsh typert package face, extending `packages/dsh/src/panel/view-mount-endpoint.ts` or `packages/dsh/src/client/panel/PanelView.tsx`, or designing any host-to-iframe mount handshake. Related reading: [2026-12-27-single-ui-clean-cut.md](../../adr/implemented/architecture/2026-12-27-single-ui-clean-cut.md), `packages/dsh/README.md`, and `design-system/` (summarized by root `DESIGN.md`).
