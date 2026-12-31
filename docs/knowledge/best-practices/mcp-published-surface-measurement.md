---
module: MCP published-surface measurement (folded tools/list character-count method)
date: 2026-11-05
problem_type: best_practice
category: best-practices
severity: low
plan_id: <plan-id>
applies_when:
  - Measuring the folded MCP published surface after tool-profile or fold-schema changes
  - Any probe that imports @mstar-harness/* from the primary checkout to measure built behavior
  - A measurement disagrees with the suite that owns it
tags:
  - mcp
  - published-surface
  - stale-dist
  - measurement
  - worktree
---

# Problem

The historical mcp-fold test enforced one exact character count over every folded tool's description plus its input JSON schema, read back from tools/list. **Historical test path (deleted, not live):** packages/cli/test/mcp-fold.test.ts and the PUBLISHED_SURFACE_CEILING_CHARS ceiling constant were both removed in commit `84179561a` (execution store and workflow command family retirement) and do not exist at this revision. Today folded tools are published by `registerMcpCommands` in `packages/cli/src/mcp/register.ts` and profile membership is covered by `packages/commands/src/tool-profiles.test.ts`; apply the measurement method below to re-measure that live surface (or to calibrate a new ceiling if one is reintroduced). Measuring it from the primary checkout with a throwaway probe reported 33,564 while the suite in a feature worktree reported 33,629 — a 65-character gap that was briefly mistaken for the tree's real surface and used to attribute a ceiling change to the wrong field pair.

# What Didn't Work

- Importing the same modules the suite imports (`registerMcpCommands` plus a `Client`/`InMemoryTransport` pair) from the primary checkout. The probe's @mstar-harness/commands resolved to `packages/commands/dist`, which predated the change under test, so two published properties were simply absent from the schema. The number looked internally consistent, which is what made it believable.

# Solution

Measure inside the checkout that contains the change (the feature worktree), through the suite's own reduce: `tools.reduce((n, t) => n + JSON.stringify(t.inputSchema).length + (t.description ?? "").length, 0)`. When a throwaway probe and the owning suite disagree, treat the suite as authoritative and rebuild the package outputs (or re-run in the worktree) before trusting the probe.

# Why This Works

`packages/*/dist` is a gitignored build artifact, so a linked worktree and the primary checkout can hold different compiled outputs for the same source commit. The suite runs against the artifact it imports; a probe that imports the same package specifier from a different checkout measures that checkout's build, not the diff under review.

# Prevention

- Derive the number from the test that guards it, not from a parallel reimplementation.
- Per-field contributions are the difference between the full surface and the surface with that property removed — measure each side, never estimate from the property's JSON length.
