# ADR: Single UI clean cut — one `mstar view` workbench, repository-level design system, and DSH thin iframe mount

Status: implemented — one offline workbench (`mstar view`) and one repository-level design-system source replace the duplicate dashboard/React UI and the DSH panel's own renderer.
Date: 2026-12-27
Supersedes: docs/adr/archived/architecture/2026-12-08-dashboard-destination-and-read-authority.md, docs/adr/archived/process/2026-12-21-rc7-light-ceremony-convergence.md (dashboard/UI surface)
Scope: design-system source location, `@mstar-harness/ui` and `mstar dashboard` retirement, `mstar view` as the single UI, and the DSH right-sidebar panel mount

## Problem

Two UI stacks rendered the same Morning Star product surface. `mstar dashboard` shipped a separate React web client (`packages/cli/web/`) and dashboard server, while `@mstar-harness/ui` carried a second component, locale and token tree; the design-system prototype and `tokens.css` lived inside that package even though `packages/cli/web-view/build.ts` was the only production consumer of the tokens. The DSH right-sidebar panel rendered its own React screens from `panelSnapshot` / `dashboardView` / milestone write channels and repeated collaboration views that `mstar view serve` already serves read-only.

Without a single-UI decision, every new review surface has to be built twice, tokens and screens drift between the dashboard, the unified workbench and the sidebar panel, and the repository keeps paying for a second build chain, React dependency surface, CI jobs and command registration for a surface the unified workbench already replaces. Deleting `packages/ui/` also forces the design-system source to have a home outside that package, because the `mstar view` asset build reads its tokens from disk.

The DSH plugin's gate files (`packages/dsh/src/gates/**`) are frozen for this change, so the retirement cannot assume a free edit of their command-effect stubs.

## Decision

`mstar view` is the single Morning Star UI. Its `mstar view serve` command (including `--embed=sidebar|panel`, `--frame-ancestors`, and `--bundle`) is the only workbench; review packets, read-only collaboration Issues and Milestones panels, embedded chrome, theme/locale propagation and `?full=1` pop-out all come from that one offline server and asset bundle.

The design system source lives at repository level in `design-system/`: `tokens.css` is the only CSS token implementation, beside `prototype.html`, `snapshot.json`, `snapshot.ts`, `prototype-baseline.ts` and `README.md`. `packages/cli/web-view/build.ts` assembles the `mstar view` stylesheet from `design-system/tokens.css`, and `bun run design-system:snapshot:write` / `bun run design-system:snapshot:check` own the prototype fixture commands. `DESIGN.md` and `AGENTS.md` point at that directory.

`@mstar-harness/ui` (`packages/ui/`) and `mstar dashboard` are removed with no compatibility alias, hidden command or shim: the command family, dashboard server, store-read adapter, legacy React web client, dashboard web build script, `./dashboard` export, gate/navigation/tool-profile registration, MCP fold purpose, release surface entry, `ui:build` script, and the `test-ui` / `test-cli-web` CI jobs are gone, and invoking `mstar dashboard` is an unknown command. The collaboration read functions previously exported from the engine dashboard-view module now live in `packages/engine/src/application/collaboration-view.ts` under unchanged export names, and `mstar view serve` keeps its read-only `GET /api/issues`, `GET /api/issues/<id>` and `GET /api/milestones` routes.

The DSH right-sidebar panel is a thin iframe shell. The host exposes `mstar/viewMount` on the shared `/api` gateway: it resolves the session workspace server-side, validates the claimed cwd and the dsh origin, resolves `{HARNESS_DIR}`, and starts or reuses `startView({ harnessDir, port: 0, bind: "127.0.0.1", embed: "sidebar", frameAncestors: [origin], lang })`, answering `{ status: "ready", url }` or `{ status: "unavailable", reason, recovery }`. The client keeps the same one tab type and the `sidebar.right.pane.tab` / `sidebar.right.pane.tab.title` seats, renders the returned URL in an iframe with host `theme` and `lang` query parameters, offers a one-click `?full=1` pop-out link, and shows explicit recovery guidance with retry when the workbench is unavailable. The old `panelSnapshot`, `dashboardView` and milestone write channels and their React panel are removed; `packages/dsh/package.json` no longer depends on `@mstar-harness/ui`.

`packages/dsh/src/gates/**` stays unchanged. `CommandEffects` in `packages/commands/src/types.ts` keeps an optional `startDashboard?` type field only because the frozen `packages/dsh/src/gates/native-commands.ts` still declares its stub in `NATIVE_EFFECTS`; there is no runtime implementation, command, or public export behind it, and the field is removed when the gate freeze lifts.

## Alternatives considered

- **Keep both UIs and let `mstar view` and `mstar dashboard` coexist.** Lost: the repository would maintain two token sources, two asset build chains, two React/vanilla renderers for the same collaboration data, and two command/CI surfaces; every new review capability would still be duplicated, and the drift the clean cut removes would remain.
- **Keep compatibility shims — a `mstar dashboard` alias, re-exports from `@mstar-harness/ui`, or a panel-snapshot adapter.** Lost: an alias keeps the retired command visible in help, grammar, MCP, gate registry and navigation coverage while pretending the surface still exists, and re-exports keep the dead package boundary alive. The clean cut is smaller, leaves one observable behavior (the command is unknown), and avoids tests pinning removed contracts.
- **Keep the DSH panel rendering its own React screens against host read channels.** Lost: it duplicates workbench screens and design tokens, requires separate server reads and milestone write endpoints, and couples the sidebar to `@mstar-harness/ui`. A thin iframe over `mstar view serve --embed=sidebar` reuses the unified workbench, its embed chrome, theme/locale inheritance and pop-out, at the cost of one local listener per workspace.
- **Keep `tokens.css` and the design-system prototype inside a package (or in DSH).** Lost: the repository-level prototype is the design baseline and the `mstar view` build reads its tokens directly; a package-owned copy is exactly the second source that caused the split. Moving the source to `design-system/` leaves one readable location for humans and the build.

## Consequences

- One UI implementation and one design-system source: visual changes flow `prototype.html → snapshot.json → DESIGN.md`, and `design-system/tokens.css` feeds the `mstar view` build. Removing `packages/ui/` is a breaking change for any consumer of `@mstar-harness/ui` or `mstar dashboard`; no compatibility path exists.
- The DSH sidebar now needs a local `mstar view` listener; the host mounts one on demand per workspace, origin and language, reuses it across requests, and closes it when the service disposes. When the listener cannot start or the workspace has no harness, the sidebar shows recovery guidance and the manual `mstar view serve --embed=sidebar --frame-ancestors <dsh-origin> --lang <host-lang>` command instead of falling back to an embedded dashboard. DSH keeps React only for this thin shell.
- `packages/dsh/src/gates/**` remains frozen; the type-only `startDashboard?` seam in `CommandEffects` is an explicit temporary compatibility cost, not a runtime feature, and is removed once the gate freeze lifts.
- Offline purity remains enforced at the new boundary: the view asset build rejects external URLs and non-ASCII output, and the DSH client bundle contract rejects remote URL literals and `@mstar-harness/ui` references.
- Docs, scripts and CI now point at `mstar view`; any stale reference to the retired dashboard or UI package is a documentation defect caught by review and the pre-push lint gates rather than a live surface.
