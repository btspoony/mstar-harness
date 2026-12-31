# Architecture: object-first command surface

## Scope

This page describes the model-visible command surface: object-first family naming, per-action input admission, the coordinator/leaf seat rule, CLI and MCP discovery over one catalogue, and the recovery and navigation those surfaces emit. It covers the command definitions and transport adapters only. Engine domain internals, file-native run storage, collaboration data semantics and the shared envelope contract belong to [store authority](store-authority.md), [collaboration authority](collaboration-authority.md) and [agent navigation](agent-navigation.md).

## Current state

### One catalogue, object-first families

`getCommandDefinitions()` in `packages/commands/src/definitions.ts` is the only registry. Every transport, help page, schema and host adapter reads it. There is no alias layer and no second registry.

A command id is `<object>.<action>`. The object prefix answers what the command operates on and the action answers what it does. The retired execution families (`plan`, `workflow`, `session`, `iteration`, `sdd`, `persist`) are gone with no aliases; their surviving capabilities are `run`, top-level `planboard`, and `verify`.

| Family | Entries |
|---|---|
| `run` | `init`, `track`, `status`, `land`, `archive` (file-native run ledgers under `{RUNS_DIR}`) |
| `planboard` | `show`, `add`, `done`, `prune` (top-level management of `{HARNESS_DIR}/planboard.md`) |
| `verify` | `init`, `packet`, `record`, `resolve-memo`, `status`, `lock-tests`, `unlock-tests`, `bootstrap`, `doctor`, `journey` (standalone blind verification and Steering Memos; `--run` selects the run evidence directory) |
| `status` | `snapshot` (read-only control-plane snapshot of active file-native run ledgers plus store-free review bundles and pending owner decisions) |
| `view` | `serve` (Review Packet Workbench listener), `list` (review packet bundles and decision counts from disk), `decisions` (pending decisions and receipts from disk), `decide` (CLI-only Owner decision receipt append) |
| `issue` | `add`, `list`, `show`, `occurrence`, `triage`, `close`, `reopen`, `waive`, `duplicate`, `supersede`, `link`, `export`, `batch`, `tech-debt` |
| `milestone` | `add`, `update`, `assign`, `list`, `status` |
| `issue-sync` | `pending`, `apply`, `ingest` |
| `store` | `upgrade`, `backup`, `collaboration` (`restore`, `adopt`, `bind`, `show`, `withdraw`, `remote status\|bind\|observe`) — all CLI-only |
| `harness` | `init`, `paths`, `sync-agents`, `config`, `report` |
| `roles` | `dispatch`, `validate`, `direct` |
| `worktree` | `verify` |
| `review` | `run`, `prepare`, `size`, `seat-prompt`, `budget`, `tally`, `report-path`, `verify`, `cleanup` |
| `pr` | `review post`, `merge-gate` (`--run <id>` or head-branch auto-match checks open Steering Memos; `pr.merge-gate.run-unreadable` and `coordination.steering-unresolved` refuse), `checks` (`--bot-check` is repeatable for multi-bot probes; `requiredCi.status` reports `none` with a warning when no required checks are configured) |
| `audit` | `report`, `scan`, `validate`, `drift` (read-only failure-signal and optional owner-decision override miner; full-profile MCP only), `health` (read-only compass and subsystem health miner; full-profile MCP only), `decision-eval` (`init`/`lint`/`score` close-call decision calibration eval; full-profile MCP only) |
| `host` | `plugin`, `detect`, `skill-root` |
| `artifact` | `pack`, `verify`, `unpack` (offline portable artifact bundles; full-profile MCP only) |
| `skill-draft` | `generate`, `promote` (CLI-only prompt-to-skill drafts) |
| `design-md` | `init-skill` (seed `.agents/skills/design-system/SKILL.md` and refresh an existing root `AGENTS.md` repo-skills marker block; full-profile MCP only) |
| `lint`, `doctor`, `schema` | each is a single-action top-level family |

### Run, planboard and verification entries

- `mstar run init|track|status|land|archive` own the file-native run ledger (see [store-authority.md](store-authority.md)). `init --plan` returns non-blocking `advisories[]` from `planQualityBar` (including `lint.plan.verification.checkpoint-goal`); `track` mechanically refuses overlapping ownership claims; `land` and `archive` refuse with `coordination.steering-unresolved` while an open Steering Memo exists; `archive` records a terminal outcome, refuses an active lock, and refuses leaf-seat sessions with `run.leaf-seat-forbidden`; `status` is the cold-resume read.
- `mstar planboard show|add|done|prune` own `{HARNESS_DIR}/planboard.md`. `show` is read-only and exits `0` for every finding class; `add` creates the board with a default `review_after` when absent and accepts optional `--evidence`; `done` refuses an ambiguous selector; `prune` removes stale and missing captured entries (`--dry-run` reports only).
- `mstar verify <verb>` manages Base-first verification manifests, blind packets, verdicts, Steering Memos, tamper-lock, verification cockpits and hermetic journeys under `{HARNESS_DIR}/evidence/<run-id>/`. Visual-surface flags (`--surface`, `--fixture-file`, `--owner-waiver-receipt`) are documented in `docs/commands.md`.

### Input admission

A definition's `input` schema is that action's schema: the fields its handler reads plus the transport fields it needs. Per-action schemas publish exactly the fields that action consumes. CLI help, `schema` and MCP `acceptedFields` are projections of that one declaration, so a sibling verb's field is never published.

`validateOne` in `packages/commands/src/admission.ts` holds CLI syntax keys and input schema keys together, so the help options and the schema cannot drift. `admitCommandInput` aggregates every diagnostic into one `usage` refusal before `execute` runs, so a malformed call performs no write. Rules:

- A sibling action's field is refused, never stripped, on CLI, MCP and direct `executeCommand` admission; every foreign and missing field is reported once with recovery.
- Direct admission rejects an undeclared top-level key before schema parsing with an `unrecognized_keys` usage diagnostic; the declared `sessionId` context selector is projected out first and never reported.
- A mode selector is a discriminated union or a declared alternative; a field from the unselected mode is foreign.
- Explicit input wins over invocation association; an ambiguous target refuses and the engine never picks the most recent one.
- Tokens and revisions are optional where the command derives them (for example `milestone.*` derives `--operation` and `--expect-store`); an explicit stale value is refused.

### Seats and identity

`packages/commands/src/coordinator-seat.ts` is the single seat rule. `SEAT_ACTIONS` declares the coordinator-only actions of otherwise leaf-reachable families: `verify.resolve-memo`, `verify.unlock-tests`, `run.archive`, and `view.decide` (`SEAT_FAMILIES` is empty). The CLI refuses leaf-seat sessions for those actions with `verify.leaf-seat-forbidden`, `run.leaf-seat-forbidden`, and `view.leaf-seat-forbidden`; the MCP `--seat leaf` guard replaces their execution with a `<command>.leaf-seat` refusal; and the dsh `pre-execute` mirror derives the same set from `isSeatDefinition` and denies a leaf seat with `leaf-seat.coordinator-action`. A new coordinator-only command is declared once in `coordinator-seat.ts`, and every guard follows automatically.

Identity is transport-specific: the CLI uses its configured identity channel with no invented session argument (resolving `--session-id`, `MSTAR_EXECUTION_IDENTITY`, `DSH_SESSION_ID`, then `MSTAR_HOST_SESSION_ID`); omp uses managed host identity injection; dsh registers no native model-facing tools, so its MCP launcher rows opt into `--trust-caller-session-id` for caller-supplied `sessionId` while dsh shells use the CLI; a generic stdio MCP connection publishes a caller selector only under `--trust-caller-session-id` and otherwise refuses identity-dependent actions, naming the CLI route. An unpinned MCP root requires an explicit root selector and never treats the launch directory as a workspace.

### CLI and MCP discovery

CLI help, MCP tool discovery, `schema`, runtime skills and host adapters read the same definitions. MCP publishes one tool per catalogue family, named `mstar_<family>` with `.` and `-` folded to `_`; a multi-action family takes a required `action` discriminator selecting a member, while a single-action family accepts its fields without an `action` field. The full-profile published tool count is the family count, derived from the catalogue rather than stated as a literal; a transport profile narrows the published families before any tool is built.

`packages/cli/src/mcp/fold.ts` builds the fold: `action` is an enum of the family's actions, the property set is the union of its members' published fields, and each action's accepted field set comes from its own input declaration. `packages/cli/src/mcp/register.ts` applies connection-level shape: an unpinned connection makes declared root selectors required, and a caller session selector is published only when the launcher trusted caller identity. `tools/list` carries a short family purpose, the action list and the `mstar_schema` retrieval handle; large action payloads stay behind `schema --command <id>`.

**CLI-First MCP opt-in.** Default installs expose 0 MCP tools: `init`/`setup` and the default host packages write no MCP launch configuration. `mstar init --with-mcp` / `mstar setup --with-mcp` (optional `--mcp-profile runtime|full`) opt in, and `mstar mcp` remains directly available.

**Tool profiles.** The transport profile filters canonical command ids before any folded tool is built (`packages/commands/src/tool-profiles.ts`). The default `runtime` profile publishes the six core control-plane families — `status`, `run`, `planboard`, `verify`, `view` and `schema` — as exactly six folded tools: `mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view` and `mstar_schema`. Every other MCP-published command id — `issue.*`, `issue-sync.*`, `milestone.*`, `worktree.*`, `roles.*`, `host.*`, `review.*`, `pr.*`, `audit.*`, `design-md.*`, `lint`, `doctor`, `harness.*`, and `artifact.*` — is published only under `mstar mcp --profile full`. CLI commands are unchanged on both profiles. A call naming an action the runtime profile does not publish refuses by name as `<id>.profile-hidden` (`hiddenActionRefusal` in `packages/cli/src/mcp/register.ts`), with `mstar mcp --profile full` as its recovery; every runtime-family action is currently in `RUNTIME_TOOL_PROFILE`.

Store-level commands, `view.decide`, and `skill-draft.*` keep their ids in the CLI and are declared CLI-only in `packages/commands/src/cli-only.ts`, one explicit entry per command with no prefix rule. CLI-only commands are omitted from MCP tool publication on both profiles: no `mstar_store` or `mstar_skill_draft` tool exists, `view.decide` is omitted from `mstar_view`'s published `action` enum, and a transport that cannot carry one returns a named `<id>.cli-only` refusal naming the verbatim CLI command.

### Review Packet Workbench family

The `view` family projects `view.serve` (`effects: ["service"]`), `view.list` (`effects: ["read"]`), `view.decisions` (`effects: ["read"]`), and CLI-only `view.decide` (`effects: ["write"]`) through the same catalogue. MCP publishes `mstar_view` with `action` restricted to `serve`, `decisions`, or `list` (omitting `decide`; explicit `mstar_view({ action: "decide" })` refuses with `view.decide.cli-only`). Exact flags, defaults, and option wording belong to `view serve --help`, `view list --help`, `view decisions --help`, `view decide --help`, `status snapshot --help`, and `mstar schema --command <id>`.

- `view serve` resolves a harness root (`--harness <path>` is an explicit harness-root selector; in a Git repository it must resolve to the main worktree's harness root, and a linked-worktree `.mstar` refuses `harness.root-not-main`; it scopes only `notes`, `iterations`, and `evidence`) and starts the Review Packet Workbench HTTP server. The server never opens `collaboration.db` directly; collaboration panels read through the engine collaboration views.
- The listener binds only `127.0.0.1` by default, `tailscale` (`100.64.0.0/10` non-internal IPv4), `lan` (non-internal, non-loopback, non-link-local IPv4 excluding `100.64.0.0/10`, preferring physical interfaces), or a specific IP; wildcard addresses refuse. It exchanges the printed URL's `?token=` for an `HttpOnly`, `SameSite=Lax` cookie, enforces `Host` against the bound `host:port`, loopback alias, or a startup `--trust-proxy` allowlist entry, refuses nested `.mstar` segments and sensitive filenames (`view.sensitive-path`, HTTP `403`), and serves HTML prototypes and `visual-compare/index.html` reports only inside capability-scoped sandbox frames.
- `view list` reads disk without a server (`--root <notes|iterations|evidence>`, `--pending`, `--harness`) and returns `data.bundles` with `bundleId`, `root`, `relPath`, `title`, `standalone`, `pendingCount`, `approvedCount`, `changesRequestedCount`, `fileCount` (excluding `owner-decisions.md`), `deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`, and optional `evidence`. `visual-compare/index.html` files index as kind `report`, never as prototype slots.
- `view decisions` reads pending decisions and append-only receipts from bundle packets under `notes` and `evidence`; pending items expose `supersedesDecisionId` and `priorRevision`. `view` discovers evidence bundles both at `evidence/<run>/` and nested at `evidence/<run>/<plan>/` (`evidence:<run>/<plan>`). `view decide` (CLI-only) appends one Owner decision receipt to `owner-decisions.md` with `O_APPEND | O_NOFOLLOW`, synchronously resolves `steering:*` memos on `evidence:` bundles (rolling back the receipt on failure), refuses leaf-seat sessions with `view.leaf-seat-forbidden`, refuses stale or unknown supersession (`view.stale-decision`, `view.unknown-supersedes`), and returns `code: "view.decided"` with `data: { receipt, recordsCount }`.
- `status snapshot` (`effects: ["read"]`, `--harness`, `--root <notes|iterations|evidence>`, `--pending`) returns `{ runs, review }`: `runs` lists active file-native run ledgers (`id`, `status`, `mode`, `base`, `target`, `plan`, tracks) and `review` returns `{ bundles, pendingDecisions }` using the `view list` bundle summary shape.
- Evidence comparisons prefer `Prototype vs CP` pairs with the latest captured CP, expose a searchable grouped scenario selector, and render `visual-compare/index.html` reports in a contained packet-scoped iframe.

### Recovery and navigation

Every `ok` and `refused` envelope may carry top-level `next?: string[][]`, where each inner array is one complete, grammar-valid argv command derived from engine state. `packages/commands/src/families/navigation.ts` exports `withNavigation`, `SESSION_SELECTOR_VERBS`, `scopedArgv` and `scopedNext`; `wrapCommandNavigation` and `withClassifiedNavigation` in `packages/commands/src/navigation-coverage.ts` wrap envelopes with producer or classified navigation, and `packages/commands/src/refusal-recovery.ts` renders recovery registry argv and actions.

A refusal names its cause and a supported recovery; recovery text is literal and checked against the live CLI grammar by the refusal-quality and refusal-recovery lints, not assembled at runtime. Plugin and CLI version skew produces a named refusal with an upgrade or CLI recovery instead of a stack error. The envelope contract, failure facts and the navigation rules are stated in [agent navigation](agent-navigation.md).

### Collaboration exclusion

Collaboration is repository-scoped: `issue`, `milestone`, `issue-sync` and the collaboration subset of `store` address the repository directly with no project selector. Collaboration commands stay model-visible because they express user decisions that cannot be derived from run state.

## Invariants

- One registry. CLI help, MCP discovery, `schema`, skills and host adapters read `getCommandDefinitions()`; an alias or second registry is a defect.
- Retired execution families stay unknown commands; no compatibility alias re-exposes them.
- A sibling action's field is refused, never silently stripped, on every transport.
- One seat rule (`coordinator-seat.ts`) drives both leaf guards; a new coordinator-only command is added there once.
- CLI-only commands are declared one by one and publish a named `<id>.cli-only` refusal instead of silence.
- Tool profiles filter command ids before tool construction; no prefix rule and no runtime permission semantics.
- Every live command carries exactly one risk record (see [command-risk-tiers.md](command-risk-tiers.md)) and one outcome classification.
- Recovery argv is state-derived, grammar-valid, and fixture-executable; prose-only recovery is not proof.

## Where it lives

| Concern | Location |
| --- | --- |
| Command catalogue | `packages/commands/src/definitions.ts`, `packages/commands/src/families/*.ts` |
| Envelope and admission | `packages/commands/src/envelope.ts`, `packages/commands/src/admission.ts` |
| Tool profiles and CLI-only commands | `packages/commands/src/tool-profiles.ts`, `packages/commands/src/cli-only.ts` |
| Seat rule | `packages/commands/src/coordinator-seat.ts` |
| Risk tiers and gate registry | `packages/commands/src/gate-registry.ts` (see [command-risk-tiers.md](command-risk-tiers.md)) |
| Refusal recovery | `packages/engine/src/kernel/refusal-recovery.ts`, `packages/commands/src/refusal-recovery.ts` (see [refusal-recovery.md](refusal-recovery.md)) |
| CLI/MCP projections | `packages/cli/src/command-adapter.ts`, `packages/cli/src/mcp/fold.ts`, `packages/cli/src/mcp/register.ts` |
| View family | `packages/commands/src/families/view.ts`, `packages/engine/src/domains/view/`, `packages/cli/web-view/` |
| Full-surface outcome inventory | `packages/commands/src/navigation-coverage.ts` |

## Change obligations

- **A new command family or action** → add its definition, its risk record, its outcome classification, its tool-profile membership, and the matching skill reference in one change; a removed command also updates its navigation/replacement entry.
- **A changed seat requirement** → update `coordinator-seat.ts` and the seat section here; both leaf guards follow without a second list.
- **A changed CLI-only set** → update `cli-only.ts`, the named refusal, and the tool-profile description here.
- **A changed tool profile** → update `tool-profiles.ts`, this page, `docs/runtime-reference.md` MCP section, and the profile tests together.
- **A changed view family flag or route boundary** → update `view --help` contracts, this page, and `docs/commands.md`.
