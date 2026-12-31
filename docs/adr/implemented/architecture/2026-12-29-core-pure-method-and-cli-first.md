# ADR: Pure method core skill tier and CLI-First with explicit MCP opt-in

Status: implemented — `core` is the four method-core skills plus nine companion skills, and default `init`/`setup` and host packages expose 0 MCP tools until `--with-mcp` opts in.
Date: 2026-12-29
Supersedes: docs/adr/archived/architecture/2026-12-27-mcp-core-tool-profile.md (its default-on `mstar mcp` launch policy)
Scope: `CORE_ENTRY_SKILLS` / `COMPANION_SKILLS` in `packages/engine/src/kernel/host.ts`, `packages/cli/src/setup/skill-tiers.ts`, default host plugin manifests and adapters, `init`/`setup` `--with-mcp` / `--mcp-profile` opt-in, `mstar mcp` transport profile, and host `doctor`.

## Problem

Every default install paid for skills and tools that most bounded work never loads. The `core` tier mounted nine entry skills, five of which (`orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`) are lifecycle orchestration entries that only matter once a user chooses a multi-track or iteration workflow; a leaf running one bounded unit paid that context on every session. Separately, every host plugin package shipped an `mcp.json`/`mcpServers` row and launched the Morning Star MCP server by default, so every host session carried the MCP tool schemas whether or not the operator wanted a second tool transport next to the CLI. The 2026-12-27 MCP profile cut shrank a default *server* connection to five tools, but a default *install* still launched that server and exposed tools without an explicit choice.

## Decision

- **The `core` tier is the pure method core.** `CORE_ENTRY_SKILLS` is `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, and `drt`; `COMPANION_SKILLS` keeps the nine companion skills (`bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`). The orchestration entries (`orche`, `pm`, `pm-iteration`, `mgr`, `mstar-harness-core`) and remaining `mstar-*` topic skills are `--level full` only, though they remain package-readable by path in both tiers. Host bundles, adapters, tests and smoke checks split `core` from `full` from the same `exposedSkillNames` SSOT.
- **CLI-First is the default.** Default `init`/`setup` and every shipped host plugin package expose **0 MCP tools**: no `mcp.json`, no `mcpServers` entry, no `mstar-mcp` bundle row, and no default MCP client dependency. `mstar mcp` remains a complete CLI command surface on demand.
- **MCP mount is an explicit opt-in.** `init` and `setup` accept `--with-mcp` and optional `--mcp-profile runtime|full` (default `runtime`); `--mcp-profile` without `--with-mcp` exits `2`. Opt-in writes the host's native launch config at the plugin release; the `runtime` vs `full` transport profiles and their refusals are unchanged from `packages/commands/src/tool-profiles.ts`. `packages/omp/src/extensions/mcp-identity.ts` stays for opted-in omp connections, and host `doctor` reports default 0-MCP installs as unavailable with the `--with-mcp` recovery rather than a mismatch.
- **Clean cut, no shims.** Removed default launcher files and manifest `mcpServers` keys are deleted; there is no compatibility profile, auto-mount fallback, or hidden default server. `scripts/release-surfaces.ts` keeps an empty `MCP_LAUNCHERS` list because opted-in launchers pin their version at install time.
- **Model and review-budget hygiene ships alongside.** `packages/omp/src/extensions/goal-verification.ts` never switches a subagent model under default configuration (`prepareSlow` only on explicit `true`), and `mstar-verification` / `code-reviewer` state a single bounded round, stop rules, and default model inheritance; no skill-budget ceiling is raised.

## Alternatives considered

- **Keep the nine-entry `core` tier.** Lost: every bounded unit session loads five orchestration skills and their entry contracts it never invokes. The pure method core keeps the methods a single-track unit actually uses while `--level full` remains one flag away.
- **Keep default-on MCP with the five-tool runtime profile.** Lost: the 2026-12-27 cut reduced a *connection's* tools, but a default host install still spawned an MCP server and published tool schemas every session, even for operators who work through the CLI and host skills. Requiring nothing by default removes the transport entirely from default installs; the same five-family runtime profile serves opted-in connections.
- **Opt out with `--no-mcp` instead of opting in with `--with-mcp`.** Lost: every existing default launcher and manifest would keep shipping and need cleanup tests anyway, and a default-on transport preserves the context cost this decision removes. Explicit opt-in makes the default state visible and testable.
- **Keep `mcp.json` launchers but disable them by default in each host manifest.** Lost: disabled-but-shipped configs still drift, still need version pinning, and make `doctor` unable to distinguish intended 0-MCP installs from broken files. Deletion is the honest default.
- **Delete `mstar mcp` and MCP support entirely.** Lost: operators who want MCP next to the CLI would lose the supported path, and `@mstar-harness/engine/review-qc` / `mstar-inspector` flows use MCP tool profiles. Keeping `mstar mcp` and explicit opt-in preserves that capability at zero default cost.

## Consequences

- Default host sessions pay no MCP tool schemas and no MCP server process, and default skill exposure drops to the 13-skill pure method core (4 method-core + 9 companion); users who want lifecycle orchestration pass `--level full`, and users who want MCP pass `--with-mcp` (optionally `--mcp-profile full`).
- Every host adapter owns the opt-in write path; the default manifests, `scripts/release-surfaces.ts` launcher list, packaging completeness tests, host smoke scripts and host `doctor` checks now assert 0 default MCP rather than a shipped launcher. A host that adds a new MCP surface must wire it behind `--with-mcp`, never back into the default package.
- `mstar mcp` and its `runtime` (five folded tools) / `full` (complete catalogue) profiles are unchanged; CLI-only `store.*`, `view.decide` and `skill-draft.*` stay CLI-only on both profiles, and `mcp-identity.ts` remains for opted-in omp connections.
- Risk: an operator upgrading from a default-on-MCP install gets no MCP tools until they re-run `init --with-mcp`; host `doctor` and `setup` report the default 0-MCP state with that exact recovery, and the changelog fragment records the breaking change.
- Note: the skill-tier default in this record was later changed by [Default full skill exposure and native plugin core opt-in](2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md): `full` is now the default and `core` is an explicit opt-in native setting; the CLI-First 0-MCP decision in this record remains live.

## Addendum (2026-12-31)

Two inventory facts stated above have since moved while the pure-method `core` boundary and CLI-First 0-MCP policy stand:

- `core` now contains 15 skills: six `CORE_ENTRY_SKILLS` in `packages/engine/src/kernel/host.ts` — the four original method-core skills plus `mstar-design-md` and `mstar-design-system` — plus the nine `COMPANION_SKILLS`. The four-method-core / 13-skill phrasing in the Status line and Decision bullets describes the original 2026-12-29 cut; the membership expansion landed with the frontend visual delivery chain decision and `core` is now an explicit opt-in tier under [Default full skill exposure and native plugin core opt-in](2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md), which carries a partial `Supersedes:` link back to this record's default skill-tier policy.
- The `runtime` MCP profile (`RUNTIME_TOOL_PROFILE` in `packages/commands/src/tool-profiles.ts`) now publishes six folded tools, not five: `mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view` and `mstar_schema` (the retired `plan` family replaced by `run` and top-level `planboard`). The `full` profile publishes the remaining maintenance families, including `design-md.init-skill`, `audit.health`, `audit.decision-eval` and `harness.sync-agents`.
