# ADR: The dashboard has four destinations, and each page reads only its own authority

Status: implemented — Overview, Issues, Projects and Runtime are the four primary destinations, Workflows and Iterations are Runtime's two browsers, and every page states facts from the read it made rather than from an aggregate fetched for someone else.
Archived: 2026-12-31 — superseded by the single `mstar view` workbench clean cut
Superseded-by: docs/adr/implemented/architecture/2026-12-27-single-ui-clean-cut.md

Date: 2026-12-08

## Problem

The shell drifted into being the dashboard's data owner. One aggregate of five members was fetched on every navigation, a second read answered "the first project" for the project-scoped destinations, and the navigation exposed Workflows, Iterations and the four destinations as undifferentiated peers. Each of those produced a defect that could not be fixed locally:

- A page could not state its own scope. The Overview is the one destination that answers before a project is chosen, and it was fed from a payload whose other consumers had already decided what "the" project was.
- A collaboration-only page could be emptied by an unrelated authority. The aggregate opened the execution store to compose its members, so an unmigrated or missing store turned "no open residuals" into a claim the page had not read.
- The footer's count described a page the reader had left, because the shell kept the last aggregate it had rather than the facts of the displayed page.
- A browser that read one page of the engine's default limit presented that page as the list.
- Workflows and Iterations were addresses a reader could reach two ways, so a record opened from a list and a record opened from the graph had different Back answers, and the retired top-level hashes would have added a third.

## Decision

The dashboard is four primary destinations, and each page owns its read.

- `PRIMARY_DESTINATIONS = ["overview", "issues", "projects", "runtime"]` in `packages/cli/web/route.ts` is the navigation. `RUNTIME_BROWSERS = ["workflows", "iterations"]` are the two lists under Runtime at `#runtime/workflows` and `#runtime/iterations`; the execution graph is Runtime's own page, and the Runtime sub-navigation labels that page with the screen's own title because it is the destination, not a fifth one.
- The retired top-level destinations are **removed, not aliased**: an unrecognised address lands on the landing destination. There is no legacy-hash table, no redirect and no alias that keeps a retired address working, so a record has one address and one way back.
- A record returns to what opened it. `DETAIL_PARENT` declares each record kind's browser, and the return target answers three cases in order: a record whose own address carries a project scope returns to that project's Issues feature, a record that recorded a non-record origin returns to that address, and otherwise the static parent — the browser that lists the record's kind, or the graph for a browser. It never answers another record, which would move the reader sideways.
- The two display reads are split by authority, and each view declares what it needs before a handle opens. `overview` is a collaboration-only aggregate: no execution store, no document source, no projection, so an unavailable execution authority cannot empty or break it. `runtime` is an execution-only display read: it decodes the graph with the same authoritative decoder every state read uses (`readExecutionStateGraph`), inside the read transaction the handle already owns, returns `RuntimeDTO`, and publishes no mutation token, coordinator session or integration lease — serving a page is not taking authority.
- Dashboard views no longer observe lazy projection files: `projection.ts` and the per-view projection flag were removed, so `packages/engine/src/application/store-read.ts` reports an unobserved projection (`observed: false`, `generation: null`, `freshness: "unavailable"`, `builtAt: null`) — an absence of observation rather than a health verdict.
- Completeness has one source: the transport envelope. `ReadEnvelope.collaboration` is the scoped observation, and a consumer reads its `completeness`/`code` — it never derives completeness from an empty payload or a UI model's own state. A `partial` or `unavailable` observation downgrades the members it answered and refuses the lists whose rows require collaboration, each with the authority's own named cause.
- Reads are demand-driven. `queryDashboard` builds the per-view source declaration and `readDashboardView` answers one view per request; only the mounted destination reads, no page reads another page's aggregate, and the footer states the open-issue count and revision the Overview destination's own read reported — the one destination that reports footer facts, so every other page shows neither — keyed by the address they were read for and dropped when the address changes.

The resulting behavior is stated in [store-authority.md](../../../specs/architecture/store-authority.md) (dashboard view reads) and [collaboration-authority.md](../../../specs/architecture/collaboration-authority.md) (the overview aggregate); this record keeps only the choice and its cost.

## Alternatives considered

- **Keep the aggregate as the shell's data source.** Rejected: it made the shell the dashboard's read authority. Every page inherited five authorities' refusals, and a collaboration-only page could not survive an unavailable execution store. The alternative that fixes it inside the aggregate — per-member optionality everywhere — answers the same page five times and still leaves the footer without an owner.
- **Keep `#workflows` and `#iterations` as aliases of the nested browsers.** Rejected: an alias is a second address for one record, so Back from a record reached through the old hash answers a page the reader navigated to in a different shape. The project's rule that retired destinations are unrecognised input exists to keep one address per record.
- **Promote Workflows and Iterations to primary destinations (six in the navigation).** Rejected: they are not peer pages of Overview and Issues; they are two lists of the execution working set, and a reader who wants a plan's workflow is asking a Runtime question. A flat list of six also loses what the nesting states — that both lists belong to Runtime and share its sub-navigation — and leaves every host to rediscover it.
- **Let the UI derive completeness from what it received.** Rejected: "no rows" and "the authority could not be observed" are different facts, and a payload cannot distinguish them. Deriving it in the view makes each consumer a second judge of the same observation, so two surfaces can disagree about the same read.
- **Give `overview` an execution member so one page shows everything.** Rejected: it re-couples a collaboration page to a disposable authority and re-breaks the property this change buys — that the Overview's facts remain readable when the execution store is not.
- **Read every destination's view up front so the footer always has facts.** Rejected: it is the aggregate again under another name, and a count from a page the reader is not looking at is a claim about a page nobody asked for.
- **Let the engine page every view by the same default.** Rejected: the default is a safety bound, not a consumer's page size. A list that filters in the browser needs either the whole set or a disclosed truncation, and which of those is right belongs to the consumer, not to the view.

## Consequences

- A page states only what its own read answered. The cost is that a surface needing two destinations' facts makes two reads; that is accepted, because the alternative is a shared aggregate whose failures are indistinguishable from each other.
- Each consumer now declares its page size and its truncation behavior. The dsh panel's Workflows browser reads one engine-default page and filters within it without disclosing truncation, while its Iterations browser asks for the ceiling and discloses truncation from the DTO's `total`, and its assign picker walks every page because it needs the whole set. That delta is a recorded limitation owned by `packages/dsh/src/client/panel/panel-shell.tsx`, not a property of the view: a reader who searches the Workflows browser for a workflow past the first page does not find it, and the fix, if wanted, is a consumer change to a walk-all read.
- Adding a destination is now three edits with a gate on each: a `PRIMARY_DESTINATIONS` entry with its route, a view with its `viewSources` declaration, and — when the view reads a new authority — the completeness rule that authority requires. A destination added without a declared source set is refused by `withStoreRead` rather than answered partially.
- The retired hashes stay retired. Nothing in the tree may reintroduce an alias for them; a compatibility layer there would silently restore the two-address problem this record removes.
- The four-destination navigation is shared: the CLI shell, the design prototype and the dsh panel render the same four entries with the same two browsers, so a host that shows a different shape is a defect in that host, not a permitted variation.
