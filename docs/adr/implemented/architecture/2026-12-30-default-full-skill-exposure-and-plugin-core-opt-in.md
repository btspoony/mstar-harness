# ADR: Default full skill exposure and native plugin core opt-in

Status: implemented — native plugin installs expose all bundled skills by default; the `core` tier is an explicit opt-in native setting instead of an init-time directory split.
Date: 2026-12-30
Supersedes: docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md (default skill-tier policy only; its CLI-First 0-MCP default and pure-method core boundary stand)
Scope: `packages/omp/**`, `packages/opencode-v2/**`, `packages/engine/src/kernel/host.ts`, `packages/commands/src/host-health/omp.ts`, `packages/cli/src/{index.ts,setup/skill-tiers.ts,setup/index.ts,adapters/*.ts}`, host skill packaging and `mstar init`/`mstar setup` skill-level surfaces.

## Problem

The 2026-12-29 pure-method `core` tier made `core` the default and split every plugin package into `skills/` plus a second `skills-full/` directory. That split broke the out-of-the-box path: a native plugin install without `mstar init` could not see the orchestration entries (`orche`, `pm`, `pm-iteration`, `mgr`) or the `mstar-*` topic skills, and on omp the `skills-full/` directory was not a discovered skill root, so even an explicit `/skill:pm` or `skill://pm` could fail as `Unknown skill: pm`. Selecting `full` required `mstar init --level full`, which mutated project `.omp/settings.json` `skills.customDirectories` — a host-level side effect on a repo file — while other hosts only printed a note. The tier decision also lived in two mechanisms (packaged directory layout and per-host registration) rather than one native host setting.

## Decision

- **`full` is the default everywhere.** Every native plugin package (`@mstar-harness/omp`, `@mstar-harness/opencode-v2`) ships a single complete `skills/` (or `harness-skills/`) tree containing every repo-root skill. Out-of-the-box installs expose all bundled skills with zero dependency on `mstar init`; `resolveSkillRoot("opencode", ...)` always resolves under `harness-skills/`.
- **`core` is an explicit opt-in native plugin setting.** omp declares `omp.settings.skillTier` (`enum ["full", "core"]`, default `full`, env `MSTAR_SKILL_LEVEL`) and enforces it in `extensions/skill-tier.js` with `ctx.hideSkill()` / `ctx.unhideSkill()`: under `core`, non-core Morning Star skills are hidden from the system-prompt listing while `/skill:<name>` and `skill://<name>` stay loadable; core and custom non-`mstar-*` skills stay visible. opencode-v2 keeps a single `harness-skills/` tree and filters at load time when `MSTAR_SKILL_LEVEL=core`; unset, empty or `full` keeps the full default, and invalid values fail closed.
- **The CLI defaults to `full` and stops editing project settings.** `mstar init` and `mstar setup` accept `--level <full|core>` defaulting to `full`. `mstar init --target omp` writes no project `.omp/settings.json`; explicit `--level core` runs `omp plugin config set @mstar-harness/omp skillTier core` (printing the exact command under `--dry-run`), and the default prints that command as optional guidance.
- **CLI-First 0-MCP stays untouched.** Default installs still expose 0 MCP tools; `--with-mcp` and `--mcp-profile runtime|full` are unchanged.
- **Clean cut, no shims.** `skills-full/`, `harness-skills-full/`, `configureProjectSkillLevel` and all `.omp/settings.json` `customDirectories` mutation are deleted; there is no dual-directory fallback or legacy layout reader.

## Alternatives considered

- **Keep `core` as the default and require `--level full`.** Lost: every native install needs an init step before orchestration entries exist, and omp's `skills-full/` path was not discoverable, so explicit skill invocation broke. The operator who wants the smaller tier is now one setting away instead of the default path being broken.
- **Keep the two-directory split but register both directories on every host.** Lost: every host adapter and package would carry a host-specific registration step, `doctor` would validate two layouts, and the tier would still be an init-time project mutation instead of a host-native setting. One tree plus load-time/hide-time filtering removes the split and its drift.
- **Make `core` an env-only switch.** Lost: omp has a native plugin settings surface (`omp.settings` + `getPluginSettings`) and users configure plugins through `omp plugin config`; env-only would make the tier undiscoverable in omp's settings UI and inconsistent with the native plugin contract. `MSTAR_SKILL_LEVEL` remains the fallback.
- **Implement omp core by hiding all non-core skills including custom ones.** Lost: custom project skills are not part of the Morning Star tier and must stay usable; `isCoreTierSkill` keeps non-`mstar-*` skills visible.

## Consequences

- Native installs expose the full skill set immediately; `mstar init` no longer creates or edits `.omp/settings.json`, and `mstar doctor --target omp` validates a single `skills/` tree plus the `extensions/skill-tier.js` file and its manifest registration.
- `mstar setup`/`init` defaults and JSON reports now report `full`; `--level core` is the explicit opt-in on every host, with a host note where no native tier surface exists.
- omp `core` keeps hidden skills loadable through `/skill:<name>` and `skill://<name>`, and `session_switch` back to `full` calls `ctx.unhideSkill` for previously hidden skills. A skill added by a later plugin reload while `core` is active is hidden on the next `session_start`/`session_switch`.
- Risk: an operator upgrading from a `core`-default install sees more skills in the system prompt until they opt into `core` via `omp plugin config set @mstar-harness/omp skillTier core` or `MSTAR_SKILL_LEVEL=core`; the changelog fragment records the default change and the recovery.

## Addendum (2026-12-31)

This record supersedes only the default skill-exposure policy of [Pure method core skill tier and CLI-First with explicit MCP opt-in](2026-12-29-core-pure-method-and-cli-first.md); the link is recorded in the `Supersedes:` header. The 15-skill `core` membership (six `CORE_ENTRY_SKILLS` including `mstar-design-md` and `mstar-design-system`, plus nine `COMPANION_SKILLS` in `packages/engine/src/kernel/host.ts`) and the six-tool `runtime` MCP profile (`mstar_status`, `mstar_run`, `mstar_planboard`, `mstar_verify`, `mstar_view`, `mstar_schema` in `packages/commands/src/tool-profiles.ts`) are the current inventories when `core` is opted into or `--mcp-profile runtime` is selected.
