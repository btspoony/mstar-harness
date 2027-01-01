---
module: Skill tier exposure (default full, omp runtime hide/unhide, opencode-v2 load filter, dsh mirror mount)
date: 2026-12-31
problem_type: tooling_decision
category: tooling-decisions
severity: medium
applies_when:
  - "choosing default full vs opt-in core skill exposure for an install or plugin"
  - "debugging why MSTAR_SKILL_LEVEL or --level core did not reduce visible skills on a host"
  - "adding a new skill to CORE_ENTRY_SKILLS, COMPANION_SKILLS or FULL_ONLY_SKILLS"
tags:
  - skill-tier
  - omp
  - opencode-v2
  - dsh
  - hide-skill
  - core-opt-in
related_components:
  - packages/engine/src/kernel/host.ts
  - packages/omp/src/extensions/skill-tier.ts
  - packages/opencode-v2/src/assets.ts
  - packages/opencode-v2/src/entry.ts
  - packages/cli/src/setup/skill-tiers.ts
  - packages/cli/src/adapters/omp.ts
  - packages/dsh/README.md
sync_commit: c717c6106a54f49f0cf0a16319b5395d2685ba05
last_updated: 2027-01-02
affected_paths:
  - packages/engine/src/kernel/host.ts
  - packages/omp/src/extensions/skill-tier.ts
  - packages/opencode-v2/src/assets.ts
  - packages/opencode-v2/src/entry.ts
  - packages/cli/src/setup/skill-tiers.ts
  - packages/cli/src/setup/index.ts
  - packages/cli/src/adapters/omp.ts
  - packages/cli/src/adapters/opencode.ts
---

# Default full skill exposure with host-specific core opt-in (omp native hide/unhide, opencode-v2 env filter, dsh unfiltered mount)

## Context

Morning Star switched default installs to **`full` skill exposure** ([2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md](../../adr/implemented/architecture/2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md)). All hosts bundle the full skill mirror (the bundled harness-skills mirror directory) so offline/local skill availability never depends on a network fetch, but exposing all 45 bundled skills on every host inflates the model's skill index. `core` is therefore an **opt-in** tier — and different hosts apply it at completely different layers: runtime session hide/unhide (`omp`), startup load filtering (`opencode-v2`), or no mount filtering at all (mirror-mount hosts including `dsh`, plus CLI-adapter note-only hosts).

Because these mechanisms are easy to conflate, a user running `mstar init --target dsh --level core` can reasonably (and wrongly) assume the dsh skill mount is filtered when it is not. Verify per-host behavior in code before documenting any tier claim.

## Guidance

### 1. One kernel predicate (`isCoreTierSkill`) and one 45-skill catalog — read membership carefully

Tier membership primitives live in `packages/engine/src/kernel/host.ts`:

- `CORE_ENTRY_SKILLS` (6): `mstar-prepare`, `mstar-coding-behavior`, `mstar-verification`, `mstar-design-md`, `mstar-design-system`, `drt`.
- `COMPANION_SKILLS` (9): `bro`, `grill-me`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why`.
- `FULL_ONLY_SKILLS` (4): `orche`, `pm`, `pm-iteration`, `mgr` — orchestrator entries deliberately excluded from `core`.
- `isCoreTierSkill(skill)` logic: `if (FULL_ONLY_SKILL_SET.has(skill)) return false; return CORE_TIER_SKILL_SET.has(skill) || !skill.startsWith("mstar-");`

Three consequences that surprise implementers:

1. **The 15-skill `core` count is for the curated bundled set only** (6 `CORE_ENTRY_SKILLS` + 9 `COMPANION_SKILLS` = 15 of the 45 skills in `SKILL_CATALOG`, where `TOPIC_SKILLS` has the other 30 full-only topic/orchestrator names). `isCoreTierSkill` ALSO returns `true` for **any custom non-`mstar-*` skill name** (project skills like `corpus-discovery`, `design-system`, `verify-mstar-<app>`, or third-party non-`mstar-` skills) — so in a live host session, `core` hides non-core `mstar-*` skills and the four `FULL_ONLY_SKILLS`, not literally every skill outside the 15.
2. **`FULL_ONLY_SKILL_SET` is checked before `!skill.startsWith("mstar-")`.** `mgr` does not start with `mstar-`; without the explicit set check first, `mgr` would match the non-`mstar-` custom-skill rule and leak into `core`. Never simplify `isCoreTierSkill` into `!skill.startsWith("mstar-") || CORE_TIER_SKILL_SET.has(...)` without `FULL_ONLY_SKILL_SET`.
3. **`isCoreTierSkill` is pure name-based, so host visibility of a skill still depends on how that host enumerates skills** — filtering only applies to skills the host's own skill loader/session API can see and hide.

`packages/cli/src/setup/skill-tiers.ts` re-exports `CORE_ENTRY_SKILLS` / `COMPANION_SKILLS` from the kernel (never redefine those arrays locally), defines `TOPIC_SKILLS` and `SKILL_CATALOG = [...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS, ...TOPIC_SKILLS]` (45 names), and provides:
- `exposedSkillNames(allSkillNames, level)`: for `full`, all names; for `core`, filters with `isCoreTierSkill`, returning a sorted deduplicated array. `packages/cli/src/setup/index.ts` uses `exposedSkillNames(SKILL_CATALOG, level)` for the `setup` report's `exposed` list — a report summary, NOT a file deletion or mirror filter.
- `resolveSkillLevel(value)` in CLI setup: `undefined`/empty → `full`, exact trimmed lowercase `core`/`full` → that tier, anything else → **throws `Error('Invalid skill level ...')`**. Distinguish this strict CLI parser from `omp`'s forgiving extension parser below.

### 2. Host capability matrix — where `core` actually filters and how

| Host | Mechanism | Selection source & precedence | Error / unknown handling | Reacts to runtime switch? |
|------|-----------|-------------------------------|--------------------------|---------------------------|
| `omp` | Runtime native extension `packages/omp/src/extensions/skill-tier.ts`: calls `ctx.hideSkill(name)` / `ctx.unhideSkill(name)` on session skills | Plugin setting `skillTier` (from getPluginSettings("@mstar-harness/omp", cwd)) wins over env `MSTAR_SKILL_LEVEL`; missing setting or unreadable settings fall back to `process.env.MSTAR_SKILL_LEVEL` | `resolveSkillTier` returns `core` only for trimmed/lowercased `"core"`; **every other value (including typos) falls back to `full`** | **Yes.** Runs `apply` on both `session_start` and `session_switch`, tracking hidden names in a `Set<string>` and unhiding them when switching back to `full` |
| `opencode-v2` | Load-time filter on bundled skills in `packages/opencode-v2/src/assets.ts` `loadBundledSkills(level)` (filters `SkillEntry[]` via `isCoreTierSkill`) | Env `MSTAR_SKILL_LEVEL` read at plugin entry (`packages/opencode-v2/src/entry.ts`: `loadBundledSkills(resolveSkillLevel(process.env.MSTAR_SKILL_LEVEL))`) | Local `resolveSkillLevel` in `packages/opencode-v2/src/assets.ts` returns `full` for undefined/empty/`full`, `core` for `core`, and **throws `Error` on an invalid non-empty string** | **No** — filtered once when bundled skills load at plugin startup; changing env requires restarting the host/plugin. opencode.json (host config file, not committed at repo root) has no skill-directory surface |
| `dsh` | Single canonical mount of package the bundled harness-skills mirror directory via the dsh skill-filesystem provider (`providerName: 'mstar'`, `includeDefaultRoots: false`) | Mount is always full mirror (`packages/dsh/README.md` § skill mount: "all bundled skills are exposed by default (`full` tier)" and "There is no `--level` filtering of the dsh mount") | `mstar init --target dsh --level core` records the selection in an `init` note only | **N/A** — mount is unfiltered; CLI emits `fullSkillLevelNote` note (see below) |
| Mirror/link hosts without native tier APIs (`agy`, `codex`, `cursor`, `kimi`, `zcode`) | Bundled skill mirror is not filtered by `--level` (`fullSkillLevelNote` in `packages/cli/src/setup/skill-tiers.ts`) | `init --level core` recorded in flags only | `fullSkillLevelNote("core")` returns an explicit note telling the operator the mirror is not filtered and to use the host's native tier setting where available | No |

Note which adapters call `fullSkillLevelNote`: verified callers are `packages/cli/src/adapters/agy.ts`, `packages/cli/src/adapters/codex.ts`, `packages/cli/src/adapters/cursor.ts`, `packages/cli/src/adapters/dsh.ts`, `packages/cli/src/adapters/kimi.ts` and `packages/cli/src/adapters/zcode.ts` in `packages/cli/src/adapters/` — deliberately NOT `packages/cli/src/adapters/omp.ts` or `packages/cli/src/adapters/opencode.ts`, because those two hosts have real filtering mechanisms.

`mstar setup` now also checks tracked corpora, project-local repo skills and their root `AGENTS.md` index, a local verification cockpit, and the collaboration store. These checks do not change skill-tier selection; they report repository readiness and recovery through the same setup envelope.

### 3. `omp` `packages/omp/src/extensions/skill-tier.ts` mechanics and failure modes to preserve

- **Bundled build entry:** `packages/omp/src/extensions/skill-tier.ts` is bundled into the plugin by `packages/omp/package.json` (build script entry list) alongside other extensions (`goal-verification`, `mcp-identity`). Editing it without rebuilding leaves the published plugin without the behavior.
- **Hidden-name bookkeeping prevents over-unhiding skills the host itself hid.** `skillTierExtension` keeps a local `const hidden = new Set<string>()`. On `core`, it skips `isCoreTierSkill(skill.name)` and calls `await ctx.hideSkill(skill.name)` then `hidden.add(skill.name)`. On `full`, it iterates `[...hidden]` calling `await ctx.unhideSkill(name)` and `hidden.delete(name)`. This means a `full` apply unhides ONLY skills this extension hid — never clobbering host/user-hidden skills outside `hidden` — and repeated `session_start`/`session_switch` events stay idempotent. If you refactor to compute hidden skills from ctx.skills fresh on `full`, you would wrongly unhide skills hidden by other plugins or user config.
- **ctx.hideSkill / ctx.unhideSkill are async (`await`)** — `apply` awaits them sequentially in `for` loops rather than firing unawaited promises that could race session switching.
- **Init-time config vs runtime extension agree via the plugin setting:** `mstar init --target omp --level core` runs the omp adapter's `runInit` (`packages/cli/src/adapters/omp.ts`, lines 225–267), which executes `OMP_CORE_TIER_COMMAND` (the `omp` plugin config CLI command `skillTier core`), exactly the plugin setting `readSkillTier` reads first. **`mstar setup --level core` does NOT set omp's `skillTier`:** `runSetup` in `packages/cli/src/setup/index.ts` (lines 369–441) uses `level` only for setup checks and the reported exposed-skills list (the setup report's exposed field, populated via `exposedSkillNames`); it never runs the omp plugin config command. Setting only `MSTAR_SKILL_LEVEL=core` in a shell also works (`packages/omp/src/extensions/skill-tier.ts` env fallback — documented in root `README.md`), but loses to an explicit `skillTier` plugin setting if one was previously saved. If an operator reports "`MSTAR_SKILL_LEVEL=full` isn't restoring skills on omp", check `omp plugin config` for a lingering `skillTier: core` value that overrides the env!

### 4. `opencode-v2` startup filter mechanics and diagnostics

- `packages/opencode-v2/src/entry.ts` loads bundled skills via `loadBundledSkills(resolveSkillLevel(process.env.MSTAR_SKILL_LEVEL))`. Because filtering happens before `SkillEntry[]` is registered with the host, hidden skills never enter the host's skill list at all (unlike `omp` where skills are listed and hidden).
- `packages/cli/src/adapters/opencode.ts` prints the explicit hint from `printPostSetupSummary` during `mstar init --target opencode` (hook invoked at `packages/cli/src/index.ts:251`; not part of `mstar setup`): core is read by `opencode-v2` from `MSTAR_SKILL_LEVEL=core` with default `full`, because opencode.json (host config file, not committed at repo root) carries no skill-directory surface. Direct users to the env variable rather than writing a nonexistent opencode.json (host config file, not committed at repo root) skills key.
- Do not "improve" `opencode-v2`'s `resolveSkillLevel` to silently ignore invalid values: its strict throw catches typo'd env vars early at startup, whereas `omp`'s forgiving `resolveSkillTier` intentionally degrades to `full` (fail-open toward visibility) so a bad plugin setting never hides needed workflows.

## Why This Matters

Skill tiering affects which entry skills (`pm`, `orche`, `mstar-*`) a model can even see. Assuming "every host filters `core` the same way" leads to either false claims in docs (`dsh` mirror mounts are unfiltered) or broken opt-out logic (unhiding skills other components hid, or forgetting `mgr` in a prefix-only check). Keeping the kernel predicate single-sourced while documenting each host's mechanism and precedence rules makes behavior predictable and debuggable.

## When to Apply

Adding or renaming a skill in the tier lists, changing `omp` plugin settings handling or `opencode-v2` startup skill loading, touching `mstar init --level` / `mstar setup --level` behavior for any target, or updating host install docs about `core` vs `full` skill exposure.

## Examples

- Kernel predicate and lists: `packages/engine/src/kernel/host.ts` (`CORE_ENTRY_SKILLS`, `COMPANION_SKILLS`, `FULL_ONLY_SKILLS`, `isCoreTierSkill`).
- `omp` runtime extension: `packages/omp/src/extensions/skill-tier.ts`; CLI init adapter config setter: `packages/cli/src/adapters/omp.ts` (`runInit`, `OMP_CORE_TIER_COMMAND`).
- `opencode-v2` load filter and startup call: `packages/opencode-v2/src/assets.ts` (`resolveSkillLevel`, `loadBundledSkills`), `packages/opencode-v2/src/entry.ts`.
- `dsh` mount contract and note: `packages/dsh/README.md` (skill-filesystem mount section) and `fullSkillLevelNote` in `packages/cli/src/setup/skill-tiers.ts`.
