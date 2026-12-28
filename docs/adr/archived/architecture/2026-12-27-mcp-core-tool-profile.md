# ADR: MCP core tool profile — five control-plane families on the default runtime connection

Status: implemented — the default `mstar mcp` connection publishes only the five core control-plane families, while every other MCP command stays available through `mstar mcp --profile full` or the unchanged CLI.
Archived: 2026-12-29 — superseded by docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md (CLI-First: default installs expose 0 MCP tools)
Superseded-by: docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md
Date: 2026-12-27
Scope: MCP transport tool profiles, default runtime publication, full-profile recovery, CLI parity

## Problem

A default `mstar mcp` connection published one folded tool per MCP command family — 20 tools and 30,608 JSON bytes of `tools/list` input schema. Most of that surface is maintenance, repository upkeep or long lifecycle work (`workflow.*`, `issue.*`, `review.*`, `pr.*`, `sdd.*`, `lint`, `doctor`, `host.*`, `artifact.*`, and the rest) that an executing leaf or coordinator unit rarely calls during a bounded request, yet every MCP session pays for all of it in its model context before doing any work. The execution path such a unit actually needs is the control-plane loop: read status, drive the plan, record and resolve verification, inspect workbench views, and query the schema catalogue.

Withholding only twelve maintenance command ids left 94 command ids and 20 folded tools on the default runtime, including every family outside that loop. A caller that invoked a family tool withheld by the profile also got no actionable recovery: the SDK answered with a generic unknown-tool error, and the correction layer suggested nearby published names rather than the profile that actually serves the command.

## Decision

The default MCP runtime profile is the five core control-plane families only — `status`, `plan`, `verify`, `view` and `schema` (23 command ids). A default `mstar mcp` connection publishes exactly five folded tools: `mstar_status`, `mstar_plan`, `mstar_verify`, `mstar_view` and `mstar_schema`. `mstar_store` is not published on either profile because `store.*` stays CLI-only.

Every other MCP-published command id — the remaining command families (`workflow`, `session`, `iteration`, `worktree`, `issue`, `milestone`, `sdd`, `audit`, `lint`, `roles`, `review`, `pr`, `harness`, `doctor`, `host`), the previously withheld maintenance families (`persist`, `issue-sync`, `artifact`) and maintenance actions such as `plan.findings-cleanup` — moves to `MAINTENANCE_TOOL_PROFILE` and is published only by `mstar mcp --profile full`. The two profile lists stay explicit per-command id lists in `packages/commands/src/tool-profiles.ts`, with no prefix, effect or family rule; `full` publishes the complete 23-tool MCP catalogue unchanged. This is a clean cut with no compatibility alias, duplicate default profile or retired-API shim. The CLI command surface is unchanged, and no CLI command is removed or renamed.

Withheld commands refuse actionably on the default connection:

- An action hidden inside a family tool the runtime profile still publishes — for example `mstar_plan` with `action: "findings-cleanup"` — refuses by command id as `<id>.profile-hidden`, with `mstar mcp --profile full` as its recovery.
- A family whose every member is full-profile publishes no tool, so its tool-name call reaches the transport's unknown-tool path; the correction layer derives the hidden and CLI-only family tool names from the profile selection and rewrites the error to name `mstar mcp --profile full` (or, for the CLI-only store family, the CLI route and `mstar schema --family store`).
- `mstar_view` with `action: "decide"` keeps its `view.decide.cli-only` refusal naming `mstar view decide`.
- `mstar_schema` remains on the runtime profile and marks hidden members `profile: "full"` and CLI-only members `transport: "cli"`.

Measured over real stdio `tools/list` on the locally built CLI (`Buffer.byteLength(JSON.stringify(result.tools), "utf8")`):

| Profile | Before | After | Change |
|---|---:|---:|---:|
| Default runtime | 20 tools / 30,608 JSON bytes | 5 tools / 9,986 JSON bytes | -15 tools / -20,622 bytes (-67.4%) |
| `--profile full` | 23 tools / 33,812 JSON bytes | 23 tools / 33,812 JSON bytes | parity (same catalogue) |

The five runtime tools measure: `mstar_plan` 4,130 bytes, `mstar_verify` 2,555 bytes, `mstar_view` 1,778 bytes, `mstar_status` 833 bytes and `mstar_schema` 684 bytes.

## Alternatives considered

- **Keep the 20-tool runtime default.** Lost: every MCP session keeps paying ~30 KB of input schema for families a bounded executing unit rarely calls, and the default surface still advertises maintenance work. The cost is paid per connection and buys nothing for the five-family execution loop.
- **Filter by a prefix, family list or effect rule at runtime.** Lost: a rule derived from names or effects silently moves new or renamed commands between profiles without a deliberate decision. The codebase already relies on explicit id lists plus a coverage test over the canonical catalogue; keeping that invariant is cheaper than a new rule with its own exceptions.
- **Add a `minimal` or `core` profile and keep `runtime` at 20 tools.** Lost: two defaults and two inventories mean documentation, host manifests and tests must explain which profile a launcher gets; the decision is one clean cut. The CLI remains the full surface, and operators who need the complete MCP catalogue opt into `--profile full` explicitly.
- **Keep compatibility aliases or a hidden legacy publication mode.** Lost: aliases keep removed default tools visible in `tools/list`, help and tests while pretending the cut did not happen, and they keep the context cost the change removes. Actionable refusals naming the recovery cover existing callers without a shim.
- **Keep `lint` on the runtime profile as a special case.** Lost: lint is a repository maintenance gate that CI and the pre-push gates run from the CLI; keeping it on runtime preserves the exception that made the old profile hard to explain. `mstar mcp --profile full` and `mstar lint` both stay available.

## Consequences

- The default MCP `tools/list` drops from 20 tools / 30,608 bytes to 5 tools / 9,986 bytes (-67.4%), while `mstar mcp --profile full` stays at the identical 23 tools / 33,812 bytes. The CLI surface is unchanged, so scripts and operators using the CLI see no difference.
- Any workflow, issue, review, PR, SDD, audit, lint, doctor, host, artifact or maintenance action called over a default MCP connection requires reconnecting with `mstar mcp --profile full` or running the equivalent CLI command. Host launchers that append `--profile full` keep that tail across managed version refreshes.
- Hidden and CLI-only calls stay diagnosable: same-family hidden actions refuse by `<id>.profile-hidden`, wholly hidden family tool names get a correction naming `mstar mcp --profile full`, the CLI-only store family points at the CLI route and `mstar schema --family store`, and `mstar_schema` marks hidden members `profile: "full"` or `transport: "cli"`.
- The trade-off is one profile list to keep current: adding an MCP command requires choosing runtime (one of the five core families) or full (everything else), and the coverage test over the canonical catalogue rejects unknown, duplicate, unclassified and CLI-only entries. Documentation, host launcher guidance and the runtime reference carry the 5-tool/23-id runtime and 23-tool full inventories.
