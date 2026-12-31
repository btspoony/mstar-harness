---
module: packages/commands + packages/cli MCP publication and seat derivation
date: 2026-10-21
last_updated: 2026-12-31
severity: medium
problem_type: architecture_pattern
category: architecture-patterns
tags:
  - mcp
  - tool-surface
  - context-budget
  - coordinator-seat
  - tool-profiles
  - cli-only
related_components:
  - packages/commands/src/tool-profiles.ts
  - packages/commands/src/cli-only.ts
  - packages/commands/src/coordinator-seat.ts
  - packages/cli/src/mcp/register.ts
  - packages/cli/src/mcp/correction.ts
sync_commit: df2acb7716f286fb6ae131c306e695099d9d4c15
affected_paths:
  - packages/commands/src/tool-profiles.ts
  - packages/commands/src/cli-only.ts
  - packages/commands/src/coordinator-seat.ts
  - packages/cli/src/mcp/register.ts
  - packages/cli/src/mcp/correction.ts
  - packages/cli/src/adapters/opencode.ts
  - packages/dsh/scripts/build-host.ts
---

## Context

Publishing one MCP tool per command bloated tools/list so far that folding to one tool per family (plus an `action` enum) became mandatory. Folding and explicit tool profiles now work together, and default host installs expose **zero MCP tools** — MCP is opt-in per host (`mstar mcp`). When an MCP server is started, its default tool profile is `runtime` (`DEFAULT_TOOL_PROFILE` in `packages/commands/src/tool-profiles.ts`), which folds **24 command ids across 6 runtime families** into 6 family tools: `status`, `run`, `planboard`, `verify`, `view`, `schema`. (`run.status` is one of those 24 ids.) `--profile full` adds the 58 maintenance ids in `MAINTENANCE_TOOL_PROFILE` (14 maintenance families, disjoint from the 6 runtime families — for example `design-md.init-skill` lives there alongside `issue.*`, `audit.*`, `lint` and `review.*`).

## Rules that held

1. **Fold at the publication layer, never at the validation layer.** One tool per family (`mstar_<family>` + `action` enum + folded member schema), resolved back to the real command definition and admitted through the unchanged command admission path (`admitCommandInput` in `packages/cli/src/mcp/register.ts`). The published shape shrinks; the validating contract does not move.

2. **A union schema lies in two directions — handle both.** Advertised-but-ignored fields cause silent unfiltered results, and conflicting shared declarations mislead callers. `packages/cli/src/mcp/register.ts` computes `undeclaredFields` / `undeclaredSelectors` per selected action, strips rejected keys from the input it admits, and reports them together with admission diagnostics in one refusal (`undeclaredInputRefusal`) rather than failing one key per round-trip. Caller-claimed identity selectors are similarly withheld unless the launcher explicitly opted into `--trust-caller-session-id` (`callerIdentity`).

3. **Aggregate every pre-admission refusal, and include the missing root-selector gate in the same envelope.** `packages/cli/src/mcp/register.ts` joins unpublished selectors, refused selectors, undeclared keys, command admission errors and the unpinned root-input requirement (`entry.contract.unpinnedRootGate`) so the model learns every blocking problem in a single response. Note that `action` must be checked for the special CLI-only and hidden-action maps *before* `definitionForCall` returns a member — which `validate()` in `packages/cli/src/mcp/register.ts` already does.

4. **Derive seat requirements from one table consumed by both guards.** Hand-maintained seat lists in the CLI and in dsh drifted apart. Today `packages/commands/src/coordinator-seat.ts` owns `SEAT_FAMILIES`, `SEAT_ACTIONS`, `BINDING_THROUGH_ACTIONS` and exports `isCoordinatorSeatCommandId` / `isSeatDefinition` plus `foldedFamilyToolName` (folding `.` and `-` to `_`, matching `familyToolName` in `packages/cli/src/mcp/fold.ts`).
   - Live values at this revision: `SEAT_FAMILIES` is empty, and `SEAT_ACTIONS` names `verify` (`resolve-memo`, `unlock-tests`), `run` (`archive`) and `view` (`decide`). `BINDING_THROUGH_ACTIONS` is empty.
   - Consumers: the CLI leaf-seat guard on a `--seat leaf` stdio connection and `packages/dsh/src/gates/coordinator-seat.ts` on the host's tool pre-execute boundary. Neither keeps its own list.
   - To add a coordinator-only action, edit `SEAT_ACTIONS` once; a comment header alone in a guard file is not the authority (the prose comment at the top of `packages/commands/src/coordinator-seat.ts` still narrates retired workflow examples — trust the exported arrays and their tests).

5. **Profile membership is explicit id lists with a throwing lookup, not prefix or family guessing.** `toolProfileOf` in `packages/commands/src/tool-profiles.ts` returns `cli-only` (via `isCliOnlyCommand`), `full` (in `MAINTENANCE_TOOL_PROFILE`), or `runtime` (in `RUNTIME_TOOL_PROFILE`), and throws `RangeError` for an unclassified command id. A new command must make a profile decision; there is no implicit default bucket. `selectToolProfile` returns `{ published, hidden }` for the connection; tests iterate the canonical catalogue so no command falls through.

6. **Distinguish the three withholding shapes and how they actually refuse on the wire.** Today runtime and maintenance families are disjoint, which changes what the caller sees:
   - **CLI-only inside a published family tool:** `CLI_ONLY_COMMANDS` in `packages/commands/src/cli-only.ts` covers `store.*`, `view.decide` and `skill-draft.*`. `registerMcpCommands` excludes all `isCliOnlyCommand` definitions from `members` before folding (`mstar_store`, `mstar_skill-draft` never become tools), but populates `cliOnlyActions` from `definitions` (the profile's published set, which includes CLI-only ids under `selectToolProfile`). Calling `mstar_view` with `action: "decide"` on either profile therefore hits the `cliOnly` branch in `validate()` and returns the named `<id>.cli-only` refusal envelope from `cliOnlyRefusalFor` with the exact CLI command string and recovery text. Calling an unpublishable family tool name like `mstar_store` hits the transport's unknown-tool path (handled by hint 8 below).
   - **Full-profile action hidden inside a published family tool (`<id>.profile-hidden`):** `hiddenActions` is built from `selectToolProfile(...).hidden` and consulted in `validate()` when `definitionForCall` finds no member; `hiddenActionRefusal` returns `<id>.profile-hidden` naming `mstar mcp --profile full`. Because runtime and maintenance families currently have zero family-name overlap, maintenance-only families fold into no tool on `runtime` at all — so today `<id>.profile-hidden` is armed for mixed-family configurations/tests rather than for `mstar_lint` (which is an unpublished family tool on `runtime`).
   - **Unknown or unpublished family tool names:** handled by the transport error and rewritten by `withToolCorrection` in `packages/cli/src/mcp/correction.ts` (see rule 8).

7. **Private build-time packages can be inlined, never published as unshipped runtime peers.** @mstar-harness/commands is `private: true`. dsh consumes it by **inlining from generated `dist` output** at build time (`packages/dsh/scripts/build-host.ts` keeps it out of `EXTERNALS` and explicitly documents this inlining). What remains unsafe is a bare runtime import of a private/unpublished package left in a shipped bundle's external import set — `bun run build` succeeding locally does not prove the installed plugin can resolve its externals. Keep the dsh build's `EXTERNALS` limited to declared peer dependencies and verify built bundle imports against `packages/dsh/package.json`.

8. **Discovery must explain every withholding shape — including unpublished tool names.** `correctiveMessage` in `packages/cli/src/mcp/correction.ts` (wired by `withToolCorrection` on transport `-32602` `Tool <name> not found` errors) takes `ToolRecoveryHints` `{ hidden, cliOnly }`:
   - a name matching hints.hidden gets the recovery to reconnect with `mstar mcp --profile full` (and `mstar schema --family <family>`);
   - a name matching hints.cliOnly gets the CLI-only explanation (`mstar schema --family store` for store);
   - otherwise it falls back to normalized exact match, edit distance ≤ 2, or near-prefix suggestions over the published `catalog`.
   Separately, `hiddenActionRefusal` (action-level `<id>.profile-hidden`) already names `mstar mcp --profile full` as recovery; keep both layers in mind — a test of one does not cover the other.

9. **Managed launcher rewrites must preserve unrelated user arguments.** When an adapter refreshes the CLI package spec or changes profile in an existing MCP command array, strip only old `--profile` / `--profile=<v>` flags and keep everything else after `mcp`. See `packages/cli/src/adapters/opencode.ts` (`unrelated.push(arg)` then rebuilding `tail` with `--profile full` when requested) and `packages/cli/src/adapters/mcp-config.ts` (appending `--profile full` only when `profile === "full"`). Test both `--profile full` and `--profile=full` spellings so an operator's flags or seat flags survive restart.

## Cost of getting these wrong

Each of these rules came from a reviewer finding, not from a green local unit suite. Static tool-count or byte-count comparisons do not prove model-visible savings or correct refusal behavior; exercise a mounted MCP connection over stdio for default (`runtime`) and `full` profiles, call a CLI-only action inside a published family tool, call a hidden family tool name to verify the correction hint, and run a leaf-seat check on a `SEAT_ACTIONS` command.
