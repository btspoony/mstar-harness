---
module: packages/cli
date: 2026-10-21
last_updated: 2026-12-27
severity: medium
track: knowledge
problem_type: architecture_pattern
category: architecture-patterns
tags:
  - mcp
  - tool-surface
  - context-budget
  - coordinator-seat
  - published-peer
related:
  - dsh-delegation-channel-contract
---


## Context

The mstar MCP server published one tool per command (113 tools, 189k chars of `tools/list` — 81% of a session's tool surface). Folding it to one tool per family cut that to 33 tools / 31k chars. A later profile cut kept only the five core control-plane families on the default runtime connection: 20 tools / 30,608 JSON bytes became 5 tools / 9,986 bytes (-67.4%), while `--profile full` kept the 23-tool catalogue at 33,812 bytes. The fold also removed 12 dsh-native duplicate tools. These cuts have repeatable rules worth reusing.

## Rules that held

1. **Fold at the publication layer, never at the validation layer.** One tool per family (`mstar_<family>` + required `action` enum + union of member properties), but every call resolves `action` back to the real command definition and runs the *unchanged* admission path. The published shape shrinks; the validating shape does not move. Anything that makes the published union the validating shape silently loosens every action.
2. **A union schema lies in two directions and both must be handled.** Advertised-but-ignored: refuse a supplied key the selected action does not accept (a dropped *filter* returns an unfiltered page that reads as filtered). Advertised-but-refused: withhold a shared field whose declarations disagree on type/enum instead of publishing the first declaration (`issue.disposition` published `open` while `close` refused it). `oneOf` per action is the faithful shape but costs budget — withholding plus a description pointer is the cheaper honest option.
3. **Aggregate every refusal before admission.** A pre-admission guard that returns on the first bad key recreates the one-field-per-attempt loop the CLI contract forbids. Collect selectors, undeclared keys and the action's own admission diagnostics, drop the rejected keys, admit once, return one envelope. Sanitize caller-supplied keys on the way out (a key name is caller text).
4. **A guard list is a defect; derive the set.** Two hand-maintained leaf-refusal lists drifted (three commands vs two) and the missing members were live escapes (`workflow.evidence`, `session.run`). The fix is one derivation over the command corpus consumed by both layers, plus a parity test that iterates every definition — and a mounted-connection test, because a host pre-execute guard and a server `--seat` filter fail independently.
5. **A seat is not only "bind".** Anything that builds `{role: "coordinator"}` from a caller-supplied session mints or replaces a seat: `plan.run`, `plan.done`, `session.run` (it mints an identity for a child the caller chooses to launch), the whole `workflow` family (`resume`, `close`, `cleanup`, `evidence`, `config`, `note`, `delivery-snapshot`) except the declared leaf-readable `workflow.status`, `iteration.run`, and `worktree.register`. Operations that merely *exercise* an existing binding (`plan.prepare`, `plan.progress`, `plan.status`, `plan.issue-add`, `plan.issue-close`) stay leaf-reachable on purpose.
6. **Never add a peer symbol to a package the release never publishes.** `@mstar-harness/commands` is `private: true` and excluded by `scripts/release-preflight.test.ts`; a dsh import of a new export from it fails at ESM instantiation in an installed deployment, before `apply` runs. Consumption must rely only on exports present in the supported published peer, or the derivation must live in a module the consumer bundles. `bun run build` alone does not catch this — check the built bundle's import set against the published tarball.

7. **Profile selection belongs before descriptor construction, and membership follows the caller.** A transport profile filters the canonical command IDs before schemas or folded tools are built; admission and CLI-only refusals remain unchanged. The default runtime profile is the five core control-plane families (`status`, `plan`, `verify`, `view`, `schema` — 23 ids, 5 folded tools); every other MCP-published id, including `lint` and the maintenance actions, is full-profile only while the CLI stays complete. The profile lists are explicit per-command id lists, never a prefix, effect or family rule, and a coverage test over the canonical catalogue rejects unknown, duplicate, unclassified and CLI-only profile entries.
8. **Discovery must explain every withholding shape.** An action hidden inside a still-published family tool (for example `plan.findings-cleanup` in `mstar_plan`) refuses by command ID as `<id>.profile-hidden` and names the `mstar mcp --profile full` recovery. A family whose every action is hidden publishes no tool at all, so calling its tool name (for example `mstar_workflow` or `mstar_lint`) reaches the transport's unknown-tool path; derive the hidden and CLI-only tool names from the profile selection and rewrite that correction to name `mstar mcp --profile full` for hidden families or the CLI route (`mstar schema --family store`) for the CLI-only store family (`mstar_store` is not published on either profile). `mstar_schema` stays on runtime and marks hidden members `profile: "full"` and CLI-only members `transport: "cli"`. Documentation that promises the named refusal for the wholly hidden shape sends callers to a nonexistent handler.
9. **Managed launcher rewrites preserve user tails.** When a plugin refreshes only the CLI package version in an existing MCP launcher, keep every argument after `mcp`; otherwise an operator's `--profile full` disappears on restart. Test both `--profile full` and `--profile=full` on each managed writer.

## Cost of getting these wrong

Each of the six was found by a reviewer, not by the test suite: the local suites were green through two of the escapes. The cheap insurance is a product-behavior test per guard (mounted connection + real stdio) rather than wiring assertions, and an explicit peer-surface check in the build. Profile membership has the same failure mode: a locally complete registry can still hide a command that an executing procedure calls. Derive coverage from the catalogue and exercise the real default and full inventories; static byte counts do not prove model-visible token savings.
