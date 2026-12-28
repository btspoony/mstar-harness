# Architecture: object-first command surface

## Scope

This page describes the model-visible command surface: object-first family naming, per-action input admission, the coordinator/leaf seat split, CLI and MCP discovery over one catalogue, and the recovery and navigation those surfaces emit. It covers the command definitions and transport adapters only. Engine domain internals, execution-store tables, collaboration data semantics and the shared envelope contract belong to [store authority](store-authority.md), [collaboration authority](collaboration-authority.md) and [agent navigation](agent-navigation.md).

## Current state

### One catalogue, object-first families

`getCommandDefinitions()` in `packages/commands/src/definitions.ts` is the only registry. It publishes 125 definitions across 25 families; every transport, help page, schema and host adapter reads it. There is no alias layer and no second registry.

A command id is `<object>.<action>`. The object prefix answers what the command operates on and the action answers what it does, so execution entries read `plan run`, `plan done`, `workflow resume` and `iteration run` rather than a flat `run`/`done`/`verify`. Cross-object reads keep their own top-level families (`status`, `lint`, `doctor`, `schema`, `harness`).

| Family | Entries |
|---|---|
| `plan` | `run`, `status`, `prepare`, `progress`, `done`, plus plan-scoped `issue-add`, `issue-close` and `findings-cleanup` |
| `workflow` | `status`, `resume`, `close`, `evidence`, `cleanup`, `config`, `delivery-snapshot`, `note` |
| `session` | `run`, `origin` |
| `iteration` | `run`, `status`, `next`, `push-check`, `planboard` |
| `worktree` | `register`, `verify`, `qc-alignment`, `cleanup` |
| `review` | `run`, `prepare`, `size`, `seat-prompt`, `budget`, `tally`, `report-path`, `verify`, `seats`, `validate-qc-report`, `cleanup` |
| `pr` | `review post`, `merge-gate`, `checks` (`--bot-check` is repeatable for multi-bot probes, and `requiredCi.status` reports `none` with a warning when no required checks are configured) |
| `sdd` | `workspace`, `task-brief`, `review-package`, `check-context`, `checkpoint`, `resume`, `exec` |
| `verify` | `init`, `packet`, `record`, `resolve-memo`, `status`, `lock-tests`, `unlock-tests`, `bootstrap`, `doctor`, `journey` (standalone blind verification and Steering Memos; `prototype-drift` verdict supported; no `store.db` or plan required) |
| `status` | `validate`, `snapshot` (read-only control-plane snapshot combining bounded active execution workflows with store-free review bundles and pending owner decisions) |
| `persist` | `write`, `get`, `list`, `delete` |
| `harness` | `init`, `paths`, `config`, `report` |
| `audit` | `report`, `scan`, `validate`, `drift` (`drift` is the read-only failure-signal drift miner; on MCP it is a `mstar_audit` action published only on the full profile) |
| `host` | `plugin`, `detect`, `skill-root` |
| `roles` | `dispatch`, `direct`, `validate` |
| `issue` | `add`, `list`, `show`, `occurrence`, `triage`, `close`, `reopen`, `move`, `waive`, `duplicate`, `supersede`, `link`, `export`, `batch`, `tech-debt` |
| `milestone`, `issue-sync`, `store` | repository-scoped collaboration and data-lifecycle verbs; the `project` tier and family are removed |
| `lint`, `doctor`, `schema` | each is a single-action top-level family |
| `view` | `serve` (Review Packet Workbench listener), `list` (review packet bundles and decision counts read from disk without a server), `decisions` (pending decisions and receipts read from disk without a server), `decide` (CLI-only Owner decision receipt append without a server) |
| `artifact` | `pack`, `verify`, `unpack` (offline immutable portable artifact bundles; maintenance-only MCP profile — published only under `mstar mcp --profile full`) |
| `skill-draft` | `generate`, `promote` (CLI-only prompt-to-skill draft generation and human-reviewed promotion; omitted from MCP on both profiles, so no `mstar_skill_draft` tool is published) |

### Plan and Workflow daily entries

Eight entries are the daily Plan/Workflow surface: `plan run`, `plan status`, `plan progress`, `plan done`, `workflow status`, `workflow resume`, `workflow close` and `workflow cleanup`.

- `plan run` reads a linted plan, derives identity from the document and branch anchors from the plan's own declarations (soft-landing non-parse/ceremony `lint.plan.*` and `lint.plan-quality.*` findings as `recovery.warnings[]`, deriving matching non-protected checkout scope with `plan.scope-derived`), opens one execution transaction and records one supplied checkpoint. An existing plan returns current state or takes a supplied checkpoint without re-registering. A plan already owned by another workflow refuses instead of creating a second workflow.
- `plan status` is the read projection of plan and workflow state; `workflow status` is the read projection of one workflow, including its notes coverage.
- `plan progress` records a checkpoint under the caller's existing binding.
- `plan done` requires coordinator authority, re-proves reviewed-head and acceptance evidence, records plan completion, and reports implementation completion and delivery completion as separate facts. It never merges.
- `workflow resume` binds or recovers the coordinator seat, accepts a reason, an operation id and an optional attestation, and returns `ok` with `replayed: true` when the calling identity already holds the target.
- `workflow close` verifies every required plan row and delivery proof (accepting inline `--compound-outcome` / `--compound-reason`, soft-landing omitted `delivery.compound` as `delivery.compound-advisory` and deleted merged worktrees as `delivery.merge-unverified-locally` after checking target-branch Git proof from the control checkout; standalone plan close checks emit `PLAN_DELIVERY_*` codes while iteration checks emit `PHASE6_*`), records the terminal close and reports the actual delivery state. It grants no merge authorization.
- `workflow cleanup` is the explicit discard after a valid terminal close and required promotion; it requires a reason and deletes only execution rows.

`plan prepare`, `workflow evidence`, `workflow config`, `workflow delivery-snapshot` and `workflow note` remain independently callable reliability entries. They are not part of the eight-entry daily surface, and they are not duplicated by it: `plan run` and `plan done` compose their operations only within one invocation that consumes the result.

Every daily entry is one-shot and waits for no model. Among the eight daily entries, none merges, publishes a product, deletes, captures or closes an issue, or cleans execution state outside `workflow cleanup`; none writes `Done` outside `plan done`. Plan-scoped issue capture and closure (`plan issue-add`, `plan issue-close`) and the collaboration actions are explicit writes outside that set.

### Input admission

A definition's `input` schema is that action's schema: the fields its handler reads plus the transport fields it needs. Per-action schemas — including every `issue.*` verb and `plan.issue-add` / `plan.issue-close` — publish exactly the fields that action consumes. CLI help, `schema` and MCP `acceptedFields` are projections of that one declaration, so a sibling verb's field is never published.

`validateOne` in `packages/commands/src/admission.ts` holds CLI syntax keys and input schema keys together, so the help options and the schema cannot drift. `admitCommandInput` aggregates every diagnostic into one `usage` refusal before `execute` runs, so a malformed call performs no execution-state write. Rules:

- A sibling action's field is refused, never stripped, on CLI, MCP and direct `executeCommand` admission; every foreign and missing field is reported once with recovery.
- Direct admission rejects an undeclared top-level key before schema parsing with an `unrecognized_keys` usage diagnostic; the declared `sessionId` context selector is projected out first and never reported.
- A mode selector is a discriminated union or a declared alternative; a field from the unselected mode is foreign.
- Explicit input wins over invocation association; an ambiguous target refuses and the engine never picks the most recent one.
- A fact the linted document declares is derived, not requested; a required fact it does not declare is explicit input, and its absence names the source field once.
- Tokens and revisions are optional on explicit entries; the combined entries resolve them inside the transaction.

### Seats and identity

`packages/commands/src/coordinator-seat.ts` is the single seat rule. The MCP `--seat leaf` guard and the dsh `pre-execute` mirror both derive from it, and a regression suite pins the derivation to the whole catalogue.

| Seat class | Entries |
|---|---|
| Coordinator-only | every `workflow` action except `workflow status`, plus `plan run`, `plan done`, `iteration run`, `session run` and `worktree register` |
| Acts through an existing binding | `plan prepare`, `plan progress`, `plan issue-add`, `plan issue-close` |
| Read-only | `plan status`, `workflow status`, `status validate`, `status snapshot`, `iteration status`, `iteration next`, `iteration push-check`, `iteration planboard`, `issue tech-debt`, `roles validate`, `host plugin`, `pr checks`, `review validate-qc-report`, `review size`, `review seat-prompt`, `review budget`, `review tally`, `review report-path`, `review verify`, `worktree verify`, `worktree qc-alignment`, `harness paths`, `host detect`, `host skill-root`, `schema`, `view decisions`, `view list` |
| Keeps its current reachability | `review run`, `review prepare`, `review seats` (`--dual`, `--pr-bot`), `review cleanup`, `verify` (`init`, `packet`, `record`, `resolve-memo`, `status`), `worktree cleanup`, `pr` (`review post`, `merge-gate`), and every collaboration, scaffold and acceptance entry |

A leaf shell holding an existing coordinator binding keeps its route on binding-through actions: the command layer does not stamp the leaf-seat fact into the engine identity for those ids, so `plan prepare`, `plan progress`, `plan issue-add` and `plan issue-close` succeed under the existing binding. A leaf without that binding is refused before any store mutation by the engine's session authority (`coordination.identity-mismatch` when another coordinator session is live), and coordinator-only entries keep their refusal before any store work: `plan run`, `plan done` and workflow writes answer `coordination.leaf-seat`, `iteration run` and `session run` answer their own `<family>.<action>.leaf-seat`, and `worktree register` reaches the engine's coordination check before any store work.

A leaf and a minted identity addressing another scope are refused before the command runs. Identity is transport-specific: the CLI uses its configured identity channel with no invented session argument; omp uses managed host identity injection; dsh uses `exec.agent.id` through native tools; a generic stdio MCP connection publishes a caller selector only under `--trust-caller-session-id` and otherwise refuses identity-dependent actions, naming the CLI or native route. An unpinned MCP root requires an explicit root selector and never treats the launch directory as a workspace.

### CLI and MCP discovery

CLI help, MCP tool discovery, `schema`, runtime skills and host adapters read the same definitions. MCP publishes one tool per catalogue family, named `mstar_<family>` with `.` and `-` folded to `_`; a multi-action family takes a required `action` discriminator selecting a member, while a single-action family accepts its fields without an `action` field. The full-profile published tool count is the family count, derived from the catalogue rather than stated as a literal; a transport profile narrows the published families before any tool is built.

`packages/cli/src/mcp/fold.ts` builds the fold: `action` is an enum of the family's actions, the property set is the union of its members' published fields, and each action's accepted field set comes from its own input declaration. `packages/cli/src/mcp/register.ts` applies connection-level shape: an unpinned connection makes declared root selectors required, and a caller session selector is published only when the launcher trusted caller identity. `tools/list` carries a short family purpose, the action list and the `mstar_schema` retrieval handle; large action payloads stay behind `schema --command <id>`.

**CLI-First MCP opt-in.** Default installs expose 0 MCP tools: `init`/`setup` and the default host packages write no MCP launch configuration. `mstar init --with-mcp` / `mstar setup --with-mcp` (optional `--mcp-profile runtime|full`) opt in, and `mstar mcp` remains directly available.

**Tool profiles.** The transport profile filters canonical command ids before any folded tool is built. The default `runtime` profile publishes the five core control-plane families — `status`, `plan`, `verify`, `view` and `schema` (23 command ids) — as exactly five folded tools: `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view` and `mstar_schema`; `mstar_store` is not published on either profile. Every other MCP-published command id, including the remaining command families and maintenance actions such as `persist.*`, `issue-sync.*`, `artifact.*` and `plan.findings-cleanup`, is published only under `mstar mcp --profile full`, which keeps the complete 23-tool MCP catalogue. CLI commands are unchanged on both profiles. An action hidden inside a still-published family tool (for example `plan.findings-cleanup` in `mstar_plan`) refuses as `<id>.profile-hidden` with `mstar mcp --profile full` recovery; a wholly hidden family publishes no tool, so its tool-name call returns the transport's unknown-tool error whose correction names `mstar mcp --profile full`; the CLI-only store tool name answers with the CLI recovery route (`mstar schema --family store`); and `mstar_schema` lists hidden members with `profile: "full"` or `transport: "cli"`. Measured over stdio `tools/list`, the default runtime publishes 5 tools / 9,986 JSON bytes (from 20 tools / 30,608 before), and `--profile full` remains at 23 tools / 33,812 JSON bytes.

Store-level commands, `view.decide`, and `skill-draft.*` keep their ids in the CLI and are declared CLI-only in `packages/commands/src/cli-only.ts`, one explicit entry per command with no prefix rule (15 entries: 12 `store` actions plus `view.decide`, `skill-draft.generate` and `skill-draft.promote`). CLI-only commands are omitted from MCP tool publication on both profiles: no `mstar_store` or `mstar_skill_draft` tool exists, and `store` and `skill-draft` verbs stay off every MCP connection. Run them from a shell and discover them with `mstar schema --family store` or `mstar schema --family skill-draft`. Likewise, `view.decide` is omitted from `mstar_view`'s published `action` enum (`serve`, `decisions`, `list`), and calling `mstar_view({ action: "decide" })` explicitly returns a `view.decide.cli-only` refusal naming `mstar view decide`. The transport decision is per command and independent of what that command reads or writes: `store backup` operates on the collaboration lane, while a remote status read returns selector, binding and repository diagnostics rather than an execution-store payload.

### Review Packet Workbench family

The `view` family projects `view.serve` (`effects: ["service"]`), `view.list` (`effects: ["read"]`), `view.decisions` (`effects: ["read"]`), and CLI-only `view.decide` (`effects: ["write"]`) through the same catalogue. MCP publishes `mstar_view` with `action` restricted to `serve`, `decisions`, or `list` (omitting `decide`; explicit `mstar_view({ action: "decide" })` refuses with `view.decide.cli-only`). None of the four ids is in the coordinator-seat sets; `view.decide` is declared a `destructive-or-privileged` file writer in `packages/commands/src/gate-registry.ts`. Exact flags, defaults, and option wording belong to `view serve --help`, `view list --help`, `view decisions --help`, `view decide --help`, `status snapshot --help`, and `mstar schema --command view.serve` / `view.list` / `view.decisions` / `view.decide` / `status.snapshot`; the family definition files are `packages/commands/src/families/view.ts` and `packages/commands/src/families/status.ts`.

- `view serve` resolves a harness root (`--harness <path>` is an explicit harness-root selector, including isolated non-Git test/automation roots; in a Git repository it must resolve to the main worktree's harness root, and a linked-worktree `.mstar` refuses `harness.root-not-main`; it scopes only `notes`, `iterations`, and `evidence`, never a generic `--dir` browser) and lazily starts the Review Packet Workbench HTTP server via `startView` in `packages/commands/src/view-start.ts`. Loading the `view` family or ordinary CLI startup does not evaluate the server or its generated assets (`packages/commands/src/view/assets.generated.ts`, gitignored and emitted at build time by `packages/cli/web-view/build.ts`), and the server never opens `store.db`.
- The listener binds only `127.0.0.1` by default, `tailscale` (`100.64.0.0/10` non-internal IPv4), `lan` (non-internal, non-loopback, non-link-local IPv4 excluding `100.64.0.0/10`, preferring physical interfaces over virtual/bridge/tunnel names), or a specific IP; wildcard addresses refuse. It exchanges the printed URL's `?token=` for an `HttpOnly`, `SameSite=Lax` cookie, enforces `Host` against the bound `host:port`, loopback alias, or a startup-configured `--trust-proxy <host-or-origin[,...]>` allowlist entry (never derived from request `X-Forwarded-Host`; forwarded headers are honored only from loopback peers when `X-Forwarded-Host` matches a startup entry), refuses nested `.mstar` segments (`view.sensitive-path`, HTTP `403`) on `GET /api/document` and `GET /view/*`, serves sandboxed prototypes under per-bundle capability URLs and `Content-Security-Policy: sandbox allow-scripts`, and gates `POST /api/decisions` on session cookie, CSRF header, exact non-`null` `Origin`, JSON content type, and a 16 KiB cap.
- `--target` on `serve` (and `--bundle` on `decisions`) selects by exact `bundleId`, then exact root-relative `relPath`, then a unique case-insensitive title substring; misses and ambiguities return `view.target-not-found` and `view.target-ambiguous` pointing to `mstar view list`. `--target` narrows catalog and decision responses; the three-root `realpath` jail and auth remain the resource boundary.
- `view list` reads disk without a server or `store.db` (`--root <notes|iterations|evidence>`, `--pending`, `--harness`) and returns `data.bundles` with `bundleId`, `root`, `relPath`, `title`, `standalone`, `pendingCount`, `approvedCount`, `changesRequestedCount`, `fileCount` (excluding `owner-decisions.md`), `deeplinkPath`, `primaryFile`, `latestCheckpoint`, `latestVerdict`, `openMemoCount`, `updatedAt`, and optional `evidence` (no `stageSummary`).
- `view decide` (CLI-only) appends one Owner decision receipt directly to a `notes` or `evidence` bundle's `owner-decisions.md` without starting a server (`--bundle <id|relPath>` exact-only — no title substring matching or file paths — plus `--key`, `--revision`, `--action`, optional `--option`, `--note`, `--supersedes`, `--harness`). It reuses `appendDecision` / `appendOwnerDecision`, refuses non-exact/ambiguous/read-only/stale/invalid requests with the same receipt boundary rules, and returns `code: "view.decided"` with `data: { receipt, recordsCount }`.
- `status snapshot` (`effects: ["read"]`, `--harness`, `--root <notes|iterations|evidence>`, `--pending`) is a single read-only control-plane snapshot returning `{ execution, review }`. `execution` reports bounded active workflows (`available: true`, `state`, `updatedAt`, `workflows`) with derived verification counts (`openMemos`, `attempts`) and gracefully degrades (`available: false`, `code`, `reason`, `recovery`) when `store.db` is missing, staged, or unreadable. It omits terminal history, tokens, session ids, and synthesized PR refs. `review` returns `{ bundles, pendingDecisions }` using the same `store.db`-free packet catalog and `view list` bundle summary shape.
- `serve` returns `view.started` with `data: {url, lifetime: "connection"}` and keeps a CLI process running until SIGINT/SIGTERM closes the listener. `--qr` writes a terminal QR of the token URL to stderr; `--lang` (`auto`/`zh`/`en`) selects chrome locale while authored decision text stays verbatim. Repeated `serve` calls on one `CommandEffects` connection reuse the live listener keyed by the full listener configuration `(harnessDir, port, bind, target, lang, readOnly, trustProxy allowlist)` (differing values open a separate slot).
- Decision writes append one fenced-YAML receipt to `<bundle-dir>/owner-decisions.md` with `O_APPEND | O_NOFOLLOW` and never edit prior blocks or other files. Each receipt stores canonical `decision_id` (`dec-…`) plus `receipt_id` (`"OD-NNN"` per-bundle ordinal over valid parsed records; blocks without `receipt_id` are ignored on read), and JSON records return `decisionId` and `receiptId`. Same-revision Revise and re-approval at a newer revision supersede the latest active same-key receipt via `supersedesDecisionId` (recorded as `supersedes` = prior `decision_id`, with an equal or older token revision; otherwise `view.unknown-supersedes` HTTP `403`). Frontmatter `kind: lock` or `type: lock` yields an option-less `lock` decision accepting `lock-direction` or `request-revision` without `selectedOption`. `GET /api/decisions` returns `{ decisions, allDecisions, records, readOnly }` (`decisions` pending-only, `allDecisions` all extracted decisions so decided cards survive reload). `view decisions` reads from disk without a server and returns only `{ decisions, records }` — `decisions` pending-only, no `allDecisions`, `--pending` returning `records: []`, and `--bundle` narrowing both lists; with `--wait [--timeout <seconds>] [--since <receiptId>]`, it watches packet filesystems (no `store.db`), returns `{ decisions, records, newRecords, waited }`, or refuses `view.wait-timeout`. `--read-only` refuses writes with `view.read-only` (HTTP `403`). Neither action writes `store.db`, resolves Steering Memos through `verify`, or advances plan or workflow lifecycle. Decision extraction, receipt history (`view decisions`, `GET /api/decisions`), and `POST /api/decisions` apply only to bundle packets under `notes` and `evidence`; `iterations` bundles and standalone dated notes are browse-only, with POST refusals `view.iterations-read-only` (HTTP `403`) for `iterations:*` and `view.standalone-browse-only` (HTTP `403`) for standalone notes. Historical iteration receipts remain on disk in `iterations/*/owner-decisions.md` but are no longer read by `view`.

### Recovery and navigation

Every `ok` and `refused` envelope may carry top-level `next?: string[][]`, where each inner array is one complete, grammar-valid argv command derived from engine state. `packages/commands/src/families/navigation.ts` owns the shared builders (`statusRead`, `scopedNext`, `bindArgv`, `recoverArgv`) and `replacement-registration.ts` owns the successor-route builder, so a command removal and its emitted navigation move together.

A refusal names its cause and a supported recovery; recovery text is literal and proven runnable by the refusal-quality lint, not assembled at runtime. A discovery walkthrough stays within three calls, and every emitted recovery executes verbatim to `ok`. Plugin and CLI version skew produces a named refusal with an upgrade or CLI recovery instead of a stack error. The envelope contract, failure facts and the fixpoint rules are stated in [agent navigation](agent-navigation.md).

### Collaboration exclusion

Collaboration is repository-scoped: the v12 scope removes the project tier, so `issue`, `milestone`, `issue-sync` and the collaboration subset of `store` address the repository directly with no project selector. Plan-scoped issue provenance, the `issue export` alias and the `issue tech-debt` rollup keep their contracts. Collaboration commands stay model-visible because they express user decisions that cannot be derived from execution state.

## Invariants

- One registry. CLI help, MCP discovery, `schema`, skills and host adapters read `getCommandDefinitions()`; an alias or second registry is a defect.
- One published MCP tool per catalogue family, selected by `action` in multi-action families; restoring a capability adds an action, never a tool.
- A foreign or unselected-mode field is refused, not stripped, and malformed input performs no execution-state write.
- Missing input is reported once, naming its exact source field, before any write.
- Every execution entry is one-shot; no execution entry owns a resident process or a second state machine. Declared service entries (`view.serve`) hold a connection-scoped listener handle rather than execution authority, and close it with the connection or process signal.
- `Done` is written only by `plan done`; among the eight daily execution entries, none merges, publishes a product, deletes, captures or closes an issue. `plan issue-add` / `plan issue-close` and the collaboration actions remain explicit writes outside that eight-entry set.
- The `workflow` seat family is coordinator-only except `workflow.status`; a new read-only workflow action joins another family or an explicit action list.
- Results expose ids, state, evidence handles and `next[]`, never transport tokens — `status validate` publishes state and workflow summaries with CAS tokens removed, and an emitted `next[]` is non-empty and executable.
- CLI-only entries stay off MCP publication and expose their verbatim CLI recovery through `schema` and their CLI-only refusal; silence about a published capability is a defect.
- Collaboration ids, semantics and data contracts change only under a collaboration decision, never as cleanup.

## Where it lives

| Concern | Location |
|---|---|
| Command catalogue | `packages/commands/src/definitions.ts` |
| Family declarations | `packages/commands/src/families/` |
| Admission, schema composition and input diagnostics | `packages/commands/src/admission.ts`, `packages/commands/src/input-diagnostics.ts` |
| Transport profiles and CLI-only declaration | `packages/commands/src/tool-profiles.ts`, `packages/commands/src/cli-only.ts` |
| Seat rule and folded-name derivation | `packages/commands/src/coordinator-seat.ts`; dsh mirror `packages/dsh/src/gates/coordinator-seat.ts` |
| MCP fold, registration and server guards | `packages/cli/src/mcp/fold.ts`, `packages/cli/src/mcp/register.ts`, `packages/cli/src/mcp/server.ts` |
| CLI adapter and identity routes | `packages/cli/src/command-adapter.ts` |
| Navigation and replacement builders | `packages/commands/src/families/navigation.ts`, `packages/commands/src/replacement-registration.ts` |
| Cutover and fold regressions | `packages/cli/test/object-first-cutover.test.ts`, `packages/cli/test/mcp-fold.test.ts`, `packages/cli/test/mcp-leaf-seat.test.ts` |
| Review Packet Workbench contracts and engine domain | `packages/commands/src/families/view.ts`, `packages/commands/src/view/`, `packages/engine/src/domains/view/`, `packages/cli/web-view/` |
| Review Packet Workbench decision | [`docs/adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md`](../../adr/implemented/architecture/2026-12-23-mstar-view-review-workbench.md) |
| Decision and its costs | [`docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md`](../../adr/implemented/architecture/2026-12-10-object-first-command-surface.md) |
| Shared envelope contract | [`docs/specs/architecture/agent-navigation.md`](agent-navigation.md) |

## Change obligations

- **Adding an action.** Declare it with only the fields it consumes, accept tokens or revisions only where authorization or replay requires them, and update its family's schema and help in the same change.
- **Adding a coordinator-only action.** Add it to the seat rule once; both leaf guards follow, and a read-only action must not join a seat family.
- **Adding a family.** Add a one-line purpose to the MCP fold, and expect the published tool count to follow the catalogue rather than a literal.
- **Removing or renaming an entry.** Remove the id from CLI help, MCP action enums, `schema`, skills, host registrations and every emitted `next[]` or recovery string in the same change; no alias preserves the old model contract.
- **Changing the shared envelope or navigation rules.** Update [agent navigation](agent-navigation.md) instead of restating them here.
- **Touching collaboration verbs.** Change them only under a collaboration decision; the execution surface does not own their semantics.
- **Any change to the described catalogue, seat rule, admission rule or transport declaration** updates this page in the same change.
