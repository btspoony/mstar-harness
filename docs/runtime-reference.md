# Runtime reference

Morning Star is an Agent Plugin for harness engineering workflows: a TypeScript **Harness Workflow Engine** (`@mstar-harness/engine`) enforces the machine-checkable part of a multi-agent delivery process, while the `mstar-*` skills carry the judgment part — roles, gates, review verdicts, and direction. This page is the runtime and integration reference for that system: what runs where, how state is stored, and what the CLI and MCP surfaces guarantee.

Read it when you are running Morning Star in your own repository or wiring it into a host. It does not replace:

- **Installation and host setup** — commands, config files, path layouts, manual fallbacks → [`INSTALL.md`](../INSTALL.md).
- **Slash commands** — the twelve direct slash commands, the two lead skill entries, and the store CLI walkthrough → [`docs/commands.md`](commands.md).
- **Behaviour rules** — each concern's own skill file. This page maps them and points at them instead of restating them.

## Components

| Piece | What it is |
|-------|------------|
| Harness Workflow Engine | `@mstar-harness/engine` — a TypeScript library with **no binary**. It implements the deterministic, machine-checkable rules: version, path, status, lease, dispatch, iteration, and lint checks. Skills cite it in `Engine check` callouts; engine exports are the machine-checkable mirror of rules the skills state in prose. |
| Harness CLI | `@mstar-harness/cli` — the `mstar-harness` binary, with `mstar` as a short alias. It provides the installer bootstrap (`init`, `doctor`, and the `@mstar-harness/cli setup` readiness and Git hook command), the command surface, the stdio MCP server, and the offline report draft. |
| Command registry | `@mstar-harness/commands` — one canonical definition per non-installer command (see `mstar schema` for the live registry). `--help`, refusal text, exit codes, and the MCP tools all derive from these definitions, so the help text and validation use the same definitions. It is **internal, never published**: the CLI and dsh artifacts bundle it, so a consumer installs neither package. |
| Skills | `skills/` — skill directories covering the `mstar-*` family plus the Layer 0 identity entries `orche`, `mgr`, `pm` (entries: `pm`, `pm-iteration`) and `drt`, and the bundled auxiliary skills (`grill-me`, `bro`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`). `orche` is the top-level cross-session orchestrator; `mgr` is the non-delivery orchestration lead for persistent multi-`drt` non-delivery orchestration; `pm` (entries: `pm`, `pm-iteration`) owns delivery; `drt` is the direct leaf; `mstar-delivery` (Layer 2) owns external forge/PR delivery. Layer 3 pure domain methods load on demand as methods, not authority. Host skill exposure has two tiers selected by `init --level core|full`: `core` (default) mounts the pure method core — the four core entry skills (`mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `drt`) plus the nine companion skills — and `full` mounts all bundled skill directories, including the orchestration entries (`orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`) and the remaining `mstar-*` topic skills. Full-only topic skills omitted from a `core` host mount remain package-readable by path. The `@mstar-harness/cli setup --level core|full` flag only selects the readiness check set (`full` adds the supported-host check) and the `skills.exposed` list reported in its JSON; it does not install, mount, or change which skills a host loads. |
| Entry commands | `commands/*.md` — the twelve direct slash entries (`/amazing-audit`, `/amazing-wish`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check`, `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/codebase-comment-cleanup`, `/codebase-arch-governance`, `/codebase-test-rebalance`, `/codebase-skills-improve`) that end at a report or an AC evidence report. The retired `/iteration-*` commands have no alias; lead work uses the `pm` or `pm-iteration` skill entry. Argument forms, modes and routing → [`docs/commands.md`](commands.md). |
| Role shells | `agents/*.md` and `codex/agents/*.toml` — 10 subagent role shells that hosts surface as named subagents (for example `fullstack-dev`, `code-reviewer`, `prototyper`, `verifier`). |
| Host plugins | `@mstar-harness/dsh`, `@mstar-harness/omp`, `@mstar-harness/opencode-v2`, plus Cursor, Codex, Kimi, StepCode, ZCode, Qoder (`.qoder-plugin/hooks.json` running `session-context.mjs`, `git-guard.mjs`, `mstar-write-gate.mjs`, and `mstar-verify-stop.mjs`), Devin (CLI/Desktop `run_subagent` without `commands/`, Cloud VMs via `mstar-handoff/...` refs), Claude (`.claude-plugin/plugin.json`, no `mstar init --target claude` adapter, loading unverified), and Antigravity CLI (`agy`) packaging. They add skill discovery, session context, and — where the host exposes a refusal channel — engine-backed write gates. StepCode's declarative plugin supplies skills, commands, and agents; it does not load `entry` or provide file hooks, and MCP is opt-in via the CLI. |
| Portable package | The repository root `plugin.json` plus `skills/` form an [Agent Plugins v1](https://agent-plugins.org) package. Validate it with `mstar-harness host plugin --root <path>`. |

You normally reach the engine through the CLI or a host plugin; it is also published as a library, so an integration can import the same validators directly. The CLI wraps engine functions as thin command handlers, and the MCP server registers the same commands as tools.

## Roles and skills

The role catalogue holds the 10 leaf role Agent IDs; the Layer 0 execution identities are entry skills listed below, not leaf roles:

| Agent ID | Responsibility |
|----------|----------------|
| `architect` | Architecture and technical contracts |
| `fullstack-dev` / `fullstack-dev-2` | Backend-led implementation / second parallel track |
| `frontend-dev` | UI, interaction, frontend performance |
| `code-reviewer` | One optional unified static review under Strict Review-Once; codebase audit runs |
| `prototyper` | Plain-language prototypes, design-system baselines, and `{NOTES_DIR}` drafts (non-branch notes-write path supported) |
| `verifier` | Read-only independent functional and visual judgment over supplied evidence and blind packets; never runs product code, edits, or signs off |
| `ops-engineer` | Deploy, monitoring, infrastructure |
| `writing-specialist` | Documentation, copy, scripts, narrative |
| `prompt-engineer` | Prompt, skill, and rule work |

Where the rules live:

- `mstar-harness-core` owns the entry and Boot order — the single loading authority, with the contract itself in [`references/entry-contract.md`](../skills/mstar-harness-core/references/entry-contract.md) — plus lifecycle, authorization, the state machine, Done ownership, task categories, and the skill index.
- `mstar-roles` owns role identity, role prompts and preset selection only (its § Load Order). It does not own the entry/Boot order, and this page is not a load list.
- `orche` is the top-level cross-session orchestrator: [`skills/orche/SKILL.md`](../skills/orche/SKILL.md) faces the Owner, drives the adaptive 3-stage `wish -> [anchor/prototype] -> handoff` flow ([`wish-handoff.md`](../skills/orche/references/wish-handoff.md), [`anchor-prepare.md`](../skills/orche/references/anchor-prepare.md)), launches and patrols `pm` / `mgr` / standalone `drt` (including bounded `drt` `prototyper` drafts writing strictly into gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`), aggregates evidence, steers on confirmed drift and relays bounded messages. PR Merge Sign-Off is denied by default and allowed only under recorded opt-in Owner delegation at supervision startup, bound to an exact PR and current head SHA, with required CI, attached bot bars, and `mstar pr merge-gate` (human-Owner-only waivers) still mandatory and zero tracked edits, lifecycle writes, or merge execution. Cross-session launch, send, read, timeout/retry, patrol and cleanup are owned once by [`skills/orche/references/channel.md`](../skills/orche/references/channel.md).
- `mgr` is the non-delivery orchestration lead: [`skills/mgr/SKILL.md`](../skills/mgr/SKILL.md) owns persistent multi-`drt` non-delivery orchestration (async shadow verification, optional complex multi-screen prototype + blind `verifier` pre-check in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`, multi-seat audits, multi-scenario E2E, cross-repo research, adversarial proof-by-run verification, multi-candidate blind arena & hand-graft, and optional append-only TSV decision trail) without product-branch edits, development execution rows or Done/merge authority.
- `mstar-host` owns live capability detection, runtime quirks (`references/hosts/<host>.md`, `references/enforcement-matrix.md`, `references/run-origin-disclosure.md`), and the shared Plan-mode bridge (`references/plan-mode-bridge.md`) across supported hosts (`stepcode`, `qoder`, `devin`, `agy`, `cursor`, `opencode`, `omp`, `dsh`, `claude`, `kimi`, `zcode`, `codex`).

PM Acceptance applies to features of every size, bug fixes, UI/residual-bearing work and report-only deliverables. It maps each required AC to evidence/result/applicability; a `verifier` verdict and PM Acceptance are not runtime proof. PM may directly run only a named short bounded acceptance check; implementation, test authoring, long suites and ops stay with specialists. The procedure and report are owned by [`acceptance.md`](../skills/pm/references/acceptance.md), not a dispatched role.

Completion records `acceptance: {gate: "pm-acceptance", decision: "pass", report: "<real report>"}` truthfully only for an actual passing report/decision (when a passing report is supplied); the retired `acceptanceGate` / `--acceptance-gate` option is gone, and a stored completion written before the rename carries `qa`. An active historical `mandatory` row uses ordinary `plan prepare` for the same workflow/plan (which records `pm-acceptance`), then retries completion with PM evidence. This preserves progress, issues, source metadata, unrelated rows and truthful completed acceptance records. At `plan done`, absent, non-pass, or lint-imperfect local `Review-Once`/PM Acceptance reports soft-land as advisory `recovery.warnings[]` (PR CI and `mstar-inspector` backstop quality); only safety/merge/store-integrity locks, `verify.packet-contaminated`, and explicitly opened, undisposed Steering Memos (`coordination.steering-unresolved`) are hard stops; never hand-edit the store.

Topic skills, grouped by what they own:

| Skill | Owns |
|-------|------|
| `mstar-harness-core` | Entry contract, lifecycle state machine, authorization, Layer 0 identity index |
| `mstar-roles` | Role prompts and load selection |
| `mstar-host` | Capability-first host adapter, quirks catalog, and Plan-mode bridge |
| `mstar-prepare` | Layer 3 pure domain method (`Lifecycle-independent`): upstream Anchor Bundle (`{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`) and downstream `pm` / `pm-iteration` inherit-or-author plan-lock binding |
| `mstar-phase-gates` | Prepare/Execute gates, clarify loop, hotfix route, unified verification policy |
| `mstar-iteration` | Iteration lifecycle, phases 1–3, then the shared delivery and close-out references |
| `mstar-delivery` | Layer 2 PR delivery (external forge/PR): publish, description, push cadence, review/bot evidence, merge-ready, merge authorization, unresolved conversation gate, head reconciliation |
| `mstar-dispatch-gates` | Layer 0 identity × permission matrix, delegation boundaries, anti-recursion |
| `mstar-sdd` | Subagent-driven per-task implementation and review |
| `mstar-branch-worktree` | Branches, worktrees, review / PM Acceptance checkout alignment |
| `mstar-conventions` | Layer 3 pure domain method (`Lifecycle-independent`): harness paths, discovery, `.mstarc`, plan conventions |
| `mstar-artifacts` | Plans, review bundles, registers, issue severity and lifecycle |
| `mstar-collaboration` | Layer 3 pure domain method (`Lifecycle-independent`): issue capture, repository milestone records, optional 0..1 GitHub/Linear binding, issue sync, and `remote` observation entry |
| `mstar-coding-behavior` | Implementation discipline, diagnosis, review practice, and the shared [security-engineering.md](../skills/mstar-coding-behavior/references/security-engineering.md) rules (sink isolation, fail-closed defaults, trust boundaries, deployment-matched defenses, residual risk) |
| `mstar-design-md` | DESIGN.md design tokens and the UI plan gate |
| `mstar-design-system` | Baseline-driven parity: baseline kinds, machine fixtures, layer parity, difference triage |
| `mstar-verification` | Evidence collection and independent product judgment: surface-specific capture, shared evidence mapping, blind review and dimensional rubrics |
| `mstar-knowledge` | Knowledge capture and maintenance for `{KNOWLEDGE_DIR}`, plus the project-knowledge bootstrap and the `STRATEGY.md` contract |
| `mstar-skill-authoring` | Skill authoring gate |
| `mstar-prose` | Prose judged against HEAD: leaked-session narration, keep rules, and where durable rationale goes instead |
| `mstar-audit` | Read-only audit variants: codebase, tests, PR review |
| `mstar-pr-loop` | Layer 3 pure domain method (`Lifecycle-independent`): opt-in PR review → fix loop until `ship it`; also the local iteration merge-ready review path under a recorded `reviewed-auto` (never under `reviewed-bot`) |
| `mstar-e2e` | Pure domain method for explicit E2E, browser, device and installed-deployment verification (`external-e2e` cadence) |
| `mstar-man` | Layer 3 pure domain method (`Lifecycle-independent`): state-aware read-only manual and entry/skill/command router |
| `mstar-blast-radius` | Layer 3 pure domain method (`Lifecycle-independent`): non-grep change-impact analysis and 5-rung safety evidence proof |
| `mstar-perf` | Layer 3 pure domain method (`Lifecycle-independent`): benchmark anti-gaming checklist, profile forensics, and hillclimb measurement discipline |
| `mstar-use-cli` | Layer 3 pure domain method (`Lifecycle-independent`): CLI reference (families, flags, exit and refusal codes) |
| `mstar-feedback` | On-demand export of one task's feedback: task boundary, source-labelled sanitized preview, fresh local save, no publish |
| `orche` | Top-level cross-session orchestrator entry: launch/patrol/steer/aggregate/relay; no tracked edits, lifecycle rows, waivers, or merge execution (PR Merge Sign-Off is opt-in Owner-delegated only, bound to exact PR + head SHA with mandatory deterministic gates) |
| `mgr` | Non-delivery orchestration lead entry: persistent multi-`drt` non-delivery orchestration |
| `pm` | Delivery-lead entry: one request/hotfix, or hand off iteration scope to `pm-iteration` |
| `pm-iteration` | Iteration entry skill selecting the `pm` identity: interactive Phase 1 by default, resume of a locked iteration, or autonomous on explicit opt-in or a scale |
| `drt` | Direct leaf entry: one bounded unit, ending at a report or an AC evidence report |

## Storage and persistence

Consumer repositories keep harness state under `{HARNESS_DIR}`, fixed at `<git main worktree root>/.mstar/`; a repo-local `.mstarc` declares the corpus and sub-directory layout but never moves the root. Directory symbols and discovery order are owned by `mstar-conventions`; the defaults are `{PLAN_DIR}` = `plans/`, `{SDD_DIR}` = `sdd/<plan-id>/`, `{ITERATION_DIR}` = `iterations/`, `{WORKFLOW_DIR}` = `workflows/`, `{NOTES_DIR}` = `notes/`, `{REVIEW_DIR}` = `reviews/`, and `{KNOWLEDGE_DIR}` = `.agents/knowledge/`. `{SPECS_DIR}` resolves to the first non-empty of `<repo-root>/.agents/specs/`, `docs/specs/`, and repository-root `specs/` (a `.mstarc` `specs_dir` is authoritative and skips the chain; `resolveSpecsDir` creates that declaration when `create` is not false) and creates `<repo-root>/.agents/specs/` when nothing resolves, unless `create` is false. `{ADR_DIR}` walks `.mstarc` `adr_dir`, then `<repo-root>/.agents/adr/` and `docs/adr/`, and creates `<repo-root>/.agents/adr/` when neither holds files. `{KNOWLEDGE_DIR}` walks `.mstarc` `knowledge_dir`, then `<repo-root>/.agents/knowledge/`, and creates that directory when it is absent or empty. A declared `knowledge_dir` or `adr_dir` is returned without being created. The three corpus layers are tracked results, never harness state: resolve the symbol before composing a path instead of assuming the default. `mstar harness paths --check` verifies the resolved directories and Git-ignore policy.

Two persistence domains back that layout:

- **Local dated notes.** `{NOTES_DIR}/YYYY-MM-DD/<slug>.md` holds research, surveys and handoff notes. These are Git-ignored, create-only files with no database table, frontmatter schema or engine gate; the engine does not read, list or validate them, and `mstar harness paths --check` verifies only that their directory is Git-ignored.

 - **Ordinary file bodies.** `ArtifactStore` persists review envelopes and unrelated JSON; authored docs and plain append-only notes stay files, not execution authority. Root `status.json`, workflow snapshots, `sessions/*.json` envelopes and legacy project registers are never read, imported or retired by this build; file-era inputs follow the published prior release line bridge in [`docs/migration-6.0.md`](migration-6.0.md) or a deliberate move aside first. There is no execution import, export, restore or schema upgrade, and no pre-activation file writer. Run state is file-native under `{HARNESS_DIR}/runs/<id>/ledger.json`.
 - **Native authority.** The collaboration lane (`collaboration.db` and its sidecars, or the bound provider under `remote`) owns issues, repository milestones and provider bindings. Domain authorization, SQLite transactions/CAS and genuine business integration exclusion remain; application file/directory mutexes do not. Ordinary docs/notes are not frozen by backup or rolled back by restore. The store is not a JSON mirror.
 - **Terminal run state.** `mstar run archive --run <id> --outcome <completed|failed|stopped> --reason <text>` marks a file-native run terminal in `runs/<id>/ledger.json`; `mstar run status --run <id>` reads the ledger, live Git state, open Steering Memos and pending view decisions. Git documents, the planboard and collaboration work items are never touched by archive.

Git policy: the canonical `.gitignore` snippet emitted by `mstar harness init` ignores the harness directory wholesale, with no re-include: the tracked results `AGENTS.md`, `knowledge/**`, `specs/**` and `adr/**` live under `.agents/`; `.mstarc` is tracked. Process artifacts stay in the control checkout while knowledge/specs/adr follow Git branches. `mstar harness init` creates authored directories, `{NOTES_DIR}` and missing canonical ignore/`AGENTS.md` files, not a project directory, initial status file or execution authority; follow it with `mstar store upgrade --operator <name>` for a fresh collaboration lane; a tree holding file-era inputs uses the published prior release line bridge in [`docs/migration-6.0.md`](migration-6.0.md) or moves them aside deliberately before `mstar store upgrade`.

For administration of an existing store — the collaboration schema upgrade, the verified collaboration backup, adoption/restore and remote binding — see the store section of [`docs/commands.md`](commands.md) and the `mstar-use-cli` skill.

## CLI contract

The binary is `mstar-harness`; `mstar` is a short alias for the same entry point, and tool output uses the short form in its usage and recovery hints. Both names require the same runtime (see [Runtime and enforcement](#runtime-and-enforcement)).

**Discovery.** Every command carries its contract on the command itself:

```bash
mstar-harness --help                  # top-level command groups
mstar-harness issue --help            # one family
mstar-harness issue close --help      # one command: usage, options, requirements, defaults
mstar-harness schema --command issue.close
mstar-harness schema --family issue
mstar-harness schema ClosureEvidence  # one issue payload type
```

`schema` returns the same facts as data — selectors are `--command <id>`, `--family <name>`, and a positional issue payload type — so an agent can resolve a contract without reading prose. The MCP server exposes the same discovery as `mstar_schema`, and a refusal names its own help route.

**Envelope and exit codes.** Every non-installer command prints one version-1 JSON envelope with `status` `ok`, `refused`, `error`, or `usage`. (`init` is the installer and prints human-readable steps; `@mstar-harness/cli setup` is installer-layer outside the command registry and prints its own JSON readiness report; `mcp` is a long-running stdio server.) Ordinary exits are `0` (ok), `1` (refused), and `2` (usage). A missing SDD task still exits `3`, and spawned children propagate `124`, `127`, and `128+n`. A refusal keeps the engine's own `code`, `message`, and `details`; the envelope adds `helpRoute` and, when a concrete next step exists, `recovery`.

**Input admission.** Missing or malformed input is refused once, with every problem in the same envelope: `details.diagnostics` lists each field with an expected and received fact, plus `details.required` (the minimal required set), `details.defaults`, and the conditional requirement facts. Declared defaults are applied before validation, so a command runs with only its required input. On the CLI, payload field values arrive as JSON strings and are decoded against the declared schema. Write commands that guard concurrency take an explicit `--expect` revision and refuse a stale token instead of overwriting. `--expect` is the workflow token on active workflow commands that accept it (`workflow config`, `workflow delivery-snapshot`, `workflow evidence`) and a positive header revision on the terminal delivery repair (`workflow evidence --reason`); `workflow close`, `workflow cleanup` and `workflow resume` derive the current scope internally and accept no `--expect`. A stale explicit value is refused and nothing is written.

**Payload fields in help.** For the issue family, `--help` expands the payload schema field by field, with requiredness and type, from the same registry that validates the call. `mstar-harness issue close --help` renders:

```text
Payload fields: reason (required) (string), references (requiredWhen: resolved) (string[]), scope (requiredWhen: waived) (string), canonicalIssueId (requiredWhen: duplicate or superseded) (string), alignmentRef (requiredWhen: resolved or waived) (string)
```

`requiredWhen` names the dispositions that make a field required, so the help text, the schema command, and the validation refusal use one vocabulary.

**Views and collaboration reads.** `mstar-harness view serve` exposes the repository-scoped read-only collaboration routes `/api/issues`, `/api/issues/<id>`, and `/api/milestones` alongside packet review and owner decisions; the workbench renders Issues and Milestones panels (execution screens and `/api/runtime`, `/api/workflows`, `/api/iterations` are retired). The collaboration reads have zero execution-store or projection dependency; no project selector or project detail view exists. The listener binds `127.0.0.1` by default and accepts an explicit `tailscale`, `lan`, or IP `--bind`. The engine API also reads the repository collaboration views (`overview`, `issues`, `issue-detail`, `issue-flow`, `milestones`) through `collaboration-view.ts`; those are engine reads, not `view serve` routes. Flags are listed by `mstar-harness view serve --help`.

Use [`mstar view`](commands.md#review-packet-workbench-mstar-view) for packet review and owner decisions. Use [`mstar harness config`](commands.md#process-language-configuration-mstar-harness-config) for two-lane process language preferences.

**Repo-local readiness and Git hooks.** `@mstar-harness/cli setup` is an installer-layer command outside the command registry, so `schema` does not list it and its own `setup --help` is the flag authority. It reports repository readiness (Git root, detected hosts, MCP opt-in state, `.mstar/`, `.mstarc`, effective `.gitignore` coverage, and `.mstar/hooks` state) as JSON and installs host-agnostic POSIX Git hooks into `.mstar/hooks/` through repo-local `core.hooksPath`, shared across worktrees. A plain run installs the hooks. `--level core` (default) or `--level full` selects the readiness level, `--with-mcp` (optional `--mcp-profile runtime|full`) reports MCP opt-in, `--no-hooks` leaves hooks unchanged, `--check` and `--ci` run read-only checks that exit `1` when not ready, `--dry-run` previews without writing hooks or Git config, and `--uninstall-hooks` removes owned scripts and restores the previous local `core.hooksPath`. `pre-commit` blocks direct commits on the default branch and staged edits to locked paths (`.mstar/locked-paths.json` or `MSTAR_LOCKED_PATHS`, with the manifest self-protected). `pre-push` blocks pushes to the default branch. Existing hooks are chained rather than overwritten and each refusal prints recovery. Escapes are `MSTAR_GIT_HOOKS=off`, `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`, and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1`. `setup` never writes global host configuration or global Git configuration. Full flag and hook detail → [`docs/commands.md`](commands.md) and [`INSTALL.md`](../INSTALL.md).

**Passive workflow and Red/Yellow gates.** Workflow state is a passive ledger:

- **Ledger defaults and inline ergonomics:**
  - `plan run` / `iteration run` auto-bind the coordinator and auto-prepare; `plan prepare` auto-resolves an unambiguous `--workflow` from `--plan`.
  - Direct progress defaults `evidence_paths` to `[]` and allows direct Done; `plan done --file` is optional (`plan status` / `workflow status` expose read-only `derived: { git, evidence, sdd / sdd_plan_ids }`).
  - Fresh-bind `workflow resume --reason` records rather than refuses.
  - `workflow close` accepts inline `--compound-outcome <created|updated|skipped>` and `--compound-reason <text>` (no temp JSON file needed); standalone plan close status checks emit `PLAN_DELIVERY_*` codes (iteration checks emit `PHASE6_*`).
  - `milestone.*` auto-generates `--operation` UUIDs and derives `--expect-store` when omitted (explicit CAS stays enforced).
  - Iteration compass `start_date` / `end_date` are optional.
- **Red hard-refusals vs Yellow advisories:**
  - Three Red ceremony boundaries hard-refuse: safety/merge/store-integrity locks, unambiguous blind-packet contamination (`verify.packet-contaminated`), and explicitly opened, undisposed Steering Memos (`coordination.steering-unresolved`) — alongside existing completion/residual guards (`coordination.findings-open` for open critical findings or any open finding under `zero-residual`, `coordination.scope-mismatch`, and source-review/delivery proof guards).
  - Every other ceremony gate soft-lands as advisory `recovery.warnings[]`: `completion.qc-advisory`, `completion.acceptance-advisory`, `completion.layer-advisory`, non-parse `lint.plan.*` and `lint.plan-quality.*` (at `plan run` admission), `plan.scope-derived` / `plan.scope-advisory`, `delivery-compass.md` headers, missing checkpoints or `manifest.json` (`verification.incomplete`), optional-field defaults, missing local layer refs, omitted `delivery.compound` (`delivery.compound-advisory`), and squashed or deleted-worktree `workflow close` (`delivery.merge-unverified-locally`).
- **Standalone `mstar verify`:**
  - Runs standalone with no `store.db` or plan (`--plan` optional, loading `<harness>/plans/<plan>.md` when present else ad-hoc; `--plan-file` derives plan id when `--plan` is omitted).
  - `record` adds the `prototype-drift` verdict for upstream prototype pre-checks.
  - `init` / `packet` / `record` accept `--goal` / `--goal-file` plus `--prototype-revision <rev>` and `--prototype-file <abs-path>` (validated symmetrically with `--goal-file`), defaulting ad-hoc `prototype_revision` to `"ad-hoc"` when `--prototype-file` is supplied else `"N/A"`, and refusing `verify.manifest-conflict` when an explicit revision conflicts with non-`"N/A"` plan frontmatter.
  - Packets render `## Prototype Baseline` without inlining raw prototype source; `status` and `digest.md` surface `prototype_file`; lazy auto-init emits `"Auto-initialized ad-hoc verification workspace."`.
  - `verify lock-tests` / `unlock-tests` manage tamper-locked paths in `<harness>/locked-paths.json` (`{ paths, reason, unlocked_records? }`), with unlock audit entries appended by `mstar verify unlock-tests --paths <path> --reason "<why>"`.
  - `verify bootstrap` / `doctor` scaffold and validate project-local `.agents/skills/verify-<app>/` behavioral verification cockpits (this repository's lives at [`.agents/skills/verify-mstar/`](../.agents/skills/verify-mstar/SKILL.md)); `verify journey` runs or records hermetic scenarios with `--ability-to-fail` falsifiability proofs (also accepted on `verify record`).
  - Blind-packet guards on `verify packet`: prior-verdict or score text markers (`prior verdict`, `Verification Verdict`, `QC Verdict:`, `Verdict: <verdict>`, `score: <n>/<n>`, `N/N score/verdict line`) and raw `diff --git` headers in observation content refuse `verify.packet-contaminated` with `details.matched_marker` (or `details.matched_rule` for filename/extension rules) and an executable retry command in `recovery`. Observation content without test-output evidence receives a non-blocking advisory in `data.warnings[]`, and packet creation succeeds.
- **Evidence types and `rollout_safety`:**
  - Plan quality gates use the three-layer executable evidence enum (`hermetic-e2e`, `contract-integration`, `invariant-unit`) alongside `trace`, `screenshot/video`, and `manual checklist`.
  - Optional plan frontmatter `rollout_safety` accepts `feature-flagged` (requires `hermetic-e2e`), `reversible-migration` (requires `contract-integration` and a rollback probe), or `irreversible-contract` (requires both `contract-integration` and `hermetic-e2e` plus an explicit Ability-to-Fail proof).
- **Repo-level `mstar lint` and `.mstarc` sections:**
  - `lint --type test-hygiene --diff-base <ref>` enforces `.mstarc [testing]` diff-scoped (changed files and lines): `ratchet` (`warn | error | off`, default `warn`; `ratchet = off` disables all `test-hygiene` checks), `invariant_paths` (comma-separated globs), `twin_file` (`error | warn | off`, inherits `ratchet`), `bloated_file_growth` (`warn | error | off`, default `warn`), `max_test_file_lines` (positive integer, default `1500`), `accretion_ratio` (`warn | error | off`, default `warn`), and `max_test_to_prod_ratio` (positive finite decimal matching `/^(?:\d+(?:\.\d+)?|\.\d+)$/`, rejecting `2e0` / `+1.5`, default `1.5`), with anti-noise floor `MIN_ACCRETION_NET_TEST_LINES = 80` (`diffTotals.prodAdded > 0` — added non-test production lines only, excluding deletions — `netTestLines = diffTotals.testAdded - diffTotals.testDeleted >= 80`, and `netTestLines / diffTotals.prodAdded > max_test_to_prod_ratio`) and diagnostic codes `lint.test-hygiene.twin-file`, `lint.test-hygiene.bloated-file-growth`, and `lint.test-hygiene.accretion-ratio`; `lint --type locked-paths --diff-base <ref>` enforces `.mstar/locked-paths.json` symmetrically in CI; `lint --type arch-boundary [--diff-base <ref>]` checks `.mstarc [architecture] deny_import=<fromGlob>-><toGlob>` rules (wrapper script: `bun run lint:test-hygiene`).
- **Direct role resolution and Strict Review-Once:**
  - `mstar roles direct --role <id>|--request-kind <kind>` resolves inline without a temporary Assignment file (`--assignment <file>` stays authoritative).
  - Direct Contract is the single-PR/single-write-track default with zero mandatory store/plan/SDD-workspace/acceptance-file ceremony. Coordination Ledger activates only for `N >= 2` writers, stacked iterations, or cross-session recovery.
  - Strict Review-Once gives PR-bot repositories zero local static seats after writing and prohibits local static re-review of bot-fix deltas after PR open; without a PR bot/offline, one unified `code-reviewer` round is optional.
- **Review scoring (Scoring V2):** the Gate Card prints one `0–100` delivery score (`scoring-v2.0-beta.3`) instead of a side-by-side confidence percentage. `computeDeliveryScore` softly caps the score at `85` or `80` for review-sufficiency signals, lists active codes in `DeliveryScoreResult.caps`, and recomputes `band`; the collapsed `Score breakdown` keeps the four-dimension table, confidence notes, and a cap explanation when caps fire. `mstar.review/v1` stays backward compatible with additive fields.
- **View decision bundle SSOT and cross-round Clean Cut:** authored Owner questions live in `goal-contract.md` frontmatter `decisions[]` ([`decision-bundle.md`](../skills/mstar-prepare/references/decision-bundle.md)); `mstar view decisions --pending --bundle <id>` is the exact pending set chat mirrors, and `mstar view decide --supersedes <decisionId>` records cross-round supersession using `supersedesDecisionId` and `priorRevision` exposed by pending items. Terminal authored statuses (`resolved`, `decided`, `closed`, `archived`) are skipped; `GET /api/packets` and `GET /api/decisions` accept `?refresh=1`, and zh chrome labels `request-changes` as `要求修改`.
- **Read-only drift mining (`mstar audit drift`):** command id `audit.drift` clusters Steering Memos under `{harness}/evidence/**/steering/memo-*.md`, issue-store occurrences by `rootCauseKey`, and an optional operator-supplied `--pr-findings <file>` JSON file (`--harness <path>` selects the harness root). It performs no writes, network calls, or child processes. `data.candidates` reports only clusters with at least 2 occurrences across at least 2 distinct sources, each with a constraint-ladder `carrier` (`remove`, `test`, `lint`, `runtime`, or `prose`) and a `targetSketch`, and `data.skipped` lists rejected clusters with `no-root-cause-key`, `single-occurrence`, or `single-source` reasons. MCP `mstar_audit` action `drift` requires `--profile full`; the CLI is unchanged.
- **PR check and bot settlement (`mstar pr checks`):** command id `pr.checks` takes a repeatable `--bot-check <name>` (default "mstar-inspector review"; string or array `botCheck` on MCP), `--provider <id>` (default `github`), and `--max-pages <n>` (default `50`). `data.bots` reports each bot's `state` (`settled`, `running`, `failed`, `neutral`, `unsettled`, or `not-attached`) and per-bot `settled` against the live PR head SHA, plus an aggregate `settled`. An attached bot that is not settled on the current head forces aggregate `settled: false` (aggregate `settled` also requires `pushIdle`, `requiredCi.status: "green"`, and no `activeBlockers`). When no required checks are configured, `requiredCi.status` is `"none"` and `warnings` carries the `requiredCi: no required checks configured` diagnostic. At most one marker-publishing bot is supported per probe, so `--marker-prefix` with multiple `--bot-check` values refuses `pr.checks.marker-prefix-multi-bot`. Settlement uses generic check-run and optional marker-comment evidence with no bot-specific score format. MCP `mstar_pr` requires `--profile full`.
- **Prompt-to-skill drafts (`mstar skill-draft`):** CLI-only family (command metadata `transport: "cli"`, publishing no MCP tool on either profile). `mstar skill-draft generate` writes a redacted `SKILL.md` draft under `{NOTES_DIR}/<date>/skill-drafts/<slug>/` from repeatable `--input <file>` sample files (`.md`, `.txt`, or `.jsonl`) with `--name <slug>` and optional `--date <YYYY-MM-DD>` (default today (UTC)), runs skill lint and single-file budget checks, and replaces an existing draft only with `--overwrite`. `mstar skill-draft promote <draft-dir>` re-checks the draft and copies it into `<project>/.agents/skills/<name>/` or `--target <dir>`, refusing an existing target unless `--force` is passed. Neither command edits host configuration or mounts drafts automatically.

Exact families, flags, and refusal codes are owned by the **`mstar-use-cli`** skill; this page only states the contract shape.

## Offline report draft

`mstar-harness harness report` creates an offline draft for the GitHub issue form. It does not read credentials or files, submit the issue, or make a network request. Supply only the report fields you choose: `title`, `command`, `arguments`, `expected`, `actual`, `reproduction`, `stableCode`, `exitStatus`, `host`, `platform`, and `versionOverrides`. Narrative fields you omit are marked `absent`; unavailable observed versions are `unknown`. Version overrides remain labeled caller-supplied. Each text field is limited to 8192 UTF-8 bytes and all supplied text together to 32768 bytes; `arguments` accepts at most 128 items.

The report reuses a finite redaction set: private-key blocks, AWS access keys, GitHub tokens and PATs, live Stripe keys, Slack tokens, JWTs, `sk-` API keys, credential-like key/value assignments (`password`, `passwd`, `api-key`, `access-token`, `auth-token`, `secret`, or `token`), and four CI/IaC shapes (plaintext GitHub Actions secret environment values, echoed Actions secrets, credential-named Docker `ENV`/`ARG`, and hardcoded Terraform passwords). Redaction counts are distinct matched line/type findings per field, not every occurrence. This finite set cannot guarantee every secret is removed; inspect the draft yourself.

```bash
mstar-harness harness report --title "Synthetic example" --command "mstar status" \
  --expected "workflow is listed" --actual "workflow is missing" \
  --stable-code "workflow.not-found" --exit-status 1
```

The generated prompt asks you to review it before submission. The CLI prints a version-1 JSON envelope containing `issueUrl`, the review prompt, and `redactions`; MCP exposes the same command as the `report` action of `mstar_harness`, with the same field names as an input object. Exact flags and the MCP input shape → [`INSTALL.md` — Report command](../INSTALL.md#report-command).

## MCP

`mstar-harness mcp` runs the stdio MCP server from the same `@mstar-harness/cli` package as the command line. There is no standalone MCP package, committed per-host stdio bundle, or native bridge. The server publishes one tool per command **family**, named `mstar_<family>` — the command id's first segment, with hyphens folded to underscores (`issue.close` → `mstar_issue`; a single-action family such as `lint` is its own tool, `mstar_lint`): a multi-action tool takes a required `action` selecting a member command, while a single-action tool accepts its fields directly. Tool descriptions and input schemas come from the same registry as `--help`, `mstar_schema` returns one command's full contract (`command: "<family>.<action>"`), and an unknown or missing `action` refuses with the family's real action list. A refusal keeps its stable envelope and code, returned as a tool error: explain or resolve the refusal rather than retrying through a different identity or path.

**CLI-First and explicit MCP opt-in.** Default installs expose **0 MCP tools**: `init`/`setup` and the default host plugin packages write no host MCP configuration and ship no `mcp.json`/`mcpServers` wiring. Opt in explicitly with `mstar init --with-mcp` (optional `--mcp-profile runtime|full`, default `runtime`), which writes the host launch config. `mstar setup --with-mcp` records the opt-in in its readiness report (`mcp.enabled` / profile) without writing host files — setup has no host target. `mstar mcp` itself remains directly usable on demand.

**Tool profiles.** `mstar-harness mcp --profile <runtime|full>` selects which command ids the connection publishes; the default is `runtime`. The runtime profile publishes the five core control-plane families — `status`, `plan`, `verify`, `view` and `schema` (23 command ids) — as exactly five folded tools: `mstar_status`, `mstar_run`, `mstar_verify`, `mstar_view` and `mstar_schema`; `mstar_store` is not published on either profile. The `full` profile adds every other MCP-published command family and the maintenance actions — `workflow.*`, `session.*`, `iteration.*`, `worktree.*`, `issue.*`, `milestone.*`, `sdd.*`, `audit.*`, `lint`, `roles.*`, `review.*`, `pr.*`, `harness.*`, `doctor`, `host.*`, `persist.*`, `issue-sync.*`, `artifact.*` and `run.status` — publishing the complete 23-tool MCP catalogue. Measured over real stdio `tools/list`, the default runtime cut publication from 20 tools / 30,608 JSON bytes to 5 tools / 9,986 JSON bytes (-67.4%), while `--profile full` stays at 23 tools / 33,812 JSON bytes. The CLI command surface is unchanged on both profiles.

Withheld commands stay actionable. An action hidden inside a family the runtime profile still publishes — `mstar_run` with `action: "findings-cleanup"` — refuses by name as `<id>.profile-hidden`, with `mstar mcp --profile full` as its recovery. A family whose every member is full-profile publishes no runtime tool, so calling its tool name (`mstar_run`, `mstar_lint`, and the rest) reaches the transport's unknown-tool path, whose correction names `mstar mcp --profile full`; discover the members with `mstar schema --family <family>` (or the MCP `mstar_schema` call with `family`), which lists every hidden member with `profile: "full"`. The CLI-only store family publishes no tool (`mstar_store` is not published); calling it returns CLI recovery naming the `mstar schema --family store` discovery route and the equivalent CLI command. Hidden CLI-only actions inside runtime tools (`view.decide`) keep their `<id>.cli-only` refusal naming `mstar view decide`.

The profile is a **transport** boundary, not a permission boundary: the CLI-only `store.*` commands stay off every MCP connection on both profiles and publish no `mstar_store` tool — run them from a shell and discover them with `mstar schema --family store`. The maintenance (full-profile) and runtime lists are explicit id lists in `@mstar-harness/commands` (`tool-profiles.ts`); nothing filters a command by prefix at runtime, and a host's own **native** tools (dsh's native MCP tools, a host's built-in tools) are outside this surface entirely — the profile governs only the `mstar_*` tools this stdio server registers.

Opt-in MCP configuration written by `init --with-mcp`:

| Host | MCP configuration (opt-in only) |
|------|--------------------------------|
| omp | `~/.omp/mcp.json` (`mcpServers`) |
| OpenCode | `mcp.servers["morning-star"]` merged into `opencode.json`; `@mstar-harness/opencode-v2` has no runtime `config` hook |
| Cursor | `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project) (`mcpServers`) |
| Codex | `[mcp_servers.mstar]` in `~/.codex/config.toml` |
| Kimi | `~/.kimi-code/mcp.json` (`mcpServers`) |
| StepCode | No default wiring; configure the stdio server manually |
| ZCode | `~/.zcode/config.json` (`mcpServers`) |
| Antigravity CLI (`agy`) | `~/.gemini/config/mcp_config.json` (`mcpServers`) |
| dsh | Profile-layer `cordis.patch.yml` row `mstar-mcp` (server name `mstar`), which loads `npx -y @mstar-harness/cli mcp` through the `@deepseek-ai/dsh-mcp-client` bridge plugin; the bridge must be present in the profile (`dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`) |
| Qoder | No default wiring; plugin hooks ship `.qoder-plugin/hooks.json` (`session-context.mjs`, `git-guard.mjs`, `mstar-write-gate.mjs`, `mstar-verify-stop.mjs`) |
| Devin | Plugin `commands/` is not loaded on Devin; CLI/Desktop uses `run_subagent`, while Cloud VMs isolate `{HARNESS_DIR}` and exchange outputs via `mstar-handoff/<plan-id>/<seat>/<dispatch-uuid>` refs |
| Claude | `.claude-plugin/plugin.json` mounts `skills/`, `commands/`, and `agents/`; no `mstar init --target claude` adapter exists, and plugin loading is unverified |

The opt-in configs launch the CLI with `npx @mstar-harness/cli mcp`, so they execute the published Node-shebang bin on the Node already on PATH and need **the Node floor declared in `packages/cli/package.json#engines`** (the explicit `node <CLI bundle> mcp` form is equivalent). Install commands and per-host config details → [`INSTALL.md` — Installing the MCP tools](../INSTALL.md#installing-the-mcp-tools).

Context and limits:

- Optional `host` selects a supported host context; it is not a role or authority grant. `sessionId` selects the main conversation session, not a spawned child-agent session, and child-agent attribution is neither required nor performed.
- Existing workflow ownership, path, state-transition, and CAS checks still decide whether a request is allowed; the MCP route does not bypass them.
- `mstar-harness doctor --target <host>` reports each host's MCP config as **aligned**, **mismatch**, or **unavailable**. It reads the host configuration (for dsh, the composed profile dump) and checks the runtime floor; it does not start the server, open the collaboration issue lane, or prove that a host loaded the plugin. An aligned config is not an installed-host success claim.

## Runtime and enforcement

**Runtime floors.** The published `mstar-harness` bin is a Node script (`#!/usr/bin/env node`): every launch form — a plain invocation, `npx @mstar-harness/cli …`, and the explicit `node node_modules/@mstar-harness/cli/dist/mstar-harness.js <verb>` — executes that same entrypoint on the Node on PATH and needs **the Node floor declared in `packages/cli/package.json#engines`**. The store uses native `node:sqlite`, which is why the floor exists and why there is no fallback driver for older runtimes. Host plugins (dsh, omp, OpenCode) run inside their own host process, not in the CLI. `mstar-harness doctor` checks the Node runtime that executes it against the floor. A **Bun**-hosted plugin process is not version-gated: the `engines.bun` fields declare the development toolchain, and the store requires only the native `node:sqlite` capability there. When a layout resolves no declared Node floor (a lone copied bundle), the version comparison is skipped and the reason plus its recovery are written to stderr instead of passing silently.

**Enforcement is opt-in.** The engine validates in warn-only mode by default. Blocking requires an explicit hard setting: `.mstarc` `enforcement=hard` for a repository, or an iteration compass / Assignment front matter `enforcement: hard` flag for one unit of work. Priority and rollback are owned by `mstar-conventions` (`soft` in `.mstarc` rolls back a hard compass). Where a host cannot refuse an action, the gate degrades to a warning — it never claims to have blocked. Three classes still refuse even under `soft` (and the warn-only default) on every host with a refusal channel: permission/authority writes (direct `{HARNESS_DIR}/store.db` writes, writes to retired execution-authority paths while a store authority is active or unreadable, active tamper-locked targets, and control-domain parallel `worktree_path` / `working_branch` lists that leave the control checkout unverifiable), D16 assignment-format checks (`dispatch.assignment.legacy-format` for retired `**Label**: value` body-label documents), and R2 terminal anti-recursion refusals (`dispatch.anti-recursion.empty-binding` and `dispatch.anti-recursion.zero-delegation`, both before Assignment shape validation on any prompt, plus `dispatch.anti-recursion.self-type` and `dispatch.target.mgr-unauthorized` / `dispatch.target.invalid`). Non-terminal violations such as `dispatch.caller.unknown` remain advisory under `soft`.

**What each host can enforce.** dsh and omp plug into the host lifecycle and can return a structured refusal; the ZCode CLI hooks run `git-guard.mjs` (default-branch commits, bare force pushes, irreversible destructive Git, PR merges, and direct package publishes), `mstar-write-gate.mjs` (coordination/authority write gate plus opt-in tamper-lock with manifest self-protection), and the autonomous-only `Stop` hook `mstar-verify-stop.mjs` (per-hook detail and disable switches → [`INSTALL.md` — ZCode](../INSTALL.md#zcode)); OpenCode v2 enforces real `Tool.Error` refusals on `write` / `edit` / `subagent`; `patch`, `shell` and Code Mode stay outside that hook. Host-specific coverage, including which checks run where, lives in `skills/mstar-host/references/enforcement-matrix.md` and `skills/mstar-host/references/hosts/<host>.md`. Version drift between the global CLI and an installed host plugin is a known failure source — update the older side (`npm i -g @mstar-harness/cli@latest` for the CLI, or reinstall the plugin).

**Git hook enforcement is host-independent.** The Git hooks installed by `@mstar-harness/cli setup` into `.mstar/hooks/` run through repo-local `core.hooksPath` on every host that runs Git, regardless of whether that host supports plugin hooks. They block default-branch commits, default-branch pushes, and locked-path commits at the Git boundary, chain pre-existing hooks, and honor only their explicit environment escapes (`MSTAR_GIT_HOOKS=off`, `MSTAR_ALLOW_DEFAULT_BRANCH_COMMIT=1`, and `MSTAR_ALLOW_DEFAULT_BRANCH_PUSH=1`).

## Where to look next

| Question | Document |
|----------|----------|
| How do I install it for my host? | [`INSTALL.md`](../INSTALL.md) |
| What do the slash commands do, and how do I upgrade a store? | [`docs/commands.md`](commands.md) |
| Which flags, exit codes, and refusal codes exist? | **`mstar-use-cli`** skill |
| Where do files live, and how do I change the layout? | **`mstar-conventions`** skill |
| How does my host behave, and what does it enforce? | **`mstar-host`** (`SKILL.md`, `references/hosts/<host>.md`, `references/enforcement-matrix.md`, `references/run-origin-disclosure.md`, and `references/plan-mode-bridge.md`) |
| What does a term mean in this project? | [`CONCEPTS.md`](../CONCEPTS.md) |
| How does the per-plan / iteration lifecycle run? | [`README.md`](../README.md#delivery-lead-entries), the **`pm`** and **`pm-iteration`** skill entries, and the **`mstar-iteration`** skill |
| How do I develop the harness itself? | [`AGENTS.md`](../AGENTS.md) |
